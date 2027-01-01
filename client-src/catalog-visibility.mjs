import { readPreferences, checkedPreferences } from './selection-preferences.mjs'
import { hiddenIndex } from './visibility-codec.mjs'
import { failureText, mirror, request } from './catalog-resource.mjs'

/** The Host is the sole authority for both settings and composer visibility. */
export function createVisibility(options) {
  const initial = { status: 'idle', value: null, instance: null, revision: null, writable: false,
    pending: false, refreshing: false, error: null }
  const decode = (value) => {
    if (typeof value.instance !== 'string' || !value.instance || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
        typeof value.writable !== 'boolean' || !Array.isArray(value.hidden) || !value.hidden.every(k => typeof k === 'string')) {
      throw new Error('Malformed visibility snapshot.')
    }
    return { status: 'ready', instance: value.instance, revision: value.revision, writable: value.writable,
      value: { hidden: [...value.hidden], preferences: readPreferences(value.preferences) } }
  }
  const store = mirror({ name: 'visibility', initial, timeoutMs: options?.timeoutMs,
    cadence: state => state.status === 'error' ? (options?.retryMs ?? 5000) : 0,
    read: async signal => {
      const next = decode(await request('/visibility', signal))
      const current = store.getSnapshot()
      if (next.instance === current.instance && next.revision < current.revision) throw new Error('Outdated visibility snapshot.')
      return next
    } })
  return { ...store, async savePreferences(input, displayed = store.getSnapshot()) {
    const current = store.getSnapshot()
    if (current.status !== 'ready' || !current.writable || current.pending || current.refreshing ||
        current.epoch !== displayed.epoch || current.instance !== displayed.instance || current.revision !== displayed.revision) return false
    const preferences = checkedPreferences(input)
    const { instance, revision: expectedRevision } = current
    try {
      await store.mutate('preferences', signal => request('/visibility', signal, { instance, expectedRevision, preferences }), value => {
        const next = decode(value)
        if (next.instance !== instance || next.revision < expectedRevision || !value.preferences ||
            JSON.stringify(next.value.preferences) !== JSON.stringify(preferences)) throw Error('Unconfirmed preference update.')
        return next
      })
      return true
    } catch (error) {
      if (store.getSnapshot().epoch === current.epoch) void store.invalidate({ reset: error.code === 'visibility/instance' })
      return false
    }
  }, async writeRoutes(routes, visible, displayed = store.getSnapshot()) {
    const current = store.getSnapshot()
    if (current.status !== 'ready' || !current.writable || current.pending || current.refreshing ||
        current.epoch !== displayed.epoch || current.instance !== displayed.instance || current.revision !== displayed.revision) return false
    const { instance, revision: expectedRevision } = current
    if (typeof visible !== 'boolean' || !Array.isArray(routes) || !routes.length) return false
    const owned = routes.map(({ provider, model, kind, name }) => ({ provider, model,
      ...(typeof kind === 'string' ? { kind } : {}), ...(typeof name === 'string' ? { name } : {}) }))
    try {
      await store.mutate('save', (signal) => request('/visibility', signal, { instance, expectedRevision, visible, routes: owned }), (value) => {
        const next = decode(value)
        const index = hiddenIndex(next.value.hidden)
        if (next.instance !== instance || next.revision < expectedRevision || owned.some(r => index.hasRoute(r.provider, r.model, r.kind, r.name) !== !visible)) {
          throw new Error('Unconfirmed visibility receipt.')
        }
        return next
      }, (error) => ({ ...store.getSnapshot(), status: 'error', writable: false, error: failureText(error) }))
      return true
    } catch (error) {
      if (store.getSnapshot().epoch === current.epoch) {
        // Reconcile the authoritative state, without replaying an intent on any host.
        void store.invalidate({ reset: error.status === 409 && error.code === 'visibility/instance' })
      }
      return false
    }
  } }
}
