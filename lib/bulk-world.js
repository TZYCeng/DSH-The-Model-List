/** Local-only snapshots. No listing, inference, network or credential access. */
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { readOurFreeModelRoutes } from './provider-identity.js'
import { findRegisteredTarget, findSettingsEntry, isPiAiRouteAdapter, isPiAiSettingsOwner,
  ownAt, rawSettingsEntries } from './provider-write.js'

export const routeKey = (provider, model) => JSON.stringify([provider, model])
export const validId = value => typeof value === 'string' && value.length > 0 && value.trim() === value
export const digest = value => createHash('sha256').update(JSON.stringify(value ?? null, (_, v) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v)).digest('hex')

// Store only hashes of the non-model profile and affected model. Neither raw
// values nor live adapter references may escape into a receipt.
function profileHash(layer, path) {
  const { models, ...rest } = ownAt(layer, path) ?? {}
  return digest(rest)
}
export function fingerprint(route, index, patch) {
  const { entry, target, profile } = route
  const model = layer => {
    const row = ownAt(layer, target.path)?.models?.[index]
    if (!patch || !row) return row
    const { supportsReasoningEffort, ...fields } = patch
    return { ...row, ...fields, ...(supportsReasoningEffort ? {
      compat: { ...row.compat, thinkingFormat: 'openai', supportsReasoningEffort: true },
    } : {}) }
  }
  return digest([profile, index, model(entry.raw.current), model(entry.descriptor.value)])
}

/** Index directory ownership, duplicate IDs and configured deployments once
 * per settings snapshot instead of scanning all models for each destination. */
export function readBulkSettings({ settings, llm, configEditor }, { readback = false } = {}) {
  if (typeof settings?.mutate !== 'function' || typeof settings?.describe !== 'function' ||
      typeof configEditor?.configuration !== 'function' || typeof llm?.listConfigurableProviders !== 'function') throw Error('unavailable')
  const raw = rawSettingsEntries(configEditor)
  const descriptors = settings.describe({ redactSecrets: true })
  const directory = llm.listConfigurableProviders()
  if (!Array.isArray(directory) || !Array.isArray(descriptors)) throw Error('unavailable')
  const excluded = readOurFreeModelRoutes(llm, configEditor, directory)
  const routes = new Map(), deployments = new Map(), identities = new Map()
  if (!readback) for (const descriptor of descriptors) {
    const owner = isPiAiSettingsOwner(descriptor.ns, raw.get(descriptor.ns))
    for (const [provider, profile] of Object.entries(descriptor.value?.providers ?? {})) {
      if (!validId(provider) || excluded.has(provider) || !Array.isArray(profile?.models)) continue
      for (const row of profile.models) {
        const model = row?.id
        if (!validId(model)) continue
        if (!deployments.has(model)) deployments.set(model, new Set())
        deployments.get(model).add(provider)
        if (owner) identities.set(routeKey(provider, model), { provider, model })
      }
    }
  }
  const byProvider = Map.groupBy(directory, row => row?.provider)
  const byNamespace = Map.groupBy(descriptors, row => row?.ns)
  for (const [provider, candidates] of byProvider) {
    if (excluded.has(provider) || candidates[0]?.error) continue
    const target = findRegisteredTarget(candidates, provider, raw)
    const registration = llm.adapters instanceof Map ? llm.adapters.get(provider) : undefined
    if (!target || !isPiAiRouteAdapter(registration?.adapter)) continue
    const entry = findSettingsEntry(byNamespace.get(target.ns), provider, target.ns, raw)
    if (!entry?.models || entry.raw?.name !== '@deepseek-ai/dsh-llm-pi-ai') continue
    const indices = new Map()
    entry.models.forEach((row, index) => indices.set(row?.id, indices.has(row?.id) ? -1 : index))
    const profile = [profileHash(entry.raw.current, target.path), profileHash(entry.descriptor.value, target.path)]
    routes.set(provider, { target, entry, registration, adapter: registration.adapter, indices, profile })
  }
  return { routes, deployments, identities, llm, excluded }
}

export function readBulkWorld(options, strict = false) {
  const { overrides, learned, readCatalog } = options
  if (typeof learned?.getExact !== 'function' || typeof overrides?.read !== 'function') throw Error('unavailable')
  if (strict) learned.assertReadable?.()
  if (learned.meta?.().readError) throw Error('evidence-unavailable')
  const world = readBulkSettings(options)
  const local = overrides.read()
  if (!Array.isArray(local?.overrides)) throw Error('overrides-unavailable')
  const manual = new Map(local.overrides.map(row => [routeKey(row.provider, row.model), row]))
  const seen = new Map()
  // Only synchronous cache peeks: reading the service itself could discover models.
  const catalog = readCatalog?.()
  if (catalog?.then) throw Error('local-catalog-required')
  for (const group of catalog?.groups ?? []) for (const row of group.models ?? []) {
    if (world.excluded.has(group.id)) continue
    const key = routeKey(group.id, row.id)
    seen.set(key, seen.has(key) ? null : row)
    world.deployments.get(row.id)?.add(group.id)
  }
  return { ...world, manual, seen, learned, checkedRoutes: new Map() }
}

export const enumerateBulk = world => [...world.identities.values()]

/** A bare checker claim must not fan out. Other verified relays can prove
 * their explicit models list once; native collections require exact lookups. */
export function uniqueCheckerRoute(world, provider, model) {
  const { deployments, llm, routes, excluded, checkedRoutes } = world
  const configured = deployments.get(model)
  if (configured?.size !== 1 || !configured.has(provider) || !(llm.adapters instanceof Map)) return false
  try {
    for (const [name, registration] of llm.adapters) {
      if (name === provider || excluded.has(name)) continue
      const adapter = registration?.adapter
      if (!isPiAiRouteAdapter(adapter)) return false
      const snapshot = adapter.current()
      if (typeof snapshot?.models?.getModel === 'function') {
        if (snapshot.models.getModel(name, model) !== undefined) return false
        continue
      }
      if (!checkedRoutes.has(name)) {
        const route = routes.get(name), active = adapter.profileOf(snapshot, name)
        checkedRoutes.set(name, !!route && !route.target.catalogProvider && active?.provider === name &&
          active.api === route.entry.profile.api && active.baseURL === route.entry.profile.baseURL &&
          Array.isArray(active.models) && isDeepStrictEqual(active.models.map(row => row?.id), route.entry.models.map(row => row?.id)))
      }
      if (!checkedRoutes.get(name)) return false
    }
    return true
  } catch { return false }
}
