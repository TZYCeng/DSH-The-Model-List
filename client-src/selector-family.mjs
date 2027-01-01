import { modelFamily } from './model-family.mjs'
import { FAMILY_PICKER_ID, featureEnabled } from './feature-groups.mjs'
import { keyOf, ranking, originalModel } from './selector-models.mjs'

// Keep only the two flags needed by the picker. Do not subscribe to the full model catalog.
function flags(row) {
  if (row?.id !== FAMILY_PICKER_ID) return { features: [] }
  return { features: [{ id: FAMILY_PICKER_ID, installed: row.installed === true, enabled: row.enabled === true }] }
}

// The main client owns the running manifest; mounting a menu never reads it again.
export function createFamilyStore(row) {
  const listeners = new Set()
  let snapshot = flags(row)
  return {
    getSnapshot: () => snapshot,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    update(next) { snapshot = flags(next); for (const fn of listeners) fn() },
    dispose() { listeners.clear(); snapshot = flags() },
  }
}

export function familyEnabled(preferences, features) {
  // A legacy grouping preference alone must never opt an installation in.
  return preferences?.takeover !== false && featureEnabled(features, FAMILY_PICKER_ID)
}

function matches(route, provider, id) {
  return route?.provider === provider && route.model === id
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
export function familyChoices(snapshot, preferences, accountName, originalOf = originalModel) {
  const entries = []
  for (const group of snapshot.groups) {
    const provider = group.id
    const label = provider === 'deepseek-account' && accountName ? accountName : group.name || provider
    for (const model of group.models) {
      const original = originalOf(model)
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
export function familyOptions(options, snapshot, preferences, features, originalOf = originalModel) {
  if (!familyEnabled(preferences, features) || !Array.isArray(options)) return options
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
    const original = originalOf(model)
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
