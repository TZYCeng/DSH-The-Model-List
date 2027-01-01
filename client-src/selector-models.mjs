import { hiddenIndex } from './visibility-codec.mjs'
import { FIELD } from './constants.mjs'
import { modelFamily } from './model-family.mjs'
import { MODEL_KINDS } from './model-kinds.mjs'

const EMPTY = Object.freeze([])
const array = value => Array.isArray(value) ? value : EMPTY
const keyOf = (provider, id) => JSON.stringify([provider, id])
const originals = new WeakMap()

// Preference keys are exact pairs, not the legacy slash-separated visibility keys.
// Sorting is stable and leaves every unranked row in the adapter's original order.
function ranking(preferences) {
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

export function familyEnabled(preferences) {
  // The old family switch no longer hides the shortcut. The shared /model projection still respects takeover.
  return preferences?.takeover !== false
}

function matches(route, provider, id) {
  return route?.provider === provider && route.model === id
}

// Do not annotate shared Host objects. Only a displayed row with marks needs a
// copy. Keep the adapter name for family classification, not a parsed suffix.
function marked(model, suffix) {
  const original = originals.get(model) ?? model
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
        const model = originals.get(row) ?? row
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

// Family names ONLY label headings; never put one in ModelProviderGroup.id.
// Each entry retains its actual provider and its actual catalog model id.
function groupFamilies(entries, preferences) {
  const rank = ranking(preferences)
  if (!rank.empty) entries.sort((a, b) => rank.compare(a.key, b.key))
  const families = new Map()
  for (const row of entries) {
    const family = modelFamily(row.id, row.name)
    if (!families.has(family)) families.set(family, [])
    families.get(family).push(row)
  }
  return [...families].map(([family, rows]) => {
    const labels = new Set(), ambiguous = new Set()
    for (const { label } of rows) {
      if (labels.has(label)) ambiguous.add(label)
      labels.add(label)
    }
    // A provider display name can be shared by several relays. Touch users
    // cannot rely on a hover tooltip to disambiguate those otherwise equal rows.
    for (const row of rows) if (ambiguous.has(row.label)) row.label += ` (${row.provider} · ${row.id})`
    return { family, rows }
  })
}

/** Group the already projected Session directory, preserving same-id routes. */
export function familyChoices(snapshot, preferences, accountName) {
  const entries = []
  for (const group of snapshot.groups) {
    const provider = group.id
    const label = provider === 'deepseek-account' && accountName ? accountName : group.name || provider
    for (const model of group.models) {
      const original = originals.get(model) ?? model
      entries.push({ key: keyOf(provider, model.id), provider, id: model.id, name: original.name,
        label: `${label} · ${model.name || model.id}`, selected: matches(snapshot.current, provider, model.id) })
    }
  }
  return groupFamilies(entries, preferences)
}

/**
 * DSH 0.2.2-rc.5 gives /model an independent, display-only group field.
 * Match native row keys against the actual directory, never split a path or
 * guess a route. Preserve failure rows, active flags and the original row ID.
 */
export function familyOptions(options, snapshot, preferences) {
  if (!familyEnabled(preferences) || !Array.isArray(options)) return options
  const lookup = new Map()
  for (const group of snapshot.groups) {
    for (const model of group.models) {
      const id = `${group.id}/${model.id}`
      // Ambiguous IDs are not safe to reorder in the native selectionOf().
      if (lookup.has(id)) return options
      lookup.set(id, { provider: group.id, model })
    }
  }
  const entries = [], failures = []
  for (const option of options) {
    if (!option.group) { failures.push(option); continue }
    const route = lookup.get(option.id)
    if (!route || route.provider !== option.group.name) return options
    const { provider, model } = route
    const original = originals.get(model) ?? model
    entries.push({ option, provider, key: keyOf(provider, model.id), id: model.id, name: original.name,
      label: `${option.group.label || provider} · ${option.label}` })
  }
  const result = []
  for (const { family, rows } of groupFamilies(entries, preferences)) {
    const group = { name: family, label: family }
    for (const { option, label } of rows) result.push({ ...option, group, label })
  }
  return result.concat(failures)
}
