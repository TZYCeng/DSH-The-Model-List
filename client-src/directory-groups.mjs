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
