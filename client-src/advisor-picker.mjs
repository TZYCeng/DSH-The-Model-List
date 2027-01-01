import { advisorViews, DICT } from './advisor-ui.mjs'

const OPTIONS = 'conversation.input.model.options'
const PANE = 'conversation.input.model.pane'
const NS = 'the-model-list.advisor'
const LOADING = { status: 'loading' }
const LIMITS = { steps: [1, 100, 10], time: [30, 3600, 240] }

function validInterval(mode, value) {
  if (mode === 'tool' || mode === 'off') return value === 0
  if (mode !== 'steps' && mode !== 'time') return false
  const [min, max] = LIMITS[mode]
  return Number.isInteger(value) && value >= min && value <= max
}

function readSettings({ mode, provider, model, interval, revision, lastReview }) {
  if (!Number.isSafeInteger(revision) || revision < 0 || !validInterval(mode, interval) ||
      typeof provider !== 'string' || typeof model !== 'string' ||
      (mode === 'off' ? provider || model : !provider || !model)) throw new Error('Invalid advisor settings')
  const settings = { mode, provider, model, interval, revision }
  if (['advice', 'clear', 'failed', 'cancelled'].includes(lastReview)) settings.lastReview = lastReview
  return settings
}

// A change to the destination or cadence always requires a fresh affirmative action.
export function advisorDraft(saved, change = {}) {
  const next = { ...saved, ...change, consent: false }
  if (saved.mode !== next.mode) next.interval = LIMITS[next.mode]?.[2] ?? 0
  if (saved.provider !== next.provider || next.mode === 'off') next.model = ''
  if (next.mode === 'off') next.provider = ''
  return next
}

export function advisorChange(saved, draft, groups) {
  if (draft.revision !== saved.revision) return { error: 'stale' }
  const { mode, provider, model } = draft
  const interval = Number(draft.interval)
  if (!validInterval(mode, interval)) return { error: 'range' }
  if (mode === saved.mode && provider === saved.provider && model === saved.model && interval === saved.interval) return {}
  const body = { mode, provider, model, interval, revision: saved.revision }
  if (mode === 'off') return { body: { ...body, provider: '', model: '' } }
  if (!provider || !model || !groups.some(group => group.id === provider && group.models.some(row => row.id === model))) {
    return { error: 'route' }
  }
  return draft.consent === true ? { body: { ...body, consent: true } } : { error: 'consent' }
}

function failure(error, writing) {
  switch (error?.code) {
    case 'advisor/stale': return 'stale'
    case 'advisor/disabled': return 'disabled'
    case 'advisor/session': return 'session'
    case 'advisor/policy': return 'policy'
    case 'advisor/route': return 'routeLost'
    case 'advisor/catalog': return 'catalogRetry'
    case 'advisor/consent': return 'consent'
    default: return writing ? 'unconfirmed' : 'unavailable'
  }
}

// Share pending writes across the menu and its pane. Keep no session data once
// both have unmounted and the last write has settled. Never replay a failed set.
export function advisorChannel({ sessionId, directory, available, request, active }) {
  let state = LOADING, pending = null
  const consumed = new WeakSet()
  const listeners = new Set()
  const publish = next => {
    state = next
    for (const listener of listeners) listener()
  }
  function cancel() {
    const previous = pending
    pending = null
    previous?.abort()
  }
  function release() {
    if (listeners.size || state.status === 'saving') return
    cancel()
    state = LOADING
    active.delete(channel)
  }
  async function sync(body, draft) {
    if (!listeners.size || pending) return
    if (!available()) { publish({ status: 'error', message: 'session' }); return 'session' }
    const controller = pending = new AbortController()
    // Cancellation also settles a transport that ignored the signal.
    const timer = setTimeout(() => controller.abort(), 20_000)
    const aborted = new Promise((_, reject) => {
      controller.signal.onabort = () => { clearTimeout(timer); reject(controller.signal.reason) }
    })
    const payload = body ? { sessionId, action: 'set', ...body } : { sessionId, action: 'get' }
    publish(body ? { status: 'saving', saved: state.saved } : LOADING)
    try {
      const reply = await Promise.race([aborted, request('/advisor', controller.signal, payload)])
      if (pending !== controller) return
      if (!available() || controller.signal.aborted) throw new Error('Advisor no longer available')
      const saved = readSettings(reply)
      if (body && (saved.mode !== body.mode || saved.provider !== body.provider || saved.model !== body.model ||
          saved.interval !== body.interval)) throw new Error('Advisor update not confirmed')
      publish({ status: 'ready', saved, updated: Boolean(body) })
    } catch (error) {
      if (pending !== controller) return
      const message = failure(error, Boolean(body))
      if (body && message === 'catalogRetry') {
        // The host rejected this before committing. Keep this revision editable,
        // but never reuse the approval attached to the failed operation.
        consumed.add(draft)
        publish({ status: 'ready', saved: state.saved, message, retry: { ...body, consent: false } })
      } else publish({ status: 'error', message })
      return message
    } finally {
      clearTimeout(timer)
      controller.signal.onabort = null
      if (pending === controller) { pending = null; release() }
    }
  }
  const channel = {
    sessionId, directory,
    getSnapshot: () => state,
    subscribe(fn) {
      listeners.add(fn)
      active.add(channel)
      if (listeners.size === 1) void sync()
      return () => { listeners.delete(fn); release() }
    },
    reload: () => sync(),
    save(draft) {
      if (state.status !== 'ready') return
      if (consumed.has(draft)) return 'consent'
      if (!available()) { publish({ status: 'error', message: 'session' }); return 'session' }
      const snapshot = draft.mode === 'off' ? { groups: [] } : directory.store.getSnapshot()
      if (snapshot.status === 'loading' || snapshot.status === 'error' || snapshot.status === 'failed') return 'directoryError'
      const { body, error } = advisorChange(state.saved, draft, snapshot.groups)
      if (body) return sync(body, draft)
      return error
    },
    reset() { cancel(); state = LOADING; release(); void sync() },
    dispose() { cancel(); listeners.clear(); state = LOADING; active.delete(channel) },
  }
  return channel
}

export function installAdvisorPicker({ scope, React, request }) {
  const { slots, locale, sessions, modelDirectories } = scope ?? {}
  const required = [slots?.inject, slots?.register, locale?.register, sessions?.binding ?? sessions?.subagentAddress,
    modelDirectories?.directoryFor, React?.useSyncExternalStore, React?.createElement, request]
  if (required.some(fn => typeof fn !== 'function')) throw new Error('Advisor picker dependencies are unavailable')
  const active = new Set(), channels = new WeakMap(), disposers = []
  let closed = false
  const dispose = () => {
    if (closed) return
    closed = true
    for (const channel of active) channel.dispose()
    for (const remove of disposers.reverse()) {
      try { remove?.() } catch { /* The owning scope may already be gone. */ }
    }
  }
  const inject = sessionId => ({ resolveAdvisor() {
    const resolve = () => {
      try {
        if (closed || !sessionId) return
        // Use the public 0.4 binding. An unbound session is not a verified root.
        const root = sessions.binding ? sessions.binding(sessionId)?.session.getSnapshot().subagent === null
          : sessions.subagentAddress(sessionId) === undefined
        if (root) return modelDirectories.directoryFor(sessionId)
      } catch { /* Closed or unavailable session. */ }
    }
    const directory = resolve()
    if (!directory?.store?.subscribe || !directory.store.getSnapshot) return null
    let channel = channels.get(directory)
    if (!channel || channel.sessionId !== sessionId) {
      channel = advisorChannel({ sessionId, directory, available: () => resolve() === directory, request, active })
      channels.set(directory, channel)
    }
    return channel
  } })
  const { Option, Pane } = advisorViews({ React, key: NS, limits: LIMITS, advisorDraft, advisorChange })
  try {
    disposers.push(locale.register(NS, DICT))
    if (scope.on) disposers.push(scope.on('connection/reset', () => { for (const channel of active) channel.reset() }))
    // A host with just the old options slot must not get a dead menu item.
    disposers.push(slots.inject(PANE, () => slots.inject(OPTIONS, function* () {
      yield slots.register({ name: PANE, key: NS, locale: NS, inject }, Pane)
      yield slots.register({ name: OPTIONS, id: NS, order: 10, locale: NS, inject }, Option)
    })))
  } catch (error) { dispose(); throw error }
  return dispose
}
