/** Host-only transformation from a one-shot selection to a narrower patch.
 * No paths, wire tokens, settings revisions or policy flags come from the UI. */
import { routeKey, validId } from './bulk-world.js'

export const issue = code => Object.assign(new Error(code), { code: `bulk-efforts/${code}` })
export const keyOf = ({ provider, model }) => routeKey(provider, model)
const allowed = new Set(['provider', 'model', 'input', 'contextWindow', 'additions', 'disableReasoning'])
const invalid = () => { throw issue('invalid-selection') }

function subset(items, planned) {
  if (items === undefined) return []
  if (!Array.isArray(items) || items.length > (planned?.length ?? 0) || new Set(items).size !== items.length ||
      items.some(id => !planned.includes(id))) invalid()
  return planned?.filter(id => items.includes(id)) ?? []
}

function edit(row, request) {
  const { input, additions, disableReasoning, contextWindow, ...identity } = row
  const modalities = subset(request.input, input), effortIds = subset(request.additions, additions)
  const patch = {}, selected = {}
  if (modalities.length) {
    if (!modalities.includes('text')) invalid()
    selected.input = patch.input = modalities
  }
  if (request.contextWindow !== undefined) {
    if (!contextWindow || !Number.isSafeInteger(request.contextWindow) || request.contextWindow <= 0) invalid()
    selected.contextWindow = patch.contextWindow = request.contextWindow
  }
  if (request.disableReasoning !== undefined && typeof request.disableReasoning !== 'boolean') invalid()
  if (request.disableReasoning) {
    if (!disableReasoning) invalid()
    selected.disableReasoning = true; patch.reasoningEfforts = false
  }
  if (effortIds.length) {
    const { requiredEffort, patch: original } = row.guard
    if (requiredEffort && !effortIds.includes(requiredEffort)) invalid()
    selected.additions = effortIds
    // In fill mode this retains pre-existing mappings, even when they are
    // custom tokens. In overwrite mode the original map is already fresh.
    patch.reasoningEfforts = Object.fromEntries(Object.entries(original.reasoningEfforts)
      .filter(([id]) => !additions.includes(id) || effortIds.includes(id)))
    if (original.supportsReasoningEffort) patch.supportsReasoningEffort = true
  }
  if (Object.keys(patch).length) return { ...identity, ...selected, guard: { ...identity.guard, patch } }
}

export function selectPreview(plans, rows) {
  if (!Array.isArray(rows) || rows.length > plans.size) invalid()
  const choices = new Map()
  for (const item of rows) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !validId(item.provider) || !validId(item.model) ||
        Object.keys(item).some(field => !allowed.has(field))) invalid()
    const key = keyOf(item), row = plans.get(key)
    if (!row || choices.has(key)) invalid()
    choices.set(key, edit(row, item))
  }
  return choices
}
