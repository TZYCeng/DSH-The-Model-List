/** Field-local evidence and write policy shared by automatic and reviewed batches. */
import { inferModelKind } from './capability-catalog.js'
import { lookupCorrection } from './capability-corrections.js'
import { PUBLIC_CATALOG_REVISION } from './learned-catalog.js'
import { exactModelIdentity } from './model-id.js'
import { bulkFieldRefusal, directEffortPolicy, PROVIDER_EFFORT_LEVELS, providerPatch } from './provider-write.js'
import { digest, fingerprint, routeKey, uniqueCheckerRoute, validId } from './bulk-world.js'
export { enumerateBulk, readBulkWorld, routeKey } from './bulk-world.js'

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const positive = value => Number.isSafeInteger(value) && value > 0
const levels = items => Array.isArray(items) ? [...new Set(items.map(item => typeof item === 'string' ? item : item?.id).filter(validId))] : []
const catalogs = new Set(['models.dev', 'models.dev/models.json', 'models.dev/api.json', 'OpenRouter'])
const refused = reason => ({ status: 'skipped', reason })
const manual = row => row?.origins?.includes('manual') || row?.manualFields?.length > 0
const at = (row, key) => row?.fieldVerifiedAt?.[key] ?? row?.verifiedAt
const nonChat = row => [row?.kind, row?.type].some(kind => kind && kind !== 'chat')

function citedChecker(row, key) {
  return row?.origins?.includes('checker') && !row.legacyRouteScope && !row.advisoryFields?.includes(key) &&
    (Array.isArray(row.checkerFields) ? row.checkerFields.includes(key) : row.origins.length === 1) && row.evidence?.some(item => {
      if (!item?.fields?.includes(key) || typeof item.url !== 'string') return false
      try { const url = new URL(item.url); return url.protocol === 'https:' && !url.username && !url.password } catch { return false }
    })
}

/** Exact independent catalog fields take priority over cited checker fields.
 * Never promote a flattened mixed-origin value, or treat an alias as exact. */
function evidence(fact, provider, model, unique, cached, overwrite) {
  const current = fact?.id === model && (fact.provider === undefined || fact.provider === provider) && !fact.legacyPublic ? fact : undefined
  const pure = current?.origins?.length === 1 && current.origins[0] === 'public'
  const doc = current?.publicFacts ?? (pure ? current : undefined)
  const exact = doc?.publicLookupId === model && !current.publicAlias && !doc.publicAlias && !doc.legacyPublic ? doc : undefined
  const alias = pure && current.publicAlias && current.provider === undefined ? current : undefined
  const correction = lookupCorrection(model)
  const match = (row, key, source, isAlias = false) => ({ value: row[key], verifiedAt: at(row, key), source,
    ...(isAlias ? { alias: true, matchedId: row.publicLookupId } : {}) })
  const field = key => {
    if (!overwrite && key === 'input' && correction?.input) return { value: correction.input, source: 'official' }
    if (exact?.[key] !== undefined) return match(exact, key, exact.fieldSources?.[key] ?? exact.reasoningCatalog)
    const cacheKey = key === 'input' ? 'modalities' : key === 'contextWindow' ? 'context' : undefined
    const known = cached?.fieldEvidence?.[cacheKey]
    if (!overwrite && cacheKey && known?.source === 'provider' && known.lookupId === model && !known.alias) {
      const value = key === 'input' ? cached.inputModalities : cached.contextWindow
      if (value !== undefined) return { value, source: 'provider' }
    }
    if (current?.[key] !== undefined && citedChecker(current, key) && !(key === 'reasoningEfforts' && current.reasoningCatalog)) {
      return current.provider !== undefined || unique() ? match(current, key, 'checker') : { reason: 'reference-mismatch' }
    }
    const candidate = alias ?? (key === 'input' ? current?.publicInput : key === 'reasoningEfforts' ? current?.publicReasoning : undefined)
    if (candidate?.[key] !== undefined) {
      if ((candidate.catalogRevision ?? current.publicCatalogRevision) !== PUBLIC_CATALOG_REVISION ||
          !exactModelIdentity(candidate.publicLookupId) || !positive(at(candidate, key)) || nonChat(candidate)) return { reason: 'reference-alias' }
      return match(candidate, key, candidate.reasoningCatalog, true)
    }
    if (fact && !current) return { reason: fact.legacyPublic ? 'reference-alias' : 'reference-mismatch' }
    return {}
  }
  const input = field('input'), context = field('contextWindow'), reasoning = field('reasoning')
  const efforts = field('reasoningEfforts')
  if (efforts.value && efforts.source !== 'checker' && !catalogs.has(efforts.source)) {
    delete efforts.value; efforts.reason = 'awaiting-evidence'
  }
  return { input, context, efforts, reasoning, correction }
}

function effortPlan(route, index, refs, cached, overwrite, fresh) {
  const { target, entry } = route
  const configured = entry.models[index], existing = configured.reasoningEfforts
  const { efforts, reasoning } = refs
  const desired = levels(efforts.value)
  const disable = overwrite && reasoning.value === false && fresh('effort', reasoning) && record(existing) && Object.keys(existing).length > 0
  const policy = directEffortPolicy(target, entry, index, { enabling: !disable, overwrite })
  let reason = policy.refusal === 'reference-disabled' ? 'reasoning-disabled' : policy.refusal
  if (disable && !reason) {
    const patch = providerPatch({ reasoningSupported: false }, { configured, defaultReasoning: entry.defaultReasoning })
    if (patch.reasoningEfforts === false) return { patch, info: { disableReasoning: true } }
    reason = 'route-default'
  }
  if (reasoning.value === false || !overwrite && (cached?.reasoningWireDisabled || cached?.reasoningSupported === false)) reason ??= 'reasoning-disabled'
  reason ??= efforts.reason
  const known = overwrite ? [] : desired.filter(id => PROVIDER_EFFORT_LEVELS.includes(id) && Object.hasOwn(existing ?? {}, id) &&
    (id === 'off' && existing[id] === null || typeof existing[id] === 'string' && existing[id].trim()))
  const missing = desired.filter(id => !known.includes(id))
  let additions = !reason && policy.protocol && fresh('effort', efforts) ? missing.filter(id => id !== 'off' &&
    PROVIDER_EFFORT_LEVELS.includes(id) && (overwrite || !Object.hasOwn(existing ?? {}, id))) : []
  // A full rewrite starts from an empty model ladder, never old vendor tokens.
  // The actual profile (including its route default and compat) was verified above.
  const patch = providerPatch({ efforts: additions }, { directEffort: true, referencePrefill: true,
    configured: overwrite ? { ...configured, reasoningEfforts: undefined } : configured,
    directProtocol: policy.protocol, defaultReasoning: entry.defaultReasoning })
  if (additions.length && !patch.reasoningEfforts) { additions = []; reason = 'route-default' }
  const unmet = missing.filter(id => !additions.includes(id))
  if (!additions.length) reason ??= known.length && !missing.length ? 'already-mapped'
    : !policy.protocol ? 'protocol-unmapped' : unmet.length ? 'unmapped-efforts' : 'awaiting-evidence'
  return { patch, info: {
    ...(desired.length ? { efforts: desired } : {}), ...(additions.length ? { additions } : {}),
    ...(reason ? { effortReason: reason } : {}), ...(unmet.length ? { unresolvedEfforts: unmet } : {}),
    ...(desired.length && efforts.source ? { source: efforts.source } : {}),
    ...(positive(efforts.verifiedAt) ? { verifiedAt: efforts.verifiedAt } : {}),
  } }
}

export function planBulkRow(world, { provider, model }, since) {
  const key = routeKey(provider, model)
  if (world.excluded.has(provider)) return refused('provider-excluded')
  const route = world.routes.get(provider)
  if (!route) return refused('provider-unverified')
  const { target, entry, adapter, registration } = route
  const index = route.indices.get(model)
  if (!Number.isSafeInteger(entry.revision)) return refused('revision-unavailable')
  if (!(index >= 0)) return refused('model-ambiguous')
  const configured = entry.models[index], cached = world.seen.get(key)
  const stored = world.learned.getExact(model)
  const overwrite = since?.overwrite === true
  const fact = overwrite ? since.fact : stored
  if (world.manual.has(key) || manual(stored) || manual(fact) || Object.values(cached?.fieldEvidence ?? {}).some(item => item?.source === 'manual') ||
      Object.values(cached?.sources ?? {}).includes('manual')) {
    return { ...refused('manual-protected'), inputReason: 'manual-protected', effortReason: 'manual-protected' }
  }
  if (cached === null || cached?.id !== undefined && cached.id !== model || cached?.provider !== undefined && cached.provider !== provider) return refused('model-ambiguous')
  if (overwrite && !fact) return refused('awaiting-evidence')
  if (inferModelKind(model, configured.name) !== 'chat' || [configured, fact, fact?.publicFacts, lookupCorrection(model)].some(nonChat) ||
      (!overwrite || ['provider', 'adapter', 'config'].includes(cached?.sources?.kind)) && nonChat(cached)) return refused('non-chat')
  let active, resolved
  try {
    const snapshot = adapter.current()
    active = adapter.profileOf(snapshot, provider); resolved = adapter.modelOf(snapshot, provider, model)
  } catch { return refused('provider-unverified') }
  if (active?.provider !== provider || resolved?.provider !== provider || resolved?.id !== model ||
      !['api', 'baseURL'].every(field => active[field] === entry.profile[field]) ||
      (entry.profile.api !== undefined && resolved.api !== entry.profile.api) ||
      (entry.profile.baseURL !== undefined && resolved.baseUrl !== entry.profile.baseURL)) return refused('provider-unverified')
  if (nonChat(resolved) || inferModelKind(model, resolved.name) !== 'chat') return refused('non-chat')

  let unique
  const refs = evidence(fact, provider, model, () => unique ??= uniqueCheckerRoute(world, provider, model), cached, overwrite)
  const fresh = (field, ref) => !since || positive(since[field]) && positive(ref.verifiedAt) && ref.verifiedAt >= since[field]
  const { input: vision, context, correction } = refs
  let inputReason = vision.reason, input, contextWindow, contextReason = context.reason
  if (!overwrite && [resolved.input, configured.input].some(value => Array.isArray(value) && value.includes('image'))) inputReason = 'already-image'
  else if (Array.isArray(vision.value) && (vision.value.includes('image') || overwrite && vision.value.includes('text'))) {
    inputReason = bulkFieldRefusal(target, entry, index, 'input', overwrite)
    if (!overwrite && resolved.input !== undefined && (!Array.isArray(resolved.input) || resolved.input.some(value => value !== 'text'))) inputReason ??= 'input-unmapped'
    if (overwrite && correction?.input && correction.input.includes('image') !== vision.value.includes('image')) inputReason ??= 'input-unsupported'
    if (!inputReason && fresh('input', vision)) input = vision.value.includes('image') ? ['text', 'image'] : ['text']
  } else inputReason ??= vision.value ? 'input-unsupported' : 'awaiting-evidence'
  if (positive(context.value) && fresh('context', context)) {
    contextReason = bulkFieldRefusal(target, entry, index, 'contextWindow', overwrite)
    if (!contextReason) contextWindow = context.value
  }
  const { patch: reasoning, info: efforts } = effortPlan(route, index, refs, cached, overwrite, fresh)
  const match = [refs.efforts, vision, context, refs.reasoning].find(ref => ref.alias)
  const fields = { ...(input ? { input } : {}), ...(contextWindow ? { contextWindow } : {}) }
  const patch = { ...fields, ...reasoning }
  const info = { ...fields, ...efforts, ...(match ? { alias: true, matchedId: match.matchedId } : {}),
    ...(inputReason ? { inputReason } : {}), ...(contextReason ? { contextReason } : {}) }
  if (!Object.keys(patch).length) return { ...info, ...refused([efforts.effortReason, inputReason, contextReason]
    .find(reason => reason && reason !== 'awaiting-evidence') ?? 'awaiting-evidence') }
  const guard = { adapter, registration, ns: target.ns, index, revision: entry.revision, catalogProvider: target.catalogProvider,
    before: fingerprint(route, index), evidence: digest(stored), patch,
    requiredEffort: efforts.additions?.includes(entry.defaultReasoning) ? entry.defaultReasoning : undefined }
  return { ...info, status: 'pending', reason: 'ready', ...(guard.requiredEffort ? { requiredEffort: guard.requiredEffort } : {}), guard }
}
