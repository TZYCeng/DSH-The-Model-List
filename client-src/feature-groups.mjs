export const FEATURE_GROUPS = Object.freeze(['core', 'models', 'verification', 'agent-tools', 'operations'])

export function normalizeFeatureManifest(value) {
  const rows = Array.isArray(value?.features) ? value.features : Array.isArray(value) ? value : []
  const features = []
  const seen = new Set()
  for (const row of rows) {
    if (typeof row?.id !== 'string') continue
    const id = row.id.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    features.push({
      id,
      group: typeof row.group === 'string' ? row.group : 'core',
      source: typeof row.source === 'string' ? row.source : 'bundled',
      version: typeof row.version === 'string' ? row.version : null,
      enabled: row.enabled !== false,
      defaultEnabled: row.defaultEnabled !== false,
      removable: row.removable !== false,
      requires: Array.isArray(row.requires) ? row.requires.filter(item => typeof item === 'string') : [],
    })
  }
  return features
}

export function groupFeatures(value) {
  const groups = new Map(FEATURE_GROUPS.map(id => [id, []]))
  for (const feature of normalizeFeatureManifest(value)) (groups.get(feature.group) ?? groups.get('core')).push(feature)
  return groups
}

export function featureEnabled(value, id) {
  return normalizeFeatureManifest(value).some(feature => feature.id === id && feature.enabled)
}
