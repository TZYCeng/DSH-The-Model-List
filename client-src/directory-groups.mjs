import { overrideIdentity } from './catalog-store.mjs'
import { familyModelLabel, modelFamily, OTHER_FAMILY } from './model-family.mjs'
import { modelIsHidden } from './pure.mjs'

export function directoryFamilies(models) {
  const names = new Set(models.map(model => modelFamily(model.id, model.name)))
  const other = names.delete(OTHER_FAMILY)
  const result = [...names].sort((a, b) => a.localeCompare(b, 'en'))
  if (other) result.push(OTHER_FAMILY)
  return result
}

/**
 * The grouping key only decides where to paint rows. A route always carries its
 * original provider and model, including when two providers use the same ID.
 * Compare named models across providers but never merge distinct route records.
 */
export function directoryGroups(groups, hidden, byModel) {
  const blocks = new Map()
  for (const group of groups) {
    for (const model of group.models ?? []) {
      const key = byModel ? familyModelLabel(model.id) : group.id
      let block = blocks.get(key)
      if (!block) {
        block = { key, rows: [], shown: [], hidden: [], providers: new Set() }
        blocks.set(key, block)
      }
      const shown = !modelIsHidden(hidden, group, model)
      const route = { provider: group.id, model: model.id, kind: model.kind, name: model.name }
      block.rows.push({ group, model, id: overrideIdentity(group.id, model.id), shown, route })
      block.providers.add(group.id)
      if (shown) block.shown.push(route)
      else block.hidden.push(route)
    }
  }
  return [...blocks.values()]
}

/** A family comparison counts providers, not all the models in each provider. */
export function groupSummary(block, { activeFilters = false, byModel = false, allCount = block.rows.length } = {}) {
  const matches = block.rows.length
  if (byModel) return { key: 'directory.family.count', values: { count: block.providers.size, total: matches } }
  return activeFilters
    ? { key: 'group.matchCount', values: { matches, total: allCount } }
    : { key: 'group.count', values: { total: matches } }
}

/** Apply the filters before this step, but never exclude a folded route. */
export function visibilityTargets(blocks, visible) {
  return blocks.flatMap(block => visible ? block.hidden : block.shown)
}
