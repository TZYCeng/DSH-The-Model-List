/** Plan against authoritative settings, never against display facts or CSV paths. */
import { isDeepStrictEqual as equal } from 'node:util'
import { createHash } from 'node:crypto'
import { hiddenIndex, editHiddenRoutes } from '../client-src/visibility-codec.mjs'
import { readOurFreeModelRoutes } from './provider-identity.js'
import { findRegisteredTarget, findSettingsEntry, isConfigExpression, isPiAiRouteAdapter, ownAt, rawSettingsEntries } from './provider-write.js'
import { CONFIG_FIELDS, manualFields, MAX_MODELS, record, refuse, routeId, validConfig, validPreferences, validRoute } from './backup-csv.js'

const revision = n => Number.isSafeInteger(n) && n >= 0
const fieldsOf = model => Object.fromEntries(CONFIG_FIELDS.filter(key => model[key] !== undefined).map(key => [key, model[key]]))
const nestedExpression = v => isConfigExpression(v) || ((record(v) || Array.isArray(v)) && Object.values(v).some(nestedExpression))
const hasExpression = (root, path) => path.some((_, i) => isConfigExpression(ownAt(root, path.slice(0, i + 1)))) || isConfigExpression(root)

function customProvider(deps, provider, registry) {
  const { llm, settings } = deps
  const { directory, raw, descriptors, protectedRoutes } = registry
  const target = findRegisteredTarget(directory, provider, raw)
  if (!target || target.catalogProvider || protectedRoutes.has(provider) || typeof settings?.mutate !== 'function') return null
  const registration = llm.adapters?.get?.(provider)
  if (llm.adapters instanceof Map && !isPiAiRouteAdapter(registration?.adapter)) return null
  const entry = findSettingsEntry(descriptors, provider, target.ns, raw)
  if (!entry || !revision(entry.revision)) return null
  const path = [...target.path, 'models']
  const layers = [entry.raw?.current, entry.raw?.override, entry.descriptor.user]
  const profile = ownAt(entry.raw?.current, target.path)
  if (!record(profile) || layers.some(layer => hasExpression(layer, path))) return null
  const models = entry.models ?? []
  const originals = profile.models === undefined ? [] : profile.models
  if (!Array.isArray(originals) || originals.length !== models.length) return null
  const byId = new Map()
  for (const [index, model] of models.entries()) {
    const original = originals[index]
    if (!record(original) || typeof original.id !== 'string' || original.id !== model?.id || byId.has(model.id) || isConfigExpression(original)) return null
    const config = fieldsOf(original)
    // [] is the schema default. A missing field is different from an explicit [].
    const projected = fieldsOf(model)
    if (config.input === undefined && projected.input?.length === 0) delete projected.input
    const blocked = !validConfig(config) || !equal(config, projected) || layers.some(layer => {
      const at = ownAt(layer, [...path, String(index)])
      return at !== undefined && (!record(at) || isConfigExpression(at) || at.id !== original.id || nestedExpression(fieldsOf(at)))
    })
    byId.set(original.id, { index, config: blocked ? null : config, name: model.name })
  }
  return { ns: target.ns, revision: entry.revision, registration, path, byId, defaultReasoning: entry.defaultReasoning, raw: entry.raw }
}

function registryOf({ llm, settings, configEditor }) {
  const descriptors = settings.describe({ redactSecrets: true })
  const directory = llm.listConfigurableProviders()
  const raw = rawSettingsEntries(configEditor)
  const protectedRoutes = readOurFreeModelRoutes(llm, configEditor, directory)
  return { descriptors, directory, raw, protectedRoutes }
}

function visibilityOf({ namespace, liveList }, registry) {
  const rows = registry.descriptors.filter(row => row.ns === namespace)
  const row = rows.length === 1 ? rows[0] : undefined
  const hidden = row?.value?.hidden ?? liveList?.()
  if (!validPreferences(hidden)) refuse('preferences', 503)
  const raw = registry.raw.get(namespace)
  const writable = revision(row?.revision) && Array.isArray(row.value?.hidden) &&
    ![raw?.current, raw?.override, row.user].some(layer => isConfigExpression(layer) || nestedExpression(layer?.hidden))
  return { hidden: [...hidden], revision: writable ? row.revision : null }
}

/** A manual or automatic backup always re-reads raw declarations and the strict
 * override store. A missing/unreadable settings layer is not an empty snapshot. */
export function captureBackup(deps, catalog) {
  const registry = registryOf(deps)
  const visibility = visibilityOf(deps, registry)
  const index = hiddenIndex(visibility.hidden)
  const local = deps.overrides.read()
  const revisions = new Map(local.revisions.map(r => [routeId(r.provider, r.model), r.revision]))
  const targets = new Map(), inventory = new Map()
  let skipped = 0
  function item(provider, model) {
    const key = routeId(provider, model)
    if (!inventory.has(key)) {
      if (inventory.size >= MAX_MODELS) refuse('limit', 413)
      inventory.set(key, { provider, model, config: null, manual: null })
    }
    return inventory.get(key)
  }
  for (const group of catalog?.groups ?? []) {
    for (const model of group.models ?? []) {
      if (!validRoute(group.id, model.id)) { skipped++; continue }
      const row = item(group.id, model.id)
      row.kind = model.kind
      row.name = model.name
      row.listed = true
    }
  }
  for (const { provider } of registry.directory) {
    if (!validRoute(provider, 'id') || targets.has(provider)) continue
    const target = customProvider(deps, provider, registry)
    if (!target) continue
    targets.set(provider, target)
    for (const [model, original] of target.byId) {
      if (!validRoute(provider, model)) { skipped++; continue }
      const row = item(provider, model)
      row.config = original.config
      row.name ??= original.name
    }
  }
  for (const entry of local.overrides) {
    if (!validRoute(entry.provider, entry.model)) { skipped++; continue }
    const row = item(entry.provider, entry.model)
    row.manual = manualFields(entry)
  }
  const rows = []
  for (const row of inventory.values()) {
    const { provider, model, config, manual, name, kind } = row
    row.hidden = index.hasRoute(provider, model, kind, name)
    rows.push({ provider, model, config, manual, hidden: row.hidden })
  }
  return { targets, inventory, visibility, revisions, skipped, snapshot: { rows, hidden: visibility.hidden } }
}

function detail(row, code) { return { provider: row.provider, model: row.model, code } }

export function planRestore(source, current) {
  const actions = [], skipped = [], changes = []
  const totals = { add: 0, update: 0, manual: 0, visibility: 0, unchanged: 0 }
  const additions = new Map()
  const visibilityIndex = hiddenIndex(current.visibility.hidden)
  for (const row of source.rows) {
    const { provider, model, config, manual } = row
    const target = current.targets.get(provider)
    if (!target) { skipped.push(detail(row, 'provider')); continue }
    const key = routeId(provider, model)
    const old = current.inventory.get(key)
    const match = target.byId.get(model)
    const add = !match && config !== null
    if (!match && !add && !old?.listed) { skipped.push(detail(row, 'missing')); continue }
    if (match?.config === null && config !== null) { skipped.push(detail(row, 'unsafe')); continue }
    const changed = config === null ? [] : CONFIG_FIELDS.filter(field => !equal(config[field], match?.config?.[field]))
    const ladder = config?.reasoningEfforts, level = target.defaultReasoning
    if ((add || changed.includes('reasoningEfforts')) && level && ladder !== undefined &&
        (ladder === false ? level !== 'off' : !Object.hasOwn(ladder, level))) { skipped.push(detail(row, 'default')); continue }
    const manualChange = !equal(old?.manual ?? null, manual)
    // A restored manual kind may change whether this model is hidden by default.
    const kind = manual?.kind ?? (old?.manual?.kind ? undefined : old?.kind)
    const route = { provider, model, name: old?.name, kind }
    const hiddenAfterLabels = visibilityIndex.hasRoute(provider, model, kind, route.name)
    const visibilityChange = hiddenAfterLabels !== row.hidden
    if (visibilityChange && current.visibility.revision === null) { skipped.push(detail(row, 'visibility')); continue }
    if (!add && !changed.length && !manualChange && !visibilityChange) { totals.unchanged++; continue }
    const position = add ? target.byId.size + (additions.get(provider) ?? 0) : match?.index
    const path = [...target.path, String(position)]
    const ops = add ? [{ op: 'set', path, value: { id: model, ...config } }] : changed.map(field => config[field] === undefined
      ? { op: 'unset', path: [...path, field] } : { op: 'set', path: [...path, field], value: config[field] })
    if (add) { additions.set(provider, (additions.get(provider) ?? 0) + 1); totals.add++ }
    else if (ops.length) totals.update++
    if (manualChange) totals.manual++
    if (visibilityChange) totals.visibility++
    actions.push({ row, route, position, ops, manualChange, visibilityChange, revision: current.revisions.get(key) ?? null,
      ns: target.ns, expectedRevision: target.revision })
    changes.push({ provider, model, add, fields: changed,
      ...(ops.length ? { before: match?.config ?? null, after: config } : {}),
      ...(manualChange ? { manualBefore: old?.manual ?? null, manualAfter: manual } : {}),
      ...(visibilityChange ? { hidden: row.hidden } : {}) })
  }
  const preview = { totals, changes, skipped, count: source.rows.length }
  const fingerprint = createHash('sha256').update(JSON.stringify([source, actions, preview, current.visibility])).digest('hex')
  return { actions, preview, fingerprint }
}

// Project only the exact matched preferences through the same codec as the menu.
// Do not replace the full hidden[] array: it may include other routes or a
// colliding legacy slash key, and an unavailable provider must not be touched.
function nextVisibility(hidden, actions) {
  for (const hide of [true, false]) {
    const routes = actions.filter(a => a.visibilityChange && a.row.hidden === hide).map(a => a.route)
    if (routes.length) hidden = editHiddenRoutes(hidden, routes, !hide)
  }
  if (!validPreferences(hidden)) refuse('preferences')
  return hidden
}

/** Namespace CAS + raw and live readback. Never retry an uncertain write. */
export async function applyRestore(deps, current, plan, active) {
  const groups = new Map(), failures = [], failed = new Set()
  function fail(action, code) { failures.push(detail(action.row, code)); failed.add(action) }
  for (const action of plan.actions) {
    if (!groups.has(action.ns)) groups.set(action.ns, [])
    groups.get(action.ns).push(action)
  }
  for (const [ns, actions] of groups) {
    let dispatched = false
    try {
      const registry = registryOf(deps)
      const providers = new Set(actions.map(a => a.row.provider))
      for (const provider of providers) {
        const target = customProvider(deps, provider, registry), expected = current.targets.get(provider)
        if (!target || target.ns !== ns || target.revision !== expected.revision || target.registration !== expected.registration ||
            !equal(target.byId, expected.byId)) refuse('stale')
      }
      const ops = actions.flatMap(a => a.ops)
      if (!active()) refuse('stale')
      if (ops.length) {
        dispatched = true
        await deps.settings.mutate(ns, ops, actions[0].expectedRevision)
        const after = registryOf(deps)
        const readback = new Map([...providers].map(p => [p, customProvider(deps, p, after)]))
        for (const action of actions) {
          const { provider, model, config } = action.row
          const target = readback.get(provider), actual = target?.byId.get(model)
          if (!target || target.ns !== ns || target.registration !== current.targets.get(provider).registration ||
            (action.ops.length && (actual?.index !== action.position || !equal(config, actual.config) ||
              !action.ops.every(op => equal(ownAt(target.raw.override, op.path), op.value))))) fail(action, 'unverified')
        }
      }
    } catch (error) {
      for (const action of actions) if (!failed.has(action)) fail(action, !dispatched || error?.code === 'SETTINGS_CONFLICT' ? 'conflict' : 'unverified')
    }
  }
  // Re-check ownership after every async settings operation before touching the
  // local store. Its own per-entry revision guards edits made in another tab.
  try {
    const registry = registryOf(deps)
    const checked = new Map()
    for (const action of plan.actions) {
      if (failed.has(action)) continue
      const { provider, model, manual } = action.row
      if (!checked.has(provider)) checked.set(provider, customProvider(deps, provider, registry))
      const target = checked.get(provider)
      if (!active() || !target || target.ns !== action.ns || target.registration !== current.targets.get(provider).registration ||
          (action.position !== undefined && target.byId.get(model)?.index !== action.position)) { fail(action, 'conflict'); continue }
      if (!action.manualChange) continue
      try {
        const result = deps.overrides.compareAndCommit({ provider, model, ...manual }, action.revision)
        if (!result.ok || !equal(manualFields(result.entry), manual)) fail(action, 'manual')
      } catch { fail(action, 'manual') }
    }
  } catch { for (const action of plan.actions) if (!failed.has(action)) fail(action, 'conflict') }
  const visible = plan.actions.filter(a => !failed.has(a) && a.visibilityChange)
  if (visible.length) {
    try {
      const before = visibilityOf(deps, registryOf(deps))
      if (!active() || !equal(before, current.visibility)) refuse('stale')
      const hidden = nextVisibility(before.hidden, visible)
      await deps.settings.mutate(deps.namespace, [{ op: 'set', path: ['hidden'], value: hidden }], before.revision)
      if (!equal(visibilityOf(deps, registryOf(deps)).hidden, hidden)) refuse('unverified')
    } catch { for (const action of visible) fail(action, 'visibility') }
  }
  return { applied: plan.actions.length - failed.size, failures, skipped: plan.preview.skipped.length }
}
