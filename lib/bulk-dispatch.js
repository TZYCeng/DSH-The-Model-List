/** Revision-bound dispatch. One namespace per Settings transaction; nothing
 * ever unsets a field in anticipation of a later successful write. */
import { isDeepStrictEqual } from 'node:util'
import { planBulkRow } from './bulk-efforts-plan.js'
import { fingerprint, readBulkSettings, readBulkWorld } from './bulk-world.js'
import { providerOperations, verifyProviderOperations } from './provider-write.js'

const sameTarget = (a, b) => a.registration === b.registration && a.adapter === b.adapter &&
  a.ns === b.ns && a.index === b.index && a.catalogProvider === b.catalogProvider && a.before === b.before

function prepare(world, { expected, selected }, revision) {
  const { provider, model, since } = expected
  const current = planBulkRow(world, { provider, model }, since)
  const { guard } = current
  if (!guard) return { reason: current.reason }
  if (!sameTarget(expected.guard, guard) || guard.revision !== revision) return { reason: 'target-changed' }
  if (guard.evidence !== expected.guard.evidence || !isDeepStrictEqual(guard.patch, expected.guard.patch)) return { reason: 'evidence-changed' }
  const route = world.routes.get(provider)
  const { patch } = selected.guard
  const { ops, refusal } = providerOperations(route.target, route.entry, guard.index, patch)
  if (refusal) return { reason: refusal }
  return { row: selected, ops, after: fingerprint(route, guard.index, patch),
    ...(since?.overwrite ? { learned: { fact: since.fact, startedAt: since.input, expected: world.learned.getExact(model) } } : {}) }
}

function verified(snapshot, { row, ops, after }) {
  const { guard, provider, model } = row
  const route = snapshot.routes.get(provider)
  return !!route && route.registration === guard.registration && route.adapter === guard.adapter &&
    route.target.ns === guard.ns && route.target.catalogProvider === guard.catalogProvider &&
    route.indices.get(model) === guard.index && verifyProviderOperations(route.entry, ops) &&
    fingerprint(route, guard.index) === after
}

// Keep an initial cancellation boundary before committing the rest of a large
// batch. Bound each group so disabling the switch can stop subsequent work.
function* transactions(batch) {
  const size = 64
  yield [batch[0]]
  for (const group of Map.groupBy(batch.slice(1), item => item.expected.guard.ns).values()) {
    for (let i = 0; i < group.length; i += size) yield group.slice(i, i + size)
  }
}

export async function dispatchBulk(options, batch, hooks) {
  // A preview can span several verification events. Do not let a newer row
  // silently rebase an older approval onto a newer revision in the same ns.
  const bases = new Map()
  for (const { expected: { guard } } of batch) {
    if (!bases.has(guard.ns)) bases.set(guard.ns, guard.revision)
  }
  const revisions = new Map(bases)
  const updates = new Map()
  for (const group of transactions(batch)) {
    if (!hooks.active()) break
    const ns = group[0].expected.guard.ns, revision = revisions.get(ns)
    const world = readBulkWorld(options)
    const ready = []
    for (const request of group) {
      const item = prepare(world, request, request.expected.guard.revision === bases.get(ns) ? revision : undefined)
      if (item.reason) hooks.skipped(request.selected, item.reason)
      else ready.push(item)
    }
    if (!ready.length || !hooks.active()) continue
    const ops = ready.flatMap(item => item.ops)
    hooks.dispatch(ready.map(item => item.row))
    let reason, snapshot
    if (options.isCatalogStale?.()) throw new Error('catalog-stale')
    try { await options.settings.mutate(ns, ops, revision) } catch { reason = 'settings-failed' }
    if (!reason) {
      try { snapshot = readBulkSettings(options, { readback: true }) } catch { reason = 'settings-unverified' }
    }
    let advance = true
    for (const item of ready) {
      let ok = false
      try { ok = !!snapshot && verified(snapshot, item) } catch { /* uncertain: never retry this row */ }
      if (!ok) advance = false
      else if (item.learned) updates.set(item.row.model, item.learned)
      hooks.settled(item.row, ok ? undefined : reason ?? 'settings-unverified')
    }
    hooks.afterMutation()
    if (advance) revisions.set(ns, snapshot.routes.get(ready[0].row.provider).entry.revision)
    else revisions.delete(ns)
  }
  if (!updates.size || !hooks.active() || typeof options.learned.replaceVerifiedEntries !== 'function') return
  // Only completed, selected models are eligible. Never rewrite the learned
  // file for each row; compare against the exact pre-dispatch records under lock.
  try {
    const accepted = options.learned.replaceVerifiedEntries(updates.values())
    for (const id of accepted) updates.delete(id)
  } catch { /* Keep provider success separate from a failed snapshot cleanup. */ }
  if (updates.size) hooks.retained(updates)
}
