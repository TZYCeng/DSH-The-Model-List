import { API, json, readControl } from './host-http.js'
import { FEATURE_DEFINITIONS } from './feature-catalog.js'
import { GUIDE_ID } from './feature-pack.js'

export function registerFeatureManagementRoutes({ scope, connection, manager }) {
  const register = (name, method, fetch) => {
    scope.effect(() => connection.fetch.register({
      path: `${API}/features/${name}`, methods: [method],
      ...(method === 'POST' ? { requestBody: 'buffered' } : {}), fetch,
    }), `model-visibility: features/${name}`)
  }
  const ok = value => json({ ok: true, value })
  const fail = (code, status) => json({ ok: false, error: { code, message: code } }, status)
  register('manage', 'GET', async () => ok(manager.status()))
  for (const action of ['change', 'install']) {
    register(action, 'POST', async request => {
      let body
      try { body = await readControl(request) } catch {
        return fail('invalid-feature-request', 400)
      }
      const install = action === 'install'
      const id = body?.id
      const valid = install ? id === GUIDE_ID
        : typeof body?.enabled === 'boolean' && (id === GUIDE_ID ? !body.enabled
          : FEATURE_DEFINITIONS.some(item => item.id === id && item.removable && !item.external))
      if (!valid) return fail('invalid-feature-request', 400)
      if (!manager.status().writable) return fail('feature-store-unavailable', 503)
      try {
        if (!install) return ok(await manager.change({ id, enabled: body.enabled }))
        const timeout = AbortSignal.timeout(20_000)
        const signal = request.signal ? AbortSignal.any([timeout, request.signal]) : timeout
        return ok(await manager.install({ id }, { signal }))
      } catch {
        return fail(install ? 'feature-install-failed' : 'feature-save-failed', install ? 502 : 500)
      }
    })
  }
}
