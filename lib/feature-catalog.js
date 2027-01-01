import { normalizeFeatureDefinition, resolveFeatureSelection } from './feature-registry.js'

export const FEATURE_API_VERSION = 1
export const RESPONSE_ID = 'response-compat'
const bundled = { source: 'bundled', version: '3.4.1' }
const rawDefinitions = [
  { ...bundled, id: 'model-catalog', group: 'models', removable: false },
  { ...bundled, id: 'capability-verifier', group: 'models' },
  { ...bundled, id: 'bulk-efforts', group: 'models', requires: ['capability-verifier'] },
  { ...bundled, id: 'subagent-descriptions', group: 'agent-tools' },
  { ...bundled, id: 'command-mode', group: 'agent-tools' },
  { id: 'official-auxiliary-model', group: 'models', source: 'official', version: '0.4.0-alpha.1', requires: ['model-catalog'] },
  { ...bundled, id: RESPONSE_ID, group: 'models', removable: false, locked: false },
]
export const FEATURE_DEFINITIONS = Object.freeze(rawDefinitions.map(normalizeFeatureDefinition))
export const DEFAULT_FEATURE_IDS = Object.freeze(FEATURE_DEFINITIONS.filter(item => item.defaultEnabled).map(item => item.id))

export function normalizeFeatureSelection(value) {
  if (!Array.isArray(value) || value.length === 0) return [...DEFAULT_FEATURE_IDS]
  return resolveFeatureSelection(FEATURE_DEFINITIONS, value)
}

/** An uninstalled prerequisite takes its dependants out of the installed set too. */
export function normalizeRemovedFeatures(ids) {
  const removed = new Set()
  const remove = id => {
    if (removed.has(id) || !FEATURE_DEFINITIONS.some(item => item.id === id && item.removable)) return
    removed.add(id)
    for (const item of FEATURE_DEFINITIONS) if (item.requires.includes(id)) remove(item.id)
  }
  for (const id of ids) remove(id)
  return [...removed]
}

/** A single change may add prerequisites or disable their dependants. */
export function changeFeatureSelection(selected, id, enabled) {
  const item = FEATURE_DEFINITIONS.find(feature => feature.id === id)
  if (!item || typeof enabled !== 'boolean') throw new TypeError('invalid feature change')
  if (item.locked) throw new Error('fixed feature')
  const next = normalizeFeatureSelection(selected)
  if (enabled) return normalizeFeatureSelection([...next, id])
  const disabled = item.removable ? normalizeRemovedFeatures([id]) : [id]
  return next.filter(key => !disabled.includes(key))
}

export function createFeatureManifest(selected = DEFAULT_FEATURE_IDS, {
  removed = [], responseBlock = null, responseWarning = null, responseEnabled,
} = {}) {
  const selection = new Set(normalizeFeatureSelection(selected))
  const absent = new Set(normalizeRemovedFeatures(removed))
  return Object.freeze({
    apiVersion: FEATURE_API_VERSION,
    features: Object.freeze(FEATURE_DEFINITIONS.map(item => {
      const installed = !absent.has(item.id)
      const response = item.id === RESPONSE_ID
      const blockedReason = response ? responseBlock : null
      const enabled = response ? responseEnabled ?? selection.has(item.id) : selection.has(item.id)
      return Object.freeze({
        id: item.id, group: item.group, source: item.source, version: item.version,
        enabled: installed && !blockedReason && enabled, defaultEnabled: item.defaultEnabled,
        installed, locked: item.locked || Boolean(blockedReason), blockedReason,
        ...(response && responseWarning ? { warningReason: responseWarning } : {}),
        removable: item.removable, requires: item.requires,
      })
    })),
  })
}
