/** One Host mount, one switch, at most one in-flight Settings mutation. */
import { randomUUID } from 'node:crypto'
import { dispatchBulk } from './bulk-dispatch.js'
import { planBulkRow } from './bulk-efforts-plan.js'
import { issue, keyOf, selectPreview } from './bulk-preview.js'
import { enumerateBulk, readBulkWorld, validId } from './bulk-world.js'

const visible = ({ guard, since, ...safe }) => safe
const timestamp = value => Number.isSafeInteger(value) && value > 0
const pending = row => row.status === 'pending'

function appendFields(events, { startedAt, effortIds = [], inputIds = [], contextIds, freshFacts }) {
  contextIds ??= Array.isArray(freshFacts) ? freshFacts.filter(row => row?.contextWindow || row?.publicFacts?.contextWindow).map(row => row.id) : []
  for (const [field, ids] of [['effort', effortIds], ['input', inputIds], ['context', contextIds]]) {
    for (const id of Array.isArray(ids) ? ids : []) {
      if (!validId(id)) continue
      const times = events.get(id) ?? {}
      times[field] = Math.max(times[field] ?? 0, startedAt)
      events.set(id, times)
    }
  }
  return events
}

/** Only the detached sanitized claims committed by this specific sweep.
 * No lookup in a merged snapshot can authorize a missing/stale field. */
function fullScanFields({ ids, freshFacts, startedAt }) {
  const events = new Map(), seen = new Set()
  for (const id of ids) if (validId(id)) events.set(id, { overwrite: true, input: startedAt, context: startedAt, effort: startedAt })
  for (const fact of freshFacts) {
    const item = events.get(fact?.id)
    if (!item) continue
    if (seen.has(fact.id)) { delete item.fact; continue }
    seen.add(fact.id)
    if (fact.legacyPublic || fact.legacyRouteScope || !Array.isArray(fact.origins) || !fact.origins.length ||
        !fact.origins.every(name => name === 'public' || name === 'checker') || !timestamp(fact.verifiedAt) || fact.verifiedAt < startedAt) continue
    // A merged/partial snapshot is not a fresh record. Even a field omitted
    // from Settings must not be carried into the replacement learned record.
    const records = [fact, fact.publicFacts, fact.publicInput, fact.publicReasoning].filter(Boolean)
    if (records.some(row => [row.verifiedAt, ...Object.values(row.fieldVerifiedAt ?? {})]
      .some(time => time !== undefined && (!timestamp(time) || time < startedAt)))) continue
    item.fact = structuredClone(fact)
  }
  return events
}

export function createBulkEffortService(options = {}) {
  let enabled = false, disposed = false, epoch = 0, runner = null, followup = null
  let preview = false, overwrite = false, previewId, plans = new Map(), rows = new Map(), lastScan = 0
  const inFlight = new Set(), uncertain = new Set(), runs = new Set()
  const trace = (step, data) => { try { options.trace?.('bulk-efforts', step, data) } catch { /* diagnostic only */ } }
  const active = generation => !disposed && enabled && generation === epoch && !options.isCatalogStale?.()
  const replace = (key, props) => rows.set(key, { ...rows.get(key), ...props })
  function inspect() {
    const list = [...rows.values()].map(visible)
    const counts = { pending: 0, written: 0, skipped: 0, failed: 0 }
    for (const row of list) counts[row.status]++
    return { enabled, preview, overwrite, ...(previewId ? { previewId } : {}), running: runner !== null && !previewId,
      counts, total: list.length, eligible: counts.pending, skipped: counts.skipped,
      unverified: list.filter(row => row.outcomeUnknown).length, rows: structuredClone(list) }
  }
  function collect(events) {
    if (options.isCatalogStale?.()) throw issue('read-unavailable')
    try {
      const world = readBulkWorld(options, true)
      return enumerateBulk(world).filter(({ model }) => !events || events.has(model)).map(identity => {
        const since = events?.get(identity.model)
        if (uncertain.has(keyOf(identity))) return { ...identity, status: 'failed', reason: 'prior-write-unverified', outcomeUnknown: true }
        return { ...identity, ...planBulkRow(world, identity, since), since }
      })
    } catch { throw issue('read-unavailable') }
  }
  function clearPreview() { previewId = undefined; plans.clear() }
  function stage(batch, reset = false) {
    if (reset) { clearPreview(); rows.clear() }
    for (const row of batch) {
      const key = keyOf(row), old = rows.get(key)
      if (old?.status === 'written' && !pending(row)) continue
      const { writtenInput, writtenEfforts, writtenContextWindow } = old ?? {}
      rows.set(key, { ...visible(row), ...(writtenInput ? { writtenInput } : {}), ...(writtenEfforts ? { writtenEfforts } : {}),
        ...(writtenContextWindow ? { writtenContextWindow } : {}) })
      if (preview && pending(row)) plans.set(key, row)
      else plans.delete(key)
    }
    if (preview) previewId = plans.size ? randomUUID() : undefined
    return preview ? [] : batch.filter(pending).map(row => ({ expected: row, selected: row }))
  }
  function hooks(generation) {
    return {
      active: () => active(generation),
      skipped: (row, reason) => replace(keyOf(row), { status: 'skipped', reason }),
      dispatch(batch) {
        for (const row of batch) {
          const key = keyOf(row)
          inFlight.add(key)
          replace(key, { reason: 'dispatched', dispatched: true })
          trace('write.dispatch', { provider: row.provider, model: row.model, efforts: row.additions, fields: Object.keys(row.guard.patch), writing: true })
        }
      },
      settled(row, reason) {
        const key = keyOf(row), old = rows.get(key)
        const { provider, model, input, additions, disableReasoning, contextWindow } = row
        inFlight.delete(key)
        if (!disposed && !options.onBatchApplied) { try { options.onApplied?.(provider, model) } catch { /* cache invalidation */ } }
        if (reason) {
          uncertain.add(key)
          replace(key, { status: 'failed', reason, outcomeUnknown: true })
          trace('write.refused', { provider, model, reason, readBack: false })
          return
        }
        replace(key, { status: 'written', reason: row.unresolvedEfforts?.length && !row.since ? 'partial' : 'verified',
          ...(input ? { writtenInput: input } : {}), ...(contextWindow ? { writtenContextWindow: contextWindow } : {}),
          ...(disableReasoning ? { writtenDisableReasoning: true } : {}),
          ...(additions ? { writtenEfforts: [...new Set([...(old.writtenEfforts ?? []), ...additions])] } : {}) })
        trace('write.verified', { provider, model, efforts: additions, fields: Object.keys(row.guard.patch), readBack: true })
      },
      afterMutation() {
        if (!disposed) { try { options.onBatchApplied?.() } catch { /* cache invalidation */ } }
      },
      retained(updates) {
        for (const [key, row] of rows) if (row.status === 'written' && updates.has(row.model)) replace(key, { learnedRetained: true })
      },
    }
  }
  function start(batch) {
    if (!batch.length) return
    const generation = epoch
    runner = Promise.resolve().then(async () => {
      try {
        while (active(generation) && batch.length) {
          await dispatchBulk(options, batch, hooks(generation))
          if (!active(generation) || !followup) break
          const events = followup; followup = null
          batch = stage(collect(events), overwrite)
        }
      } catch { disable('read-unavailable') }
      finally { runner = null; inFlight.clear(); followup = null }
    })
  }
  function enable(flags = {}) {
    if (disposed) throw issue('disposed')
    if (enabled || runner) throw issue('busy')
    const initial = flags.overwrite === true ? [] : collect()
    enabled = true; epoch++
    preview = flags.preview === true; overwrite = flags.overwrite === true
    start(stage(initial, true))
    trace('enable', { enabled: true, count: initial.length, running: runner !== null })
    return inspect()
  }
  function disable(reason = 'disabled') {
    enabled = false; epoch++; followup = null; clearPreview()
    for (const [key, row] of rows) {
      if (pending(row) && !inFlight.has(key)) replace(key, { status: 'skipped', reason })
    }
    trace('disable', { enabled: false, pending: inFlight.size })
    return inspect()
  }
  function requirePreview(request) {
    if (disposed || !enabled || !previewId || previewId !== request?.previewId || runner) throw issue('stale-preview')
  }
  function applyPreview(request) {
    if (options.isCatalogStale?.()) throw issue('stale-preview')
    requirePreview(request)
    const choices = selectPreview(plans, request.rows), batch = []
    for (const [key, expected] of plans) {
      const selected = choices.get(key)
      if (!selected) replace(key, { status: 'skipped', reason: 'not-selected' })
      else {
        const { input, additions, disableReasoning, contextWindow, ...old } = rows.get(key)
        rows.set(key, { ...old, ...visible(selected) })
        batch.push({ expected, selected })
      }
    }
    clearPreview(); start(batch)
    return inspect()
  }
  function cancelPreview(request) {
    requirePreview(request)
    for (const key of plans.keys()) replace(key, { status: 'skipped', reason: 'cancelled' })
    clearPreview()
    return inspect()
  }
  function reconcile(event = {}) {
    const { startedAt, runId } = event
    if (disposed || !enabled || !timestamp(startedAt)) return inspect()
    let events
    if (overwrite) {
      if (event.fullScan !== true || !validId(runId) || runs.has(runId) || startedAt < lastScan ||
          !Array.isArray(event.ids) || !Array.isArray(event.freshFacts)) return inspect()
      runs.add(runId); lastScan = startedAt
      events = fullScanFields(event)
    } else events = appendFields(followup ?? new Map(), event)
    if (runner) followup = events
    else if (events.size || overwrite) start(stage(collect(events), overwrite))
    return inspect()
  }
  function dispose() { disposed = true; disable('disposed') }
  return { inspect, enable, disable, reconcile, applyPreview, cancelPreview, dispose,
    whenSettled: async () => { await runner; return inspect() },
  }
}
