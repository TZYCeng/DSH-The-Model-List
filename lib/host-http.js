import { randomUUID } from 'node:crypto'
import { readResponseText } from './http-body.js'
import { boundedOperation } from './async-operation.js'

export const API = '/api/dsh-the-model-list'
export const json = (value, status = 200) => new Response(JSON.stringify(value), { status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
const fail = (status, code, message = code) => json({ ok: false, error: { code, message } }, status)
const ok = value => json({ ok: true, value })
const rid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Trace route boundaries without observing the URL query, actual headers or raw body.
 * Responses carry a correlation id when tracing is enabled; authenticated DSH transport is retained. */
export function wrapConnection(connection, trace) {
  return { fetch: { register(route) {
    const module = route.path.slice(API.length + 1)
    if (module === 'diagnostics') return connection.fetch.register(route)
    return connection.fetch.register({ ...route, async fetch(request) {
      if (!trace.enabled) return route.fetch(request)
      const candidate = request.headers?.get('x-mv-request-id')
      const requestId = typeof candidate === 'string' && rid.test(candidate) ? candidate : randomUUID()
      const start = performance.now()
      const dispatch = async () => {
        trace(module, 'request.received', { requestId, method: request.method })
        try {
          const result = await route.fetch(request)
          result.headers.set('x-mv-request-id', requestId)
          trace(module, 'response.sent', { requestId, httpStatus: result.status, accepted: result.ok, durationMs: performance.now() - start })
          return result
        } catch (error) { trace(module, 'request.failed', { requestId, accepted: false }); throw error }
      }
      return trace.withRequest ? trace.withRequest(requestId, dispatch) : dispatch()
    } })
  } } }
}

const MAX_CONTROL_BYTES = 64 * 1024
export async function readControl(request, limit = MAX_CONTROL_BYTES) {
  // The Connection bridge buffers to its global cap; enforce our smaller route
  // cap while consuming that buffered Request, before allocating a second copy.
  const text = await boundedOperation(signal => readResponseText(request, limit, signal).catch(error => {
    if (error?.message === 'response body is too large') error.code = 'BODY_TOO_LARGE'
    throw error
  }), { timeoutMs: 4000, signal: request.signal, label: 'control body' })
  const value = JSON.parse(text)
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected a JSON object')
  return value
}

export function registerSupportRoutes(scope, { connection, diagnostics, versions, bulk, features }) {
  const mount = (name, methods, fetcher) => scope.effect(() => connection.fetch.register({ path: `${API}/${name}`, methods,
    requestBody: 'buffered', fetch: fetcher }), `model-visibility: ${name}`)
  mount('version', ['GET'], async request => ok(await versions.read({ check: new URL(request.url).searchParams.get('check') === '1' })))
  mount('features', ['GET'], async () => ok(features ?? { apiVersion: 1, features: [] }))
  mount('diagnostics', ['GET', 'POST'], async request => {
    if (request.method === 'GET') {
      const p = new URL(request.url).searchParams
      return ok(diagnostics.snapshot({ detail: p.get('detail') === '1', after: Number(p.get('after')) || 0 }))
    }
    let body
    try { body = await readControl(request) } catch (error) { return fail(error?.code === 'BODY_TOO_LARGE' ? 413 : 400, 'diagnostics/body') }
    if (body.action === 'toggle' && typeof body.enabled === 'boolean') {
      diagnostics.setEnabled(body.enabled)
      return ok(diagnostics.snapshot({ detail: body.detail === true }))
    }
    if (body.action === 'clear') return ok(diagnostics.clear())
    if (body.action === 'append') return diagnostics.append(body.epoch, body.events) ? ok({ accepted: true }) : fail(409, 'diagnostics/inactive')
    return fail(400, 'diagnostics/action')
  })
  if (!bulk) return
  mount('bulk-efforts', ['GET', 'POST'], async request => {
    if (request.method === 'GET') return ok(bulk.inspect())
    let body
    try { body = await readControl(request, 2 * 1024 * 1024) } catch (error) { return fail(error?.code === 'BODY_TOO_LARGE' ? 413 : 400, 'bulk-efforts/body') }
    const only = (...keys) => Object.keys(body).every(key => key === 'action' || keys.includes(key))
    try {
      if (body.action === 'disable' && only()) return ok(bulk.disable())
      if (body.action === 'enable' && only('preview', 'overwrite') &&
        ['preview','overwrite'].every(k => !Object.hasOwn(body, k) || typeof body[k] === 'boolean')) {
        return ok(only() ? bulk.enable() : bulk.enable({ preview: body.preview === true, overwrite: body.overwrite === true }))
      }
      if (typeof body.previewId === 'string' && body.previewId.length > 0 && body.previewId.length <= 128) {
        if (body.action === 'cancelPreview' && only('previewId')) return ok(bulk.cancelPreview({ previewId: body.previewId }))
        if (body.action === 'applyPreview' && only('previewId', 'rows') && Array.isArray(body.rows) && body.rows.length <= 10000) {
          return ok(bulk.applyPreview({ previewId: body.previewId, rows: body.rows }))
        }
      }
      return fail(400, 'bulk-efforts/action')
    } catch (e) {
      const known = typeof e?.code === 'string' && /^bulk-efforts\/[a-z-]{1,64}$/.test(e.code)
      return fail(known ? 409 : 503, known ? e.code : 'bulk-efforts/unavailable')
    }
  })
}
