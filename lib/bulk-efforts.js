/** One Host mount, one switch, and one in-flight Settings mutation. */
import { isDeepStrictEqual } from 'node:util'
import { writeCapabilities } from './provider-write.js'
import { enumerateBulk, planBulkRow, readBulkWorld, routeKey } from './bulk-efforts-plan.js'

const issue = code => Object.assign(new Error(code), { code: `bulk-efforts/${code}` })
const sameTarget = (a, b) => !!a && !!b && a.registration === b.registration && a.adapter === b.adapter &&
  a.ns === b.ns && a.index === b.index && a.catalogProvider === b.catalogProvider &&
  a.before === b.before && a.localRevision === b.localRevision
const visible = ({ guard, since, ...safe }) => safe
const keyOf = ({ provider, model }) => routeKey(provider, model)

export function createBulkEffortService(options = {}) {
  const { settings, llm, configEditor, onApplied } = options
  let enabled = false, disposed = false, epoch = 0, runner = null, inFlight = null, followup = null
  let rows = new Map()
  // A transport rejection or failed readback may still have persisted edits.
  const uncertain = new Set()
  const trace = (step, data) => { try { options.trace?.('bulk-efforts', step, data) } catch { /* diagnostic only */ } }
  const active = generation => !disposed && enabled && generation === epoch
  const replace = (key, props) => rows.set(key, { ...rows.get(key), ...props })
  const world = () => {
    try { return readBulkWorld(options, true) } catch { throw issue('read-unavailable') }
  }
  function inspect() {
    const list = [...rows.values()].map(visible)
    const counts = { pending: 0, written: 0, skipped: 0, failed: 0 }
    for (const row of list) counts[row.status]++
    return { enabled, running: runner !== null, counts, total: list.length, eligible: counts.pending, skipped: counts.skipped,
      unverified: list.filter(row => row.outcomeUnknown).length, rows: structuredClone(list) }
  }
  function plan(snapshot, identity, since) {
    return uncertain.has(keyOf(identity))
      ? { ...identity, status: 'failed', reason: 'prior-write-unverified', outcomeUnknown: true }
      : { ...identity, ...planBulkRow(snapshot, identity, since), since }
  }
  function collect(events) {
    const snapshot = world()
    return enumerateBulk(snapshot).filter(({ model }) => !events || events.has(model))
      .map(identity => plan(snapshot, identity, events?.get(identity.model)))
  }

  async function runBatch(batch, generation) {
    const revisions = new Map(batch.map(row => [row.guard.ns, row.guard.revision]))
    for (const expected of batch) {
      if (!active(generation)) break
      const { provider, model, since } = expected
      const key = keyOf(expected)
      try {
        const current = plan(world(), { provider, model }, since)
        const { input, additions, guard } = current
        if (!sameTarget(expected.guard, guard) || guard.revision !== revisions.get(guard.ns)) {
          replace(key, { status: 'skipped', reason: guard ? 'target-changed' : current.reason }); continue
        }
        if (current.status !== 'pending' || !isDeepStrictEqual(visible(expected), visible(current)) ||
            !isDeepStrictEqual(expected.guard.patch, guard.patch)) {
          replace(key, { status: 'skipped', reason: 'evidence-changed' }); continue
        }
        const result = await writeCapabilities(settings, { provider, model, input, efforts: additions }, {
          directEffort: true, referencePrefill: true, llm, configEditor, confirmedTarget: guard,
          onDispatch() {
            if (!active(generation)) throw issue('disabled')
            inFlight = key
            replace(key, { reason: 'dispatched', dispatched: true })
            trace('write.dispatch', { provider, model, efforts: additions, fields: Object.keys(guard.patch), writing: true })
          },
        })
        const dispatched = inFlight === key
        if (dispatched) inFlight = null
        if (dispatched && !disposed) { try { onApplied?.(provider, model) } catch { /* cache invalidation */ } }
        if (!result.written) {
          const reason = result.reasoningConflict ?? result.reason ?? 'write-failed'
          if (dispatched) uncertain.add(key)
          replace(key, { status: dispatched || ['settings-failed','settings-unverified','describe-failed'].includes(reason) ? 'failed' : 'skipped',
            reason, ...(dispatched ? { outcomeUnknown: true } : {}) })
          trace('write.refused', { provider, model, reason, readBack: false }); continue
        }
        const old = rows.get(key)
        replace(key, { status: 'written', reason: current.unresolvedEfforts?.length && !since ? 'partial' : 'verified',
          ...(input ? { writtenInput: input } : {}),
          ...(additions ? { writtenEfforts: [...new Set([...(old.writtenEfforts ?? []), ...additions])] } : {}) })
        trace('write.verified', { provider, model, efforts: additions, fields: result.fields, readBack: true })
        if (!active(generation)) break
        // Only advance the shared revision after the predicted update to this
        // destination is visible. Every later row is still rechecked separately.
        const after = plan(world(), { provider, model })
        if (sameTarget({ ...guard, before: guard.after }, after.guard)) revisions.set(guard.ns, after.guard.revision)
      } catch {
        if (rows.get(key).status === 'written') continue
        const sent = inFlight === key
        if (sent) { inFlight = null; uncertain.add(key) }
        replace(key, { status: 'failed', reason: sent ? 'write-failed' : 'read-unavailable', ...(sent ? { outcomeUnknown: true } : {}) })
      }
    }
  }

  function reconcileBatch(events) {
    const plans = collect(events)
    for (const row of plans) {
      const key = keyOf(row), old = rows.get(key)
      if (old?.status === 'written' && row.status !== 'pending') continue
      rows.set(key, { ...row, ...(old?.writtenInput ? { writtenInput: old.writtenInput } : {}),
        ...(old?.writtenEfforts ? { writtenEfforts: old.writtenEfforts } : {}) })
    }
    return plans.filter(row => row.status === 'pending')
  }
  function start(batch) {
    if (!batch.length) return
    const generation = epoch
    runner = Promise.resolve().then(async () => {
      let next = batch
      while (active(generation)) {
        await runBatch(next, generation)
        if (!active(generation) || !followup) break
        const events = followup; followup = null
        next = reconcileBatch(events)
      }
    }).catch(() => disable('read-unavailable'))
      .finally(() => { runner = null; inFlight = null; followup = null })
  }
  function enable() {
    if (disposed) throw issue('disposed')
    if (enabled || runner) throw issue('busy')
    const plans = collect()
    enabled = true; epoch++
    rows = new Map(plans.map(row => [keyOf(row), row]))
    start(plans.filter(row => row.status === 'pending'))
    trace('enable', { enabled: true, count: plans.length, running: runner !== null })
    return inspect()
  }
  function disable(reason = 'disabled') {
    enabled = false; epoch++; followup = null
    for (const [key, row] of rows) {
      if (row.status === 'pending' && key !== inFlight) replace(key, { status: 'skipped', reason })
    }
    trace('disable', { enabled: false, pending: inFlight ? 1 : 0 })
    return inspect()
  }
  function reconcile({ effortIds = [], inputIds = [], startedAt } = {}) {
    if (disposed || !enabled || !Number.isSafeInteger(startedAt) || startedAt <= 0) return inspect()
    const events = runner ? (followup ??= new Map()) : new Map()
    for (const [field, ids] of [['effort', effortIds], ['input', inputIds]]) {
      for (const id of ids) {
        const times = events.get(id) ?? {}
        times[field] = Math.max(times[field] ?? 0, startedAt)
        events.set(id, times)
      }
    }
    if (!runner && events.size > 0) start(reconcileBatch(events))
    return inspect()
  }
  function dispose() { disposed = true; disable('disposed') }
  return { inspect, enable, disable, reconcile, dispose,
    whenSettled: async () => { await runner; return inspect() },
  }
}
