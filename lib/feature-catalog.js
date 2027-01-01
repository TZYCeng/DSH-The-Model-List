import { normalizeFeatureDefinition, resolveFeatureSelection } from './feature-registry.js'
import { packDigest } from './optional-packs.js'

export const FEATURE_API_VERSION = 1
export const RESPONSE_ID = 'response-compat'
export const FAMILY_PICKER_ID = 'family-picker'
const bundled = { source: 'bundled', version: '3.4.1' }
const external = id => ({ id, source: 'pack', version: '3.5.0', defaultEnabled: false, requires: ['model-catalog'] })
const rawDefinitions = [
  { ...bundled, id: 'model-catalog', group: 'models', removable: false },
  { ...external(FAMILY_PICKER_ID), group: 'models' },
  { ...bundled, id: 'capability-verifier', group: 'models' },
  { ...bundled, id: 'bulk-efforts', group: 'models', requires: ['capability-verifier'] },
  { ...external('subagent-descriptions'), group: 'agent-tools' },
  { ...external('command-mode'), group: 'agent-tools' },
  { ...external('advisor-mode'), group: 'agent-tools' },
  { id: 'official-auxiliary-model', group: 'models', source: 'official', version: '0.4.0-alpha.1', requires: ['model-catalog'] },
  { ...bundled, id: RESPONSE_ID, group: 'models', removable: false, locked: false },
  { ...external('native-media'), group: 'models' },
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
  removed = [], installedPacks = [], responseBlock = null, responseWarning = null, responseEnabled,
} = {}) {
  const selection = new Set(normalizeFeatureSelection(selected))
  const absent = new Set(normalizeRemovedFeatures(removed))
  return Object.freeze({
    apiVersion: FEATURE_API_VERSION,
    features: Object.freeze(FEATURE_DEFINITIONS.map(item => {
      const pack = item.source === 'pack'
      const installed = !absent.has(item.id) && (!pack || installedPacks.includes(item.id))
      const response = item.id === RESPONSE_ID
      const blockedReason = response ? responseBlock : null
      const enabled = response ? responseEnabled ?? selection.has(item.id) : selection.has(item.id)
      return Object.freeze({
        id: item.id, group: item.group, source: item.source, version: item.version,
        ...(pack ? { digest: packDigest(item.id) } : {}),
        enabled: installed && !blockedReason && enabled, defaultEnabled: item.defaultEnabled,
        installed, locked: item.locked || Boolean(blockedReason), blockedReason,
        ...(response && responseWarning ? { warningReason: responseWarning } : {}),
        removable: item.removable, requires: item.requires,
      })
    })),
  })
}
