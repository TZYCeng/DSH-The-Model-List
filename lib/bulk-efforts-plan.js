/** Read-only bulk planning. No adapter discovery, fetch, credentials or write APIs. */
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { inferModelKind } from './capability-catalog.js'
import { lookupCorrection } from './capability-corrections.js'
import { PUBLIC_CATALOG_REVISION } from './learned-catalog.js'
import { exactModelIdentity } from './model-id.js'
import { readOurFreeModelRoutes } from './provider-identity.js'
import { directEffortPolicy, directImageInputRefusal, findRegisteredTarget, findSettingsEntry, isPiAiRouteAdapter, isPiAiSettingsOwner,
  ownAt, PROVIDER_EFFORT_LEVELS, providerPatch, rawSettingsEntries } from './provider-write.js'

export const routeKey = (provider, model) => JSON.stringify([provider, model])
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const idString = value => typeof value === 'string' && value.length > 0 && value.trim() === value
const idsOf = levels => Array.isArray(levels) ? [...new Set(levels.map(level => typeof level === 'string' ? level : level?.id).filter(idString))] : []
const catalogNames = new Set(['models.dev', 'models.dev/models.json', 'models.dev/api.json', 'OpenRouter'])
const hash = value => createHash('sha256').update(JSON.stringify(value, (_, v) => record(v)
  ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]])) : v)).digest('hex')

function citedField(fact, field) {
  return fact.evidence?.some(item => {
    if (!item?.fields?.includes(field) || typeof item.url !== 'string') return false
    try { const url = new URL(item.url); return url.protocol === 'https:' && !url.username && !url.password } catch { return false }
  })
}

const validTime = value => Number.isSafeInteger(value) && value > 0
const isCheckerField = (fact, key) => fact.origins?.includes('checker') && (Array.isArray(fact.checkerFields)
  ? fact.checkerFields.includes(key) : fact.origins.length === 1) && !fact.advisoryFields?.includes(key)

/** A matched public alias supplies level IDs. The actual protocol and wire
 * mappings are resolved against the exact settings destination separately. */
function aliasReference(fact, doc) {
  const matchedId = exactModelIdentity(doc?.publicLookupId)
  const info = matchedId === undefined ? {} : { matchedId, alias: true }
  const source = doc?.reasoningCatalog
  const verifiedAt = doc === fact ? doc.fieldVerifiedAt?.reasoningEfforts : doc?.verifiedAt
  const ids = idsOf(doc?.reasoningEfforts)
  if (doc?.type && doc.type !== 'chat') return { ...info, reason: 'non-chat' }
  if (doc?.reasoning === false) return { ...info, reason: 'reasoning-disabled' }
  if (fact.publicCatalogRevision !== PUBLIC_CATALOG_REVISION || !matchedId || !catalogNames.has(source) || !validTime(verifiedAt) || !ids.length) {
    return { ...info, reason: 'reference-alias' }
  }
  return { ...info, ids, source, verifiedAt }
}

function reference(fact, provider, model, uniqueRoute) {
  if (!fact) return { reason: 'awaiting-evidence' }
  if (fact.id !== model || fact.provider !== undefined && fact.provider !== provider) return { reason: 'reference-mismatch' }
  if (fact.origins?.includes('manual') && (!Array.isArray(fact.manualFields) ||
    fact.manualFields.some(key => ['reasoning', 'reasoningEfforts', 'defaultEffort'].includes(key)))) return { reason: 'manual-protected' }
  const purePublic = fact.origins?.length === 1 && fact.origins[0] === 'public'
  if (fact.legacyPublic) return { reason: 'reference-alias' }
  if (fact.publicAlias) return purePublic && fact.provider === undefined ? aliasReference(fact, fact) : { reason: 'reference-alias' }
  // Origins are record-wide; exact fields and alias sidecars stay separate.
  const doc = fact.publicFacts ?? (purePublic ? fact : null)
  const exactPublic = doc?.publicLookupId === model && !doc.publicAlias && !doc.legacyPublic
  const checkerField = key => isCheckerField(fact, key)
  const kind = (exactPublic && doc.type) || (checkerField('type') || fact.manualFields?.includes('type') ? fact.type : undefined)
  if (kind && kind !== 'chat') return { reason: 'non-chat' }
  if (exactPublic && doc.reasoning === false) return { reason: 'reasoning-disabled' }
  if (exactPublic && idsOf(doc.reasoningEfforts).length) {
    const name = doc.fieldSources?.reasoningEfforts ?? doc.reasoningCatalog
    if (catalogNames.has(name)) return { ids: idsOf(doc.reasoningEfforts), source: name, verifiedAt: doc.fieldVerifiedAt?.reasoningEfforts ?? doc.verifiedAt }
  }
  if (fact.legacyRouteScope) return { reason: 'reference-mismatch' }
  if (checkerField('reasoning') && fact.reasoning === false) return { reason: 'reasoning-disabled' }
  if (checkerField('reasoningEfforts') && !fact.reasoningCatalog && citedField(fact, 'reasoningEfforts') && idsOf(fact.reasoningEfforts).length) {
    // A bare checker identity needs affirmative evidence of the single
    // applicable deployment. An independent exact catalog ladder bypasses it.
    if (fact.provider === undefined && !uniqueRoute()) {
      return { reason: 'reference-mismatch' }
    }
    return { ids: idsOf(fact.reasoningEfforts), source: 'checker', verifiedAt: fact.fieldVerifiedAt?.reasoningEfforts ?? fact.verifiedAt }
  }
  if (fact.publicReasoning) return aliasReference(fact, fact.publicReasoning)
  if (doc?.publicLookupId && !exactPublic) return { reason: 'reference-alias' }
  return { reason: 'awaiting-evidence' }
}

function inputReference(fact, cached, local, provider, model, uniqueRoute) {
  if (local?.input) return local.input.includes('image') ? { input: local.input } : { reason: 'manual-protected' }
  const current = fact?.id === model && (fact.provider === undefined || fact.provider === provider) && !fact.legacyPublic ? fact : undefined
  if (current?.origins?.includes('manual') && current.input &&
      (current.manualFields?.includes('input') || current.origins.length === 1 && !current.manualFields)) {
    return current.input.includes('image') ? { input: current.input, verifiedAt: current.fieldVerifiedAt?.input } : { reason: 'manual-protected' }
  }
  if (cached?.fieldEvidence?.modalities?.source === 'manual' && cached.inputModalities?.includes('image')) return { input: cached.inputModalities }
  const correction = lookupCorrection(model)
  if (correction?.input) return { input: correction.input, reason: 'input-unsupported' }
  const publicOnly = current?.origins?.length === 1 && current.origins[0] === 'public'
  const doc = current?.publicFacts ?? (publicOnly ? current : undefined)
  if (doc?.publicLookupId === model && !doc.publicAlias && !doc.legacyPublic && doc.input) {
    return { input: doc.input, verifiedAt: doc.fieldVerifiedAt?.input ?? doc.verifiedAt }
  }
  const evidence = cached?.fieldEvidence?.modalities
  if (evidence?.source === 'provider' && evidence.lookupId === model && !evidence.alias && cached.inputModalities) return { input: cached.inputModalities }
  if (current && !current.legacyRouteScope && isCheckerField(current, 'input') && citedField(current, 'input')) {
    return current.provider !== undefined || uniqueRoute()
      ? { input: current.input, verifiedAt: current.fieldVerifiedAt?.input ?? current.verifiedAt }
      : { reason: 'reference-mismatch' }
  }
  const alias = current?.publicInput ?? (publicOnly && current.publicAlias ? current : undefined)
  if (alias && (alias.catalogRevision ?? current.publicCatalogRevision) === PUBLIC_CATALOG_REVISION &&
      exactModelIdentity(alias.publicLookupId) && (!alias.type || alias.type === 'chat') && alias.input) {
    return { input: alias.input, verifiedAt: alias.fieldVerifiedAt?.input ?? alias.verifiedAt,
      alias: true, matchedId: alias.publicLookupId }
  }
  return { reason: 'awaiting-evidence' }
}

// The guard never leaves the Host. Keep hashes instead of raw config values.
function fingerprint(target, entry, index, patch) {
  const route = layer => {
    const profile = ownAt(layer, target.path)
    if (!record(profile)) return null
    const { models, ...rest } = profile
    const model = models?.[index]
    if (!patch || !model) return [rest, model]
    return [rest, { ...model,
      ...(patch.input ? { input: patch.input } : {}),
      ...(patch.reasoningEfforts ? { reasoningEfforts: patch.reasoningEfforts } : {}),
      ...(patch.supportsReasoningEffort === true ? { compat: { ...model.compat, thinkingFormat: 'openai', supportsReasoningEffort: true } } : {}) }]
  }
  return hash([target.provider, target.ns, index, route(entry.raw.current), route(entry.descriptor.value)])
}

export function readBulkWorld({ settings, llm, configEditor, overrides, learned, readCatalog }, strict = false) {
  if (typeof settings?.mutate !== 'function' || typeof settings?.describe !== 'function' || typeof configEditor?.configuration !== 'function' ||
    typeof llm?.listConfigurableProviders !== 'function' || typeof learned?.getExact !== 'function' || typeof overrides?.read !== 'function') throw Error('unavailable')
  if (strict) learned.assertReadable?.()
  if (learned.meta?.().readError) throw Error('evidence-unavailable')
  const raw = rawSettingsEntries(configEditor)
  const descriptors = settings.describe({ redactSecrets: true })
  const directory = llm.listConfigurableProviders()
  if (!Array.isArray(directory) || !Array.isArray(descriptors)) throw Error('unavailable')
  const local = overrides.read()
  if (!Array.isArray(local?.overrides)) throw Error('overrides-unavailable')
  const excluded = readOurFreeModelRoutes(llm, configEditor, directory)
  const manual = new Map(local.overrides.map(row => [routeKey(row.provider, row.model), row]))
  const seen = new Map()
  // Optional *synchronous local/cache* veto. Do not inject service.read() here:
  // unlike a cache peek it may initiate a paid/network model discovery sweep.
  const catalog = readCatalog?.()
  if (catalog?.then) throw Error('local-catalog-required')
  for (const group of catalog?.groups ?? []) for (const row of group.models ?? []) {
    const key = routeKey(group.id, row.id)
    seen.set(key, seen.has(key) ? null : row)
  }
  const deployments = new Map()
  for (const descriptor of descriptors) for (const [provider, profile] of Object.entries(descriptor.value?.providers ?? {})) {
    for (const model of Array.isArray(profile?.models) ? profile.models : []) {
      if (excluded.has(provider) || !idString(model?.id)) continue
      if (!deployments.has(model.id)) deployments.set(model.id, new Set())
      deployments.get(model.id).add(provider)
    }
  }
  return { raw, descriptors, directory, manual, seen, learned, llm, deployments, excluded }
}

/** Settings prove positive claims, but an omitted or native route may also
 * serve this ID. Consult only authoritative local model collections or the
 * live explicit models list of another verified relay. */
function uniqueCheckerRoute(world, provider, model) {
  const { deployments, llm, directory, raw, descriptors, seen, excluded } = world
  const configured = deployments.get(model)
  if (!(configured?.size === 1 && configured.has(provider))) return false
  if (!(llm.adapters instanceof Map)) return false
  for (const [key] of seen) {
    const [route, id] = JSON.parse(key)
    if (id === model && route !== provider && !excluded.has(route)) return false
  }
  try {
    for (const [route, registration] of llm.adapters) {
      if (route === provider || excluded.has(route)) continue
      const adapter = registration?.adapter
      if (!isPiAiRouteAdapter(adapter)) return false
      const snapshot = adapter.current()
      if (typeof snapshot?.models?.getModel === 'function') {
        if (snapshot.models.getModel(route, model) !== undefined) return false
        continue
      }
      const target = findRegisteredTarget(directory, route, raw)
      const entry = target && findSettingsEntry(descriptors, route, target.ns, raw)
      const active = adapter.profileOf(snapshot, route)
      if (!target || target.catalogProvider || directory.some(row => row.provider === route && row.error) ||
          active?.provider !== route || active.api !== entry?.profile.api || active.baseURL !== entry?.profile.baseURL ||
          !Array.isArray(entry?.models) || !Array.isArray(active.models) ||
          !isDeepStrictEqual(active.models.map(row => row?.id), entry.models.map(row => row?.id))) return false
    }
    return true
  } catch { return false }
}

/** Only explicit models[] entries are targets. Keep refused rows in the receipt. */
export function enumerateBulk(world) {
  const ids = new Map()
  for (const row of world.descriptors) {
    if (!isPiAiSettingsOwner(row.ns, world.raw.get(row.ns))) continue
    for (const [provider, profile] of Object.entries(row.value?.providers ?? {})) {
      if (!idString(provider) || world.excluded.has(provider)) continue
      for (const model of Array.isArray(profile?.models) ? profile.models : []) {
        if (idString(model?.id)) ids.set(routeKey(provider, model.id), { provider, model: model.id })
      }
    }
  }
  return [...ids.values()]
}

const refused = reason => ({ status: 'skipped', reason })
export function planBulkRow(world, { provider, model }, since) {
  const { directory, raw, descriptors, llm } = world
  if (world.excluded.has(provider)) return refused('provider-excluded')
  const key = routeKey(provider, model)
  const target = findRegisteredTarget(directory, provider, raw)
  if (!target || directory.some(row => row.provider === provider && row.error)) return refused('provider-unverified')
  const registration = llm.adapters instanceof Map ? llm.adapters.get(provider) : undefined
  const adapter = registration?.adapter
  if (!isPiAiRouteAdapter(adapter)) return refused('provider-unverified')
  const entry = findSettingsEntry(descriptors, provider, target.ns, raw)
  if (!entry?.models?.length || entry.raw?.name !== '@deepseek-ai/dsh-llm-pi-ai') return refused('provider-unverified')
  if (!Number.isSafeInteger(entry.revision)) return refused('revision-unavailable')
  const index = entry.models.findIndex(row => row?.id === model)
  if (index < 0 || entry.models.findLastIndex(row => row?.id === model) !== index) return refused('model-ambiguous')
  const configured = entry.models[index]
  const local = world.manual.get(key)
  const cached = world.seen.get(key)
  if (cached === null || cached?.id !== undefined && cached.id !== model || cached?.provider !== undefined && cached.provider !== provider) return refused('model-ambiguous')
  if (inferModelKind(model, configured.name) !== 'chat' || (cached?.kind && cached.kind !== 'chat') || (local?.kind && local.kind !== 'chat')) return refused('non-chat')
  let active, resolved
  try {
    const snapshot = adapter.current()
    active = adapter.profileOf(snapshot, provider); resolved = adapter.modelOf(snapshot, provider, model)
  } catch { return refused('provider-unverified') }
  if (active?.provider !== provider || resolved?.provider !== provider || resolved?.id !== model ||
      !['api', 'baseURL'].every(field => active[field] === entry.profile[field]) ||
      (entry.profile.api !== undefined && resolved.api !== entry.profile.api) ||
      (entry.profile.baseURL !== undefined && resolved.baseUrl !== entry.profile.baseURL)) return refused('provider-unverified')
  if (inferModelKind(model, resolved.name) !== 'chat') return refused('non-chat')

  const guard = { adapter, registration, ns: target.ns, index, revision: entry.revision, catalogProvider: target.catalogProvider,
    before: fingerprint(target, entry, index), localRevision: hash(local ?? null) }
  const fact = world.learned.getExact(model)
  let unique
  const uniqueRoute = () => unique ??= uniqueCheckerRoute(world, provider, model)
  const fresh = (field, time) => !since || (since[field] !== undefined && time >= since[field])
  const vision = inputReference(fact, cached, local, provider, model, uniqueRoute)
  let inputReason = vision.reason, input
  if ([resolved.input, configured.input].some(value => Array.isArray(value) && value.includes('image'))) inputReason = 'already-image'
  else if (Array.isArray(vision.input) && vision.input.includes('image')) {
    // Public references can list additional modalities. Write the text/image
    // subset supported by pi-ai without replacing other configured inputs.
    inputReason = resolved.input !== undefined && (!Array.isArray(resolved.input) || resolved.input.some(value => value !== 'text'))
      ? 'input-unmapped' : directImageInputRefusal(target, entry, index)
    if (!inputReason && fresh('input', vision.verifiedAt)) input = ['text', 'image']
  } else inputReason ??= vision.input ? 'input-unsupported' : 'awaiting-evidence'

  const { refusal, protocol } = directEffortPolicy(target, entry, index)
  const ref = reference(fact, provider, model, uniqueRoute)
  let effortReason = refusal === 'reference-disabled' ? 'reasoning-disabled' : refusal
  if (local?.reasoningSupported === false || local?.efforts || local?.defaultEffort) effortReason = 'manual-protected'
  else if (cached?.reasoningWireDisabled || cached?.reasoningSupported === false) effortReason = 'reasoning-disabled'
  effortReason ??= ref.reason !== 'awaiting-evidence' ? ref.reason : undefined
  const existing = configured.reasoningEfforts
  const desired = ref.ids ?? []
  const known = desired.filter(id => PROVIDER_EFFORT_LEVELS.includes(id) && Object.hasOwn(existing ?? {}, id) &&
    (id === 'off' && existing[id] === null || typeof existing[id] === 'string' && existing[id].trim()))
  const missing = desired.filter(id => !known.includes(id))
  let additions = !effortReason && protocol && fresh('effort', ref.verifiedAt)
    ? missing.filter(id => id !== 'off' && PROVIDER_EFFORT_LEVELS.includes(id) && !Object.hasOwn(existing ?? {}, id)) : []
  const patch = providerPatch({ provider, model, input, efforts: additions }, { configured, directEffort: true,
    directProtocol: protocol, referencePrefill: true, defaultReasoning: entry.defaultReasoning })
  if (additions.length && (!record(patch.reasoningEfforts) || !additions.every(id => patch.reasoningEfforts[id] === id) ||
      !Object.keys(existing ?? {}).every(id => isDeepStrictEqual(existing[id], patch.reasoningEfforts[id])))) {
    additions = []; effortReason = 'route-default'
  }
  const unmet = missing.filter(id => !additions.includes(id))
  if (!additions.length) effortReason ??= !missing.length && known.length ? 'already-mapped'
    : !protocol ? 'protocol-unmapped' : unmet.length ? 'unmapped-efforts' : 'awaiting-evidence'
  const match = ref.alias && ref.matchedId ? ref : vision.alias ? vision : {}
  const info = { ...(match.alias ? { alias: true, matchedId: match.matchedId } : {}),
    ...(desired.length ? { efforts: desired } : {}), ...(ref.source ? { source: ref.source } : {}),
    ...(validTime(ref.verifiedAt) ? { verifiedAt: ref.verifiedAt } : {}),
    ...(input ? { input } : {}), ...(inputReason ? { inputReason } : {}),
    ...(effortReason ? { effortReason } : {}), ...(additions.length ? { additions } : {}),
    ...(unmet.length ? { unresolvedEfforts: unmet } : {}) }
  if (!input && !additions.length) return { ...info, ...refused(inputReason !== 'awaiting-evidence' && effortReason === 'awaiting-evidence'
    ? inputReason : effortReason), guard }
  return { ...info, status: 'pending', reason: 'ready', guard: { ...guard, patch, after: fingerprint(target, entry, index, patch) } }
}