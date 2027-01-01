/** Index the unfiltered directory, never the current search or family blocks. */
export function providerVisibility(groups, hidden, modelIsHidden) {
  const providers = new Map()
  let hiddenCount = 0
  for (const group of groups) {
    const provider = group.id
    let entry = providers.get(provider)
    if (!entry) {
      entry = { shown: [], hidden: [], ids: new Set() }
      providers.set(provider, entry)
    }
    for (const model of group.models ?? []) {
      if (entry.ids.has(model.id)) continue
      entry.ids.add(model.id)
      const route = { provider, model: model.id, kind: model.kind, name: model.name }
      if (modelIsHidden(hidden, group, model)) {
        entry.hidden.push(route)
        hiddenCount++
      } else entry.shown.push(route)
    }
  }
  return { hiddenCount, targets(provider, visible) {
    const entry = providers.get(provider)
    return (visible ? entry?.hidden : entry?.shown) ?? []
  } }
}

/** A missing provider must invalidate confirmation, not widen it to all matches. */
export function confirmedVisibilityTargets(confirm, providers, hiddenMatches, shownMatches) {
  if (confirm.provider !== undefined) return providers.targets(confirm.provider, confirm.visible)
  return confirm.visible ? hiddenMatches : shownMatches
}
