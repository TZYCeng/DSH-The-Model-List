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
  register('manage', 'GET', async () => ok(await manager.refresh()))
  for (const action of ['change', 'install', 'uninstall']) {
    register(action, 'POST', async request => {
      let body
      try { body = await readControl(request) } catch {
        return fail('invalid-feature-request', 400)
      }
      const id = body?.id
      const feature = FEATURE_DEFINITIONS.find(item => item.id === id)
      const valid = action === 'change'
        ? typeof body?.enabled === 'boolean' && (id === GUIDE_ID || feature?.locked === false)
        : id === GUIDE_ID || feature?.removable
      if (!valid) return fail('invalid-feature-request', 400)
      if (!manager.status().writable) return fail('feature-store-unavailable', 503)
      const downloading = action === 'install' && id === GUIDE_ID
      try {
        if (action === 'change') return ok(await manager.change({ id, enabled: body.enabled }))
        if (!downloading) return ok(await manager[action]({ id }))
        const timeout = AbortSignal.timeout(20_000)
        const signal = request.signal ? AbortSignal.any([timeout, request.signal]) : timeout
        return ok(await manager.install({ id }, { signal }))
      } catch (error) {
        if (error?.code === 'feature-unavailable') return fail('feature-unavailable', 409)
        return fail(downloading ? 'feature-install-failed' : 'feature-save-failed', downloading ? 502 : 500)
      }
    })
  }
}
