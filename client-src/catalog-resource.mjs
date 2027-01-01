import { API } from './constants.mjs'
import { clientTrace, tracedFetch } from './diagnostic-events.mjs'

const failureText = (error) => String(error?.message ?? error)
const record = (value) => value != null && typeof value === 'object' && !Array.isArray(value)
const abortReason = () => Object.assign(new Error('The Host connection or request changed.'), { name: 'AbortError' })

async function httpFailure(response) {
  let code, message
  try {
    const error = (await response.json())?.error
    code = error?.code
    message = error?.message
  } catch { /* a non-JSON error still has an HTTP status */ }
  return Object.assign(new Error(`HTTP ${response.status}${code || message ? ` (${[code, message].filter(Boolean).join(': ')})` : ''}`),
    { status: response.status, code })
}

/** Scope the deadline to the *whole* operation, including a stalled body or a Remote fallback that ignores abort. */
function bounded(controller, timeoutMs, operation) {
  const { signal } = controller
  let rejectAbort
  const aborted = new Promise((_, reject) => { rejectAbort = () => reject(signal.reason ?? abortReason()) })
  signal.addEventListener('abort', rejectAbort, { once: true })
  const timer = setTimeout(() => controller.abort(Object.assign(new Error('Host request timed out.'), { name: 'TimeoutError' })), timeoutMs)
  let task
  try { signal.throwIfAborted(); task = operation(signal) } catch (error) { task = Promise.reject(error) }
  return Promise.race([task, aborted]).finally(() => {
    clearTimeout(timer)
    signal.removeEventListener('abort', rejectAbort)
  })
}

export async function request(path, signal, payload) {
  const response = await tracedFetch(API + path, {
    headers: payload === undefined ? { accept: 'application/json' } : { accept: 'application/json', 'content-type': 'application/json' },
    credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
    ...(payload === undefined ? {} : { method: 'POST', body: JSON.stringify(payload) }),
  })
  if (!response.ok) throw await httpFailure(response)
  const body = await response.json()
  if (body?.ok !== true || !record(body.value)) throw new Error('Malformed Host response.')
  return body.value
}

/**
 * All four mirrors share the same ownership rules. Explicit UI refresh is allowed;
 * unsolicited events only mark a mirror dirty. Only an observer may start that
 * background read/poll. A connection reset invalidates *writes* as well as reads:
 * losing a response does not revoke a mutation the former Host already received.
 */
function mirror({ name, initial, read, cadence, warnOnLost, fenceInvalidation = false, timeoutMs = 25_000 }) {
  let state = { ...initial, epoch: 0 }, reader = null, writer = null
  let dirty = 0, queued = null, timer = null, period = 0, disposed = false, lostReply = false
  const listeners = new Set()
  const publish = (patch) => {
    state = { ...patch, epoch: state.epoch, ...(warnOnLost ? { lostReply } : {}) }
    for (const fn of listeners) fn()
  }
  const stopTimer = () => { clearInterval(timer); timer = null; period = 0 }
  const rearm = () => {
    const next = !disposed && listeners.size > 0 ? cadence?.(state) ?? 0 : 0
    if (next === period) return
    stopTimer()
    if (next > 0) {
      period = next
      timer = setInterval(() => { void load() }, next)
      timer?.unref?.()
    }
  }
  const dropReader = () => {
    const previous = reader
    reader = null
    if (previous) previous.controller.abort(abortReason())
  }
  const load = (options = {}) => {
    if (disposed) return Promise.resolve()
    if (writer) {
      // A refresh during a write must not race the receipt or disappear.
      dirty = Math.max(dirty, options.reload ? 2 : options.fresh ? 1 : 0)
      return Promise.resolve()
    }
    const priority = Math.max(dirty, options.reload ? 2 : options.fresh ? 1 : 0)
    if (reader && !options.reload && !options.supersede && priority <= reader.priority) return reader.promise
    dropReader()
    dirty = -1
    const job = { controller: new AbortController(), priority }
    reader = job
    const traceRead = !cadence || state.status !== 'ready' || priority > 0
    if (traceRead) clientTrace(name, 'read', { mode: priority === 2 ? 'reload' : priority === 1 ? 'fresh' : 'normal' })
    job.promise = bounded(job.controller, timeoutMs, (signal) => read(signal, priority, partial => {
      if (reader === job && !signal.aborted && !disposed) publish({ ...initial, ...partial, status: 'ready', refreshing: true })
    })).then((next) => {
      if (reader !== job) return
      publish({ ...initial, ...next, status: 'ready', error: null, refreshing: false })
      if (traceRead) clientTrace(name, 'received', { status: 'ready' })
    }).catch((error) => {
      if (reader !== job) { if (traceRead) clientTrace(name, 'discard', {}); return }
      const stale = Object.hasOwn(initial, 'stale') ? { stale: true } : {}
      publish({ ...state, ...stale, status: 'error', refreshing: false, error: failureText(error) })
      clientTrace(name, 'read-failed', { status: error.status })
    }).finally(() => { if (reader === job) reader = null; rearm() })
    // Do not wake a whole section for every successful poll's intermediate state.
    if (!cadence || state.status !== 'ready') publish({ ...state, status: state.status === 'ready' ? 'ready' : 'loading', refreshing: true })
    return job.promise
  }
  const scheduleRead = () => {
    if (!listeners.size || writer || disposed) return Promise.resolve()
    return queued ??= Promise.resolve().then(() => {
      queued = null
      if (!disposed && listeners.size && dirty >= 0) return load()
    })
  }
  const invalidate = ({ fresh = false, reset = false, revision } = {}) => {
    if (disposed) return Promise.resolve()
    // A settings event can precede or follow the POST receipt. Only an exact
    // revision match is redundant; external edits still require a fresh read.
    if (!reset && !fresh && state.status === 'ready' && Number.isSafeInteger(revision) && revision >= 0) {
      if (revision === state.revision) return Promise.resolve()
      if (writer && (writer.notified === undefined || writer.notified === revision)) {
        writer.notified = revision
        return Promise.resolve()
      }
    }
    dirty = Math.max(dirty, reader?.priority ?? 0, fresh ? 1 : 0)
    dropReader()
    // A notified snapshot is no longer safe for writes, even in the microtask
    // before scheduleRead starts. Normal background polls stay transparent.
    if (fenceInvalidation && !reset) {
      if (writer) writer.invalidated = true
      else if (state.status === 'ready' && !state.refreshing) publish({ ...state, refreshing: true })
    }
    if (reset) {
      const previous = writer
      writer = null
      if (previous && warnOnLost?.(previous.action)) lostReply = true
      previous?.controller.abort(abortReason())
      state = { ...initial, epoch: state.epoch + 1 }
      publish(state)
      rearm()
    }
    return scheduleRead()
  }
  const mutate = async (action, operation, accept, onError, signal) => {
    if (disposed || writer) throw new Error('A Host request is unavailable or already pending.')
    if (signal?.aborted) throw signal.reason ?? abortReason()
    if (reader) dirty = Math.max(dirty, reader.priority)
    dropReader()
    const job = { controller: new AbortController(), action }
    // Publish the receipt and its write fence together. A matching notification
    // belongs to this write and needs neither a fence nor an additional read.
    const waitingForRead = next => fenceInvalidation && (job.invalidated === true ||
      (job.notified !== undefined && job.notified !== next.revision))
    writer = job
    const abort = () => job.controller.abort(signal.reason ?? abortReason())
    signal?.addEventListener('abort', abort, { once: true })
    publish({ ...state, pending: true, refreshing: false, error: null })
    // Never log request bodies, tickets, config values, headers, URLs, or error text.
    clientTrace(name, action + '.send', {})
    try {
      const value = await bounded(job.controller, timeoutMs, operation)
      if (writer !== job || disposed) throw abortReason()
      const next = accept?.(value) ?? state
      publish({ error: null, ...next, pending: false, refreshing: waitingForRead(next) })
      clientTrace(name, action + '.settled', { enabled: value?.enabled, written: value?.counts?.written, runId: value?.state?.runId })
      return value
    } catch (error) {
      // Consumers may schedule recovery on errors. Never let a former Host
      // invalidate a new generation, even if its rejection won the abort race.
      if (writer !== job || disposed) throw abortReason()
      const next = onError?.(error) ?? state
      publish({ ...next, pending: false, refreshing: waitingForRead(next) })
      clientTrace(name, action + '.not-confirmed', { status: error.status })
      throw error
    } finally {
      signal?.removeEventListener('abort', abort)
      if (writer === job) {
        writer = null
        if (job.notified !== undefined && job.notified !== state.revision) dirty = Math.max(dirty, 0)
        if (dirty >= 0) void scheduleRead()
      }
      rearm()
    }
  }
  return {
    getSnapshot: () => state, load, invalidate, mutate,
    // A confirmed external update supersedes both in-flight and queued reads.
    replace(next) {
      if (disposed || writer) return false
      dropReader()
      dirty = -1
      publish({ ...initial, ...next, status: 'ready', error: null, refreshing: false })
      rearm()
      return true
    },
    clearLostReply() { if (lostReply) { lostReply = false; publish(state) } },
    subscribe(fn) {
      if (disposed) return () => {}
      const first = !listeners.size
      listeners.add(fn)
      if (first) { void load(); rearm() }
      return () => {
        listeners.delete(fn)
        if (!listeners.size) {
          dirty = Math.max(dirty, reader?.priority ?? 0)
          dropReader()
          stopTimer()
        }
      }
    },
    dispose() {
      disposed = true; listeners.clear(); stopTimer(); dropReader()
      const previous = writer
      writer = null
      previous?.controller.abort(abortReason())
    },
  }
}

export { bounded, failureText, mirror, record }
