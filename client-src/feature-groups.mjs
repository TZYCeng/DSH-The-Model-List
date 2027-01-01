export const FEATURE_GROUPS = Object.freeze(['models', 'agent-tools'])
export const FAMILY_PICKER_ID = 'family-picker'

export function normalizeFeatureManifest(value) {
  const rows = Array.isArray(value?.features) ? value.features : Array.isArray(value) ? value : []
  const features = []
  const seen = new Set()
  for (const row of rows) {
    if (typeof row?.id !== 'string') continue
    const id = row.id.trim()
    // An older Host can still advertise the retired module until it reloads.
    if (!id || id === 'backup' || seen.has(id)) continue
    seen.add(id)
    const pack = row.source === 'pack' || id === FAMILY_PICKER_ID || id === 'advisor-mode' || id === 'native-media'
    const installed = pack ? row.installed === true : row.installed !== false
    features.push({
      id,
      group: FEATURE_GROUPS.includes(row.group) ? row.group : 'models',
      source: typeof row.source === 'string' ? row.source : 'bundled',
      version: typeof row.version === 'string' ? row.version : null,
      enabled: installed && (pack ? row.enabled === true : row.enabled !== false),
      defaultEnabled: !pack && row.defaultEnabled !== false,
      ...(pack && typeof row.digest === 'string' ? { digest: row.digest } : {}),
      installed,
      locked: row.locked === true,
      blockedReason: typeof row.blockedReason === 'string' ? row.blockedReason : null,
      warningReason: typeof row.warningReason === 'string' ? row.warningReason : null,
      pending: typeof row.pending === 'boolean' ? row.pending : undefined,
      removable: id !== 'model-catalog' && id !== 'response-compat' && row.removable !== false,
      requires: Array.isArray(row.requires) ? row.requires.filter(item => typeof item === 'string') : [],
    })
  }
  return features
}

export function groupFeatures(value) {
  const groups = new Map(FEATURE_GROUPS.map(id => [id, []]))
  for (const feature of normalizeFeatureManifest(value)) groups.get(feature.group).push(feature)
  return groups
}

export function featureEnabled(value, id) {
  return normalizeFeatureManifest(value).some(feature => feature.id === id && feature.enabled)
}
