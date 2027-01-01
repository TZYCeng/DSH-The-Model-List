const guideId = 'verification-guide'

export function canStartFeatureRequest(current, payload, displayed, confirmed) {
  return !current && (!payload || (displayed?.writable === true && displayed === confirmed))
}

function valid(state) {
  if (typeof state?.writable !== 'boolean' || !Array.isArray(state.features) || !state.features.length) return false
  const seen = new Set()
  for (const row of state.features) {
    if (typeof row?.id !== 'string' || !row.id.trim() || seen.has(row.id) || typeof row.enabled !== 'boolean') return false
    seen.add(row.id)
  }
  return state.guide == null || (Array.isArray(state.guide) && typeof state.guideEnabled === 'boolean')
}

function enabled(state, id) {
  if (id === guideId) return Boolean(state.guide) && state.guideEnabled
  return state.features.find(row => row.id === id)?.enabled
}

// Bound each phase separately: timing out the write must not cancel its readback.
async function timedRequest(request, signal, action, payload, timeoutMs) {
  const controller = new AbortController()
  const abort = () => controller.abort()
  const timer = setTimeout(abort, timeoutMs)
  signal.addEventListener('abort', abort, { once: true })
  try {
    const cancelled = new Promise((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })
    })
    return await Promise.race([request('/features/' + action, controller.signal, payload), cancelled])
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}

// A read confirms current state, not which writer produced it. Never repeat a mutation.
export async function resolveFeatureRequest(request, signal, action, payload, timeoutMs = 25_000) {
  const aborted = { outcome: 'aborted' }
  if (signal.aborted) return aborted
  let rejected = false
  try {
    const state = await timedRequest(request, signal, action, payload, timeoutMs)
    if (signal.aborted) return aborted
    if (valid(state) && (action !== 'change' || enabled(state, payload.id) === payload.enabled)) {
      return { state, outcome: 'confirmed' }
    }
  } catch (cause) {
    if (signal.aborted) return aborted
    rejected = cause?.status === 409 || (action === 'install' && cause?.status === 502)
  }
  if (!payload) return { outcome: 'unavailable' }
  try {
    const state = await timedRequest(request, signal, 'manage', undefined, timeoutMs)
    if (signal.aborted) return aborted
    if (valid(state) && (action !== 'change' || enabled(state, payload.id) !== undefined)) {
      return { state, outcome: rejected ? 'rejected' : 'refreshed' }
    }
  } catch { /* No trustworthy state: only an explicit read may unlock the controls. */ }
  return signal.aborted ? aborted : { outcome: 'unknown' }
}
