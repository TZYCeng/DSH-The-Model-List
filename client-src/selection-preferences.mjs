/** Stable keys are pairs, not slash joins. Preferences do not confer model access. */
export const preferenceKey = (provider, model) => JSON.stringify([provider, model])
export const preferenceLists = ['favorites', 'pins', 'order']
export const preferenceFlags = ['takeover', 'byFamily']
export function readPreferences(input) {
  const lists = Object.fromEntries(preferenceLists.map(k => [k, [...new Set(Array.isArray(input?.[k]) ? input[k].filter(validRouteKey) : [])]]))
  return { takeover: input?.takeover !== false, byFamily: true, ...lists }
}
function validRouteKey(key) {
  if (typeof key !== 'string' || key.length > 4000) return false
  try {
    const pair = JSON.parse(key)
    return Array.isArray(pair) && pair.length === 2 && pair.every((v,i)=>typeof v === 'string' && v.trim() && v.length <= (i ? 1024 : 512)) && key === JSON.stringify(pair)
  } catch { return false }
}
export function checkedPreferences(value) {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 5 ||
      !preferenceFlags.every(k => typeof value[k] === 'boolean') ||
      !preferenceLists.every(k => Array.isArray(value[k]) && value[k].length <= 10000 &&
        new Set(value[k]).size === value[k].length && value[k].every(validRouteKey))) throw Error('Invalid selection preferences')
  return readPreferences(value)
}
export function toggleRoute(prefs, field, key) {
  if (!['favorites','pins'].includes(field) || !validRouteKey(key)) return prefs
  const list = prefs[field]
  return { ...prefs, [field]: list.includes(key) ? list.filter(item => item !== key) : [key, ...list] }
}
export function moveRoute(prefs, orderedKeys, source, destination, fullKeys = orderedKeys) {
  const keys = [...new Set(orderedKeys)]
  const pins = new Set(prefs.pins), favorites = new Set(prefs.favorites)
  const tier = key => pins.has(key) ? 0 : favorites.has(key) ? 1 : 2
  const sourceTier = tier(source), tierKeys = keys.filter(key => tier(key) === sourceTier)
  const from = tierKeys.indexOf(source), to = tierKeys.indexOf(destination)
  if (from < 0 || to < 0 || from === to) return prefs
  tierKeys.splice(from, 1)
  tierKeys.splice(to, 0, source)
  // fullKeys is already ranked; appending missing routes gives them the same
  // unranked suffix semantics without moving other tiers or providers.
  const order = [...new Set([...prefs.order, ...fullKeys, ...keys])]
  const changed = new Set(tierKeys)
  let index = 0
  const nextOrder = order.map(key => changed.has(key) ? tierKeys[index++] : key)
  return { ...prefs, order: nextOrder }
}
