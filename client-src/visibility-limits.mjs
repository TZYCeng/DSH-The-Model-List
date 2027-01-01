// One operation, one revision: never split a user's confirmed selection.
export const MAX_VISIBILITY_BYTES = 1024 * 1024
export const MAX_VISIBILITY_ROUTES = 10000

// Check exactly the JSON envelope sent by request(), including escaped text and
// the Host revision. Called only on the action path, not while rendering rows.
export function visibilityPayload({ instance, revision }, routes, visible) {
  if (typeof visible !== 'boolean' || !Array.isArray(routes) || !routes.length || routes.length > MAX_VISIBILITY_ROUTES) return null
  const owned = routes.map(({ provider, model, kind, name }) => ({ provider, model,
    ...(typeof kind === 'string' ? { kind } : {}), ...(typeof name === 'string' ? { name } : {}) }))
  const payload = { instance, expectedRevision: revision, visible, routes: owned }
  return new TextEncoder().encode(JSON.stringify(payload)).byteLength <= MAX_VISIBILITY_BYTES ? payload : null
}
