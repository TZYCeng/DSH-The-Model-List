import { API, json, readControl } from './host-http.js'
import { createWriteBarrier } from './feature-write-barrier.js'
import { FEATURE_DEFINITIONS } from './feature-catalog.js'
import { GUIDE_ID } from './feature-pack.js'
import { MAX_PACK_BYTES, packDigest } from './optional-packs.js'

export function registerFeatureManagementRoutes({ scope, connection, manager }) {
  const barrier = createWriteBarrier()
  const register = (name, method, fetch) => {
    scope.effect(() => connection.fetch.register({
      path: `${API}/features/${name}`, methods: [method],
      ...(method === 'POST' ? { requestBody: 'buffered' } : {}),
      fetch: method === 'POST' ? request => barrier.write(() => fetch(request)) : fetch,
    }), `model-visibility: features/${name}`)
  }
  const ok = value => json({ ok: true, value })
  const fail = (code, status) => json({ ok: false, error: { code, message: code } }, status)
  register('manage', 'GET', () => barrier.read(
    async () => ok(await manager.refresh()),
    () => fail('feature-store-unavailable', 503),
  ))
  // Fixed routes: never accept a module path, import URL or executable source from a query.
  for (const { id, source } of FEATURE_DEFINITIONS) {
    if (source !== 'pack' || id === 'native-media') continue
    register(`client/${id}.mjs`, 'GET', async request => {
      const digest = packDigest(id)
      if (!digest || new URL(request.url).searchParams.get('v') !== digest) return fail('feature-unavailable', 404)
      const code = manager.client(id)
      if (!code) return fail('feature-unavailable', 404)
      return new Response(code, { headers: {
        'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store',
        'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin',
      } })
    })
  }
  for (const action of ['change', 'install', 'uninstall']) {
    register(action, 'POST', async request => {
      const site = request.headers.get('sec-fetch-site')
      if (request.method !== 'POST' || (site && site !== 'same-origin') ||
          request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
        return fail('invalid-feature-request', 403)
      }
      let body
      try { body = await readControl(request, action === 'install' ? 2 * MAX_PACK_BYTES + 4096 : 4096) }
      catch (error) { return fail('invalid-feature-request', error?.code === 'BODY_TOO_LARGE' ? 413 : 400) }
      const id = body.id
      const feature = FEATURE_DEFINITIONS.find(item => item.id === id)
      const valid = action === 'change'
        ? typeof body.enabled === 'boolean' && (id === GUIDE_ID || feature?.locked === false)
        : id === GUIDE_ID || feature?.removable
      const pack = action === 'install' && feature?.source === 'pack'
      const fields = action === 'change' ? ['id', 'enabled'] : pack ? ['id', 'content'] : ['id']
      if (!valid || Object.keys(body).some(key => !fields.includes(key)) ||
          ('content' in body && (typeof body.content !== 'string' || !body.content || Buffer.byteLength(body.content) > MAX_PACK_BYTES))) {
        return fail('invalid-feature-request', 400)
      }
      if (!manager.status().writable) return fail('feature-store-unavailable', 503)
      const downloading = pack || (action === 'install' && id === GUIDE_ID)
      try {
        if (action === 'change') return ok(await manager.change({ id, enabled: body.enabled }))
        if (!downloading) return ok(await manager[action]({ id }))
        const timeout = AbortSignal.timeout(20_000)
        const signal = request.signal ? AbortSignal.any([timeout, request.signal]) : timeout
        return ok(await manager.install({ id }, { signal, content: body.content }))
      } catch (error) {
        if (error?.code === 'feature-unavailable') return fail('feature-unavailable', 409)
        return fail(downloading ? 'feature-install-failed' : 'feature-save-failed', downloading ? 502 : 500)
      }
    })
  }
}
