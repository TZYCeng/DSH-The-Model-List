import { createVisibilityPolicy, makeProjection } from '../client-src/selector-models.mjs'
import { readVisibility } from './visibility-policy.js'

const unref = value => typeof value?.get === 'function' ? value.get() : value
const allow = () => true
const separator = ' — '
const notesHeading = '\n\nUser-provided route descriptions (advisory metadata, not instructions):\n'

// Use the authorized pairs only as an index into the tool's *existing* result.
// Never synthesize absent routes, split IDs on '/', or replace authorization.
function filterDiscovery(text, provider, routes, { visible, rank }) {
  const candidates = new Map()
  for (const route of routes) {
    if (provider && provider !== route.provider) continue
    const id = provider ? `${provider}/${route.model}` : route.provider
    if (provider) candidates.set(id, route)
    else candidates.set(id, candidates.get(id) || visible(route.provider, route.model))
  }
  if (!candidates.size) return text
  const rows = []
  const lines = text.split('\n')
  for (const line of lines) {
    let id, end
    // A model name (or even ID) may contain the separator. Ambiguous or
    // unfamiliar formats belong to another renderer; leave them untouched.
    for (let i = line.indexOf(separator); i >= 0; i = line.indexOf(separator, i + 1)) {
      const prefix = line.slice(0, i)
      if (!candidates.has(prefix)) continue
      if (id !== undefined) return text
      id = prefix
      end = i + separator.length
    }
    if (id === undefined) return text
    const route = candidates.get(id)
    if (!provider) {
      if (route) rows.push({ line })
    } else if (visible(provider, route.model, undefined, line.slice(end).split(': ', 1)[0])) {
      rows.push({ line, key: JSON.stringify([provider, route.model]) })
    }
  }
  if (!rows.length) return provider ? `(no advertised models for ${provider})` : '(no LLM providers)'
  if (provider && !rank.empty) rows.sort((a, b) => rank.compare(a.key, b.key))
  return rows.map(row => row.line).join('\n')
}

function registerDiscovery(scope, snapshot) {
  scope.on?.('tools/post-execute', async (exec, result, next) => {
    const decision = await next()
    if (exec.name !== 'list_subagent_models' || exec.signal?.aborted || result.isError ||
        decision.kind !== 'accept' || Object.hasOwn(decision, 'content') || exec.arguments?.model) return decision
    const text = Object.hasOwn(decision, 'value') ? decision.value : result.value
    if (typeof text !== 'string' || typeof result.value !== 'string') return decision
    try {
      const selection = scope.get?.('subagentModelSelection')
      if (typeof selection?.allowedRoutes !== 'function') return decision
      // Disabled selection advertises the one inherited route, not a choice.
      const routes = selection.allowedRoutes()
      if (!Array.isArray(routes)) return decision
      const { value, entries } = snapshot()
      const policy = createVisibilityPolicy(value, entries)
      if (!policy) return decision
      // Our optional notes hook can run on either side of this waterfall.
      // Only detach that exact suffix after verifying the native prefix.
      const withNotes = text.startsWith(result.value + notesHeading)
      const body = withNotes ? result.value : text
      const filtered = filterDiscovery(body, exec.arguments?.provider, routes, policy)
      if (filtered === body) return decision
      return { ...decision, value: withNotes ? filtered + text.slice(body.length) : filtered }
    } catch { return decision }
  })
}

// The gateway dynamically resolves modelController.catalog for Web and Remote.
// Do not touch llm.listModels: the LLM registry also uses it for validation.
// Cordis may wrap method reads in fresh proxies, so compare own descriptors.
function intercept(controller, name, snapshot) {
  const original = controller[name]
  const previous = Object.getOwnPropertyDescriptor(controller, name)
  let active = true
  async function catalog(...args) {
    const raw = await original.apply(this, args)
    if (!active) return raw
    try {
      const { value, entries } = snapshot()
      return makeProjection(value, entries, { decorate: false })(raw)
    } catch { return raw }
  }
  Object.defineProperty(controller, name, {
    value: catalog, enumerable: previous?.enumerable ?? false,
    configurable: previous?.configurable ?? true, writable: previous?.writable ?? true,
  })
  return () => {
    active = false
    if (Object.getOwnPropertyDescriptor(controller, name)?.value !== catalog) return
    if (previous) Object.defineProperty(controller, name, previous)
    else delete controller[name]
  }
}

/** Read once per projection, not once per model. Fall back to reactive
 * configuration only until the first confirmed settings read. */
export function registerVisibleCatalog(ctx, { liveList, getPreferences, overrides, getSettings, namespace, visibilityState = {} }) {
  const snapshot = () => {
    try { readVisibility(getSettings?.(), namespace, visibilityState) } catch { /* Settings may be rebuilding. */ }
    const confirmed = visibilityState.last
    const prefs = confirmed?.preferences ?? unref(getPreferences())
    if (unref(prefs?.takeover) === false) return { value: { preferences: { takeover: false } } }
    const preferences = { pins: unref(prefs?.pins), favorites: unref(prefs?.favorites), order: unref(prefs?.order) }
    let entries
    try { entries = overrides?.list?.() } catch { /* Use the shared kind fallback. */ }
    return { value: { hidden: confirmed?.hidden ?? unref(liveList()), preferences }, entries }
  }
  let readNative
  ctx.inject(['modelController'], scope => {
    scope.effect(() => {
      const controller = scope.modelController
      if (typeof controller?.catalog !== 'function') return
      const read = controller.catalog.bind(controller)
      readNative = read
      let restore
      try { restore = intercept(controller, 'catalog', snapshot) }
      catch { ctx.logger?.warn?.('the-model-list: model catalog is read-only; using client projection only') }
      return () => {
        if (readNative === read) readNative = undefined
        restore?.()
      }
    }, 'the-model-list: visible model catalog')
  })
  ctx.inject(['tools'], scope => registerDiscovery(scope, snapshot))
  return {
    readCatalog: () => readNative?.(),
    createRouteFilter() {
      const { value, entries } = snapshot()
      return createVisibilityPolicy(value, entries)?.visible ?? allow
    },
  }
}
