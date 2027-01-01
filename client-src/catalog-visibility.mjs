import { readPreferences, checkedPreferences, preferenceLists, preferenceFlags } from './selection-preferences.mjs'
import { hiddenIndex } from './visibility-codec.mjs'
import { visibilityPayload } from './visibility-limits.mjs'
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
    // A visibility receipt includes picker preferences even if only one model changed.
    // Preserve their identity so the directory can keep its sorted model groups.
    const previous = store.getSnapshot().value?.preferences
    const prefs = readPreferences(value.preferences)
    const same = previous && preferenceFlags.every(k => prefs[k] === previous[k]) &&
      preferenceLists.every(k => prefs[k].length === previous[k].length && prefs[k].every((key, i) => key === previous[k][i]))
    return { status: 'ready', instance: value.instance, revision: value.revision, writable: value.writable,
      value: { hidden: [...value.hidden], preferences: same ? previous : prefs } }
  }
  const store = mirror({ name: 'visibility', initial, fenceInvalidation: true, timeoutMs: options?.timeoutMs,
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
    const payload = visibilityPayload(current, routes, visible)
    if (!payload) return false
    const { instance, expectedRevision, routes: owned } = payload
    try {
      await store.mutate('save', (signal) => request('/visibility', signal, payload), (value) => {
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
