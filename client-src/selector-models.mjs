import { hiddenIndex } from './visibility-codec.mjs'
import { FIELD } from './constants.mjs'
import { MODEL_KINDS } from './model-kinds.mjs'

const EMPTY = Object.freeze([])
const array = value => Array.isArray(value) ? value : EMPTY
export const keyOf = (provider, id) => JSON.stringify([provider, id])
const originals = new WeakMap()
export const originalModel = model => originals.get(model) ?? model

// Preference keys are exact pairs, not the legacy slash-separated visibility keys.
// Sorting is stable and leaves every unranked row in the adapter's original order.
export function ranking(preferences) {
  const pins = new Set(array(preferences?.pins))
  const favorites = new Set(array(preferences?.favorites))
  const order = new Map()
  for (const key of array(preferences?.order)) if (!order.has(key)) order.set(key, order.size)
  const tier = key => pins.has(key) ? 0 : favorites.has(key) ? 1 : 2
  return {
    compare: (a, b) => tier(a) - tier(b) || (order.get(a) ?? order.size) - (order.get(b) ?? order.size),
    suffix: key => (pins.has(key) ? ' 📌' : '') + (favorites.has(key) ? ' ★' : ''),
    empty: !pins.size && !favorites.size && !order.size,
  }
}

function sorted(models, provider, rank) {
  if (rank.empty || models.length < 2) return models
  const rows = models.map(model => ({ model, key: keyOf(provider, model.id) }))
  rows.sort((a, b) => rank.compare(a.key, b.key))
  return rows.every((row, i) => row.model === models[i]) ? models : rows.map(row => row.model)
}

/** A pure sort for management lists too: no hiding, renaming or copying of model objects. */
export function rankModels(models, provider, preferences) {
  return sorted(models, provider, ranking(preferences))
}

// Do not annotate shared Host objects. Only a displayed row with marks needs a
// copy. Keep the adapter name for family classification, not a parsed suffix.
function marked(model, suffix) {
  const original = originalModel(model)
  if (!suffix) return original
  const name = (original.name || original.id) + suffix
  if (model.name === name) return model
  const display = { ...original, name }
  originals.set(display, original)
  return display
}

/** Build once per visibility or override list, not once per model or session. */
export function createVisibilityPolicy(value, entries = EMPTY) {
  const preferences = value?.preferences
  if (preferences?.takeover === false) return null
  const hidden = hiddenIndex(value?.[FIELD])
  const rank = ranking(preferences)
  // Native Session rows usually lack kind. Use the exact manual fact only
  // for default visibility; never annotate the shared catalog or infer a route.
  const kinds = new Map()
  for (const entry of entries) {
    if (MODEL_KINDS.includes(entry?.kind)) kinds.set(keyOf(entry.provider, entry.model), entry.kind)
  }
  return {
    rank,
    visible(provider, id, kind, name) {
      const override = kinds.size ? kinds.get(keyOf(provider, id)) : undefined
      return !hidden.hasRoute(provider, id, override ?? kind, name)
    },
  }
}

// Host sends the ordered rows without decoration. Browser-only marks are never
// serialized into another client's catalog or written back as adapter names.
// A selected model remains a valid route, not an exception to menu visibility.
export function makeProjection(value, entries, { decorate = true } = {}) {
  const policy = createVisibilityPolicy(value, entries)
  if (!policy) return catalog => catalog
  const { rank } = policy
  return catalog => {
    if (!Array.isArray(catalog?.groups)) return catalog
    let changed = false
    const groups = []
    for (const group of catalog.groups) {
      if (typeof group?.id !== 'string' || !Array.isArray(group.models)) return catalog
      const visible = []
      for (const row of group.models) {
        if (typeof row?.id !== 'string') return catalog
        const model = originalModel(row)
        if (!policy.visible(group.id, model.id, model.kind, model.name)) continue
        visible.push(decorate ? marked(row, rank.empty ? '' : rank.suffix(keyOf(group.id, model.id))) : model)
      }
      const models = sorted(visible, group.id, rank)
      if (models.length === group.models.length && models.every((m, i) => m === group.models[i])) groups.push(group)
      else {
        changed = true
        if (models.length) groups.push({ ...group, models })
      }
    }
    return changed ? { ...catalog, groups } : catalog
  }
}

/** External-store selector, including the opt-in adapter for raw modelCatalog().value. */
export function createSelectorView(form, overrides) {
  let lastList, lastPreferences, lastEntries, project
  const getProjection = () => {
    const value = form.getSnapshot()?.value
    const list = array(value?.[FIELD])
    const entries = array(overrides?.getSnapshot()?.entries)
    if (lastList !== list || lastPreferences !== value?.preferences || lastEntries !== entries) {
      project = makeProjection(value, entries)
      lastList = list
      lastPreferences = value?.preferences
      lastEntries = entries
    }
    return project
  }
  return {
    subscribe(listener) {
      const stop = form.subscribe(listener)
      const stopKinds = overrides?.subscribe(listener, { selector: true })
      return () => { stop(); stopKinds?.() }
    },
    getProjection,
    project: (catalog, current) => getProjection()(catalog, current),
  }
}
