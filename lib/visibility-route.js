import { checkedPreferences } from '../client-src/selection-preferences.mjs'
import { readVisibility } from './visibility-policy.js'
import { isDeepStrictEqual } from 'node:util'
/** The Host, never a browser's cached ConfigForm, owns the read/modify/write.
 * A revision is local to a Host mount; the instance nonce prevents ABA across Hosts. */
import { randomUUID } from 'node:crypto'
import { editHiddenRoutes, hiddenIndex } from '../client-src/visibility-codec.mjs'
import { MAX_VISIBILITY_BYTES, MAX_VISIBILITY_ROUTES } from '../client-src/visibility-limits.mjs'
import { API, json, readControl } from './host-http.js'

const validId = (text, limit) => typeof text === 'string' && text.length > 0 && text.length <= limit
const refuse = (status, code) => json({ ok: false, error: { code: 'visibility/' + code, message: code } }, status)

export function registerVisibilityRoute(scope, { connection, settings, namespace, readCatalog, visibilityState }) {
  // The management page must still be able to unhide models if enrichment
  // fails. This is the same native directory as the RPC, before projection.
  if (readCatalog) scope.effect(() => connection.fetch.register({
    path: API + '/visibility/catalog', methods: ['GET'],
    async fetch(request) {
      if (request.method !== 'GET') return refuse(405, 'method')
      try {
        const catalog = await readCatalog()
        if (Array.isArray(catalog?.groups)) return json({ ok: true, value: { groups: catalog.groups, failures: catalog.failures } })
      } catch { /* Keep native failure details off this route. */ }
      return refuse(503, 'unavailable')
    },
  }), 'the-model-list: native management catalog')
  scope.effect(() => {
    const instance = randomUUID()
    let active = true
    const snapshot = () => {
      const value = readVisibility(settings, namespace, visibilityState)
      return value && { instance, ...value }
    }
    const unregister = connection.fetch.register({ path: API + '/visibility', methods: ['GET', 'POST'], requestBody: 'buffered',
      async fetch(request) {
        if (!active) return refuse(409, 'instance')
        const method = request.method.toUpperCase()
        let body
        if (method === 'POST') {
          try { body = await readControl(request, MAX_VISIBILITY_BYTES) }
          catch (e) { return refuse(e?.code === 'BODY_TOO_LARGE' ? 413 : 400, 'body') }
          if (!active || body.instance !== instance) return refuse(409, 'instance')
          if (Object.hasOwn(body,'preferences')) {
            if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0 || Object.keys(body).some(key=>!['instance','expectedRevision','preferences'].includes(key))) return refuse(400,'params')
            try { body.preferences = checkedPreferences(body.preferences) } catch { return refuse(400,'preferences') }
          } else if (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0 || typeof body.visible !== 'boolean' ||
            !Array.isArray(body.routes) || body.routes.length < 1 || body.routes.length > MAX_VISIBILITY_ROUTES ||
            !body.routes.every(r => validId(r?.provider, 512) && validId(r.model, 1024)) || Object.hasOwn(body, 'hidden')) return refuse(400, 'params')
        } else if (method !== 'GET') return refuse(405, 'method')
        let before
        try { before = snapshot() } catch { /* Settings may be rebuilding. */ }
        if (!before) return refuse(503, 'unavailable')
        if (method === 'GET') return json({ ok: true, value: before })
        if (!before.writable) return refuse(403, 'read-only')
        if (before.revision !== body.expectedRevision) return refuse(409, 'conflict')
        const field = body.preferences ? 'pickerPreferences' : 'hidden'
        const next = body.preferences ?? editHiddenRoutes(before.hidden, body.routes, body.visible)
        if (body.preferences ? isDeepStrictEqual(next, before.preferences) : next === before.hidden) return json({ ok: true, value: before })
        try { await settings.mutate(namespace, [{ op: 'set', path: [field], value: next }], before.revision) }
        catch (e) { return e?.code === 'SETTINGS_CONFLICT' ? refuse(409, 'conflict') : refuse(503, 'unconfirmed') }
        if (!active) return refuse(503, 'unconfirmed')
        try {
          const after = snapshot()
          if (after && body.preferences) return isDeepStrictEqual(after.preferences, next) ? json({ok:true,value:after}) : refuse(503,'unconfirmed')
          if (after) {
            // A default-hidden model may still look hidden when the write was
            // dropped. Confirm the actual additions/removals, not only the
            // effective result. Independent changes to other keys are fine.
            const previous = new Set(before.hidden)
            const expected = new Set(next)
            const stored = new Set(after.hidden)
            if (next.some(key => !previous.has(key) && !stored.has(key)) ||
                before.hidden.some(key => !expected.has(key) && stored.has(key))) return refuse(503, 'unconfirmed')
            const index = hiddenIndex(after.hidden)
            if (body.routes.every(r => index.hasRoute(r.provider, r.model, r.kind, r.name) === !body.visible)) return json({ ok: true, value: after })
          }
        } catch { /* A lost readback is not a pre-dispatch conflict. */ }
        return refuse(503, 'unconfirmed')
      },
    })
    return () => { active = false; return unregister?.() }
  }, 'the-model-list: revisioned menu visibility')
}
