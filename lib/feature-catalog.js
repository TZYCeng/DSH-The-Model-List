import { normalizeFeatureDefinition, resolveFeatureSelection } from './feature-registry.js'

export const FEATURE_API_VERSION = 1
export const DEFAULT_FEATURE_IDS = Object.freeze([
  'model-catalog', 'capability-verifier', 'bulk-efforts', 'backup',
  'subagent-descriptions', 'command-mode', 'official-auxiliary-model', 'response-compat',
])

const rawDefinitions = [
  { id: 'model-catalog', group: 'core', source: 'bundled', version: '3.3.0', removable: false },
  { id: 'capability-verifier', group: 'verification', source: 'bundled', version: '3.3.0' },
  { id: 'bulk-efforts', group: 'verification', source: 'bundled', version: '3.3.0', requires: ['capability-verifier'] },
  { id: 'backup', group: 'operations', source: 'bundled', version: '3.3.0' },
  { id: 'subagent-descriptions', group: 'agent-tools', source: 'bundled', version: '3.3.0' },
  { id: 'command-mode', group: 'agent-tools', source: 'bundled', version: '3.3.0' },
  { id: 'official-auxiliary-model', group: 'models', source: 'official', version: '0.4.0-alpha.1', requires: ['model-catalog'] },
  { id: 'response-compat', group: 'models', source: 'bundled', version: '3.3.0', external: true },
]
export const FEATURE_DEFINITIONS = Object.freeze(rawDefinitions.map(normalizeFeatureDefinition))

export function normalizeFeatureSelection(value) {
  if (!Array.isArray(value) || value.length === 0) return [...DEFAULT_FEATURE_IDS]
  return resolveFeatureSelection(FEATURE_DEFINITIONS, value)
}

/** A single change may add prerequisites or remove their dependants. */
export function changeFeatureSelection(selected, id, enabled) {
  const item = FEATURE_DEFINITIONS.find(feature => feature.id === id)
  if (!item || typeof enabled !== 'boolean') throw new TypeError('invalid feature change')
  if (item.external || (!enabled && !item.removable)) throw new Error('fixed feature')
  const next = new Set(normalizeFeatureSelection(selected))
  if (enabled) return normalizeFeatureSelection([...next, id])
  const remove = key => {
    if (!next.delete(key)) return
    for (const other of FEATURE_DEFINITIONS) {
      if (other.requires.includes(key)) remove(other.id)
    }
  }
  remove(id)
  return [...next]
}

export function createFeatureManifest(selected = DEFAULT_FEATURE_IDS) {
  const selection = new Set(normalizeFeatureSelection(selected))
  return Object.freeze({
    apiVersion: FEATURE_API_VERSION,
    features: Object.freeze(FEATURE_DEFINITIONS.map(item => Object.freeze({
      id: item.id, group: item.group, source: item.source, version: item.version,
      enabled: item.external === true || selection.has(item.id), defaultEnabled: item.defaultEnabled,
      removable: item.removable && !item.external,
      requires: Object.freeze([...item.requires]),
    }))),
  })
}
