import { normalizeFeatureManifest } from './feature-groups.mjs'
import { bounded, failureText, mirror, record, request } from './catalog-resource.mjs'

export function createCatalog(ctx, options) {
  const initial = { status: 'idle', stale: false, groups: [], failures: [], providers: [], syncProviders: [], learned: null, features: [], error: null, detailsError: null, source: null, generatedAt: 0 }
  const timeoutMs = options?.timeoutMs ?? 90_000
  const primaryBudgetMs = Math.max(1, Math.floor(timeoutMs * 0.8))
  // A fast Host needs just one request. Only slow cold reads start the native projection.
  const store = mirror({ name: 'catalog', initial, timeoutMs,
    read: async (signal, priority, stage) => {
      let native, early, finished = false
      const namespace = name => ctx.get ? ctx.get('remote:' + name) : ctx.remote?.[name]
      const models = namespace('models')
      const session = typeof models?.catalog === 'function' ? undefined : namespace('session')
      const backup = new AbortController()
      const nativeCatalog = async () => {
        backup.signal.throwIfAborted()
        let response
        if (typeof models?.catalog === 'function') {
          // The RPC is now a picker view. Prefer its unprojected management
          // counterpart; only a previous Host does not have this endpoint.
          try { return await request('/visibility/catalog', backup.signal) }
          catch (error) {
            if (error.status !== 404 || backup.signal.aborted) throw error
            response = await models.catalog()
          }
        } else response = await session?.modelCatalog?.()
        if (response?.ok !== true) throw new Error(failureText(response?.error?.message ?? 'Catalog unavailable.'))
        return response.value ?? {}
      }
      const fallback = () => native ??= Promise.resolve().then(async () => {
        const value = await nativeCatalog()
        const groups = Array.isArray(value.groups) ? value.groups.map(group => ({ ...group,
          models: Array.isArray(group.models) ? group.models.map(model => model.reasoning?.efforts?.length
            ? { ...model, requestReasoning: model.reasoning } : model) : [] })) : []
        return { stale: value.stale === true, groups, failures: Array.isArray(value.failures) ? value.failures : [], features: normalizeFeatureManifest(value.features), source: 'catalog' }
      })
      if (!priority && (typeof models?.catalog === 'function' || typeof session?.modelCatalog === 'function') && !store.getSnapshot().groups.length) {
        early = setTimeout(() => {
          if (!signal.aborted && !finished) void fallback().then(next => {
            if (!finished && !signal.aborted && next.groups.length) stage(next)
          }, () => { native = undefined })
        }, options?.quickDelayMs ?? 180)
      }
      const primary = new AbortController()
      const cancelRead = () => {
        backup.abort(signal.reason)
        primary.abort(signal.reason)
      }
      signal.addEventListener('abort', cancelRead, { once: true })
      try {
        signal.throwIfAborted()
        const query = priority === 2 ? '?fresh=1&reload=1' : priority === 1 ? '?fresh=1' : ''
        const value = await bounded(primary, primaryBudgetMs, local => request('/models' + query, local))
        if (!Array.isArray(value.groups)) throw new Error('Malformed capability catalog.')
        return { stale: value.stale === true, groups: value.groups, failures: Array.isArray(value.failures) ? value.failures : [],
          providers: Array.isArray(value.providers) ? value.providers : [], learned: record(value.learned) ? value.learned : null,
          syncProviders: Array.isArray(value.syncProviders) ? value.syncProviders.filter(p => typeof p?.id === 'string' && p.id && typeof p.name === 'string') : null,
          features: normalizeFeatureManifest(value.features), source: 'host', generatedAt: Number.isFinite(value.generatedAt) ? value.generatedAt : 0 }
      } catch (error) {
        signal.throwIfAborted()
        // Preserve the original failure as the detail while the official
        // catalog fills the list, provided this connection is still current.
        return { ...await fallback(), detailsError: failureText(error) }
      } finally {
        finished = true
        clearTimeout(early)
        // Abort a losing cold projection even when its transport ignores cancellation.
        backup.abort()
        signal.removeEventListener('abort', cancelRead)
      }
    },
  })
  // Manual refresh must supersede both the local reader and the Host sweep.
  const reload = () => store.load({ reload: true })
  return { ...store, refresh: reload, reload,
    async syncProvider(provider, signal) {
      const state = store.getSnapshot()
      if (state.status !== 'ready' || state.stale || state.refreshing || state.source !== 'host' || !state.syncProviders?.some(row => row.id === provider)) throw new Error('Provider unavailable.')
      const { added, removed, kept } = await store.mutate('sync-provider', local => request('/sync-provider', local, { provider }), null, null, signal)
      if (![added, removed, kept].every(n => Number.isSafeInteger(n) && n >= 0) || !(added || kept)) throw new Error('Malformed provider sync receipt.')
      return { added, removed, kept }
    },
    afterChange: ({ fresh = true } = {}) => store.load({ fresh, supersede: true }) }
}
