import { readPreferences, checkedPreferences } from './selection-preferences.mjs'
import { API } from './constants.mjs'
import { hiddenIndex } from './visibility-codec.mjs'
import { clientTrace, tracedFetch } from './diagnostic-events.mjs'
import { normalizeFeatureManifest } from './feature-groups.mjs'

/** A separate key space from the composer visibility keys. */
export function overrideIdentity(provider, model) {
  return JSON.stringify([provider, model])
}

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
function mirror({ name, initial, read, cadence, warnOnLost, timeoutMs = 25_000 }) {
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
    if (disposed || writer) return Promise.resolve()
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
      publish({ ...state, status: 'error', refreshing: false, error: failureText(error) })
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
  const invalidate = ({ fresh = false, reset = false } = {}) => {
    if (disposed) return Promise.resolve()
    dirty = Math.max(dirty, reader?.priority ?? 0, fresh ? 1 : 0)
    dropReader()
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
    dropReader()
    const job = { controller: new AbortController(), action }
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
      publish({ error: null, ...next, pending: false, refreshing: false })
      clientTrace(name, action + '.settled', { enabled: value?.enabled, written: value?.counts?.written, runId: value?.state?.runId })
      return value
    } catch (error) {
      if (writer === job) {
        const next = onError?.(error) ?? state
        publish({ ...next, pending: false, refreshing: false })
        clientTrace(name, action + '.not-confirmed', { status: error.status })
      }
      throw error
    } finally {
      signal?.removeEventListener('abort', abort)
      if (writer === job) {
        writer = null
        if (dirty >= 0) void scheduleRead()
      }
      rearm()
    }
  }
  return {
    getSnapshot: () => state, load, invalidate, mutate,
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

/** The Host is the sole authority for both settings and composer visibility. */
export function createVisibility(options) {
  const initial = { status: 'idle', value: null, instance: null, revision: null, writable: false,
    pending: false, refreshing: false, error: null }
  const decode = (value) => {
    if (typeof value.instance !== 'string' || !value.instance || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
        typeof value.writable !== 'boolean' || !Array.isArray(value.hidden) || !value.hidden.every(k => typeof k === 'string')) {
      throw new Error('Malformed visibility snapshot.')
    }
    return { status: 'ready', instance: value.instance, revision: value.revision, writable: value.writable,
      value: { hidden: [...value.hidden], preferences: readPreferences(value.preferences) } }
  }
  const store = mirror({ name: 'visibility', initial, timeoutMs: options?.timeoutMs,
    cadence: state => state.status === 'error' ? (options?.retryMs ?? 5000) : 0,
    read: async (signal) => decode(await request('/visibility', signal)) })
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
        current.epoch !== displayed.epoch || current.instance !== displayed.instance || current.revision !== displayed.revision || !routes.length) return false
    const { instance, revision: expectedRevision } = current
    const owned = routes.map(({ provider, model, kind, name }) => ({ provider, model,
      ...(typeof kind === 'string' ? { kind } : {}), ...(typeof name === 'string' ? { name } : {}) }))
    try {
      await store.mutate('save', (signal) => request('/visibility', signal, { instance, expectedRevision, visible, routes: owned }), (value) => {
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

export function createCatalog(ctx, options) {
  const initial = { status: 'idle', groups: [], failures: [], providers: [], syncProviders: [], learned: null, features: [], error: null, detailsError: null, source: null, generatedAt: 0 }
  const timeoutMs = options?.timeoutMs ?? 90_000
  const primaryBudgetMs = Math.max(1, Math.floor(timeoutMs * 0.8))
  // A fast Host needs just one request. Only slow cold reads start the native projection.
  const store = mirror({ name: 'catalog', initial, timeoutMs,
    read: async (signal, priority, stage) => {
      let native, early, finished = false
      const namespace = name => ctx.get ? ctx.get('remote:' + name) : ctx.remote?.[name]
      const models = namespace('models')
      const session = typeof models?.catalog === 'function' ? undefined : namespace('session')
      const nativeCatalog = async () => {
        let response
        if (typeof models?.catalog === 'function') {
          // The RPC is now a picker view. Prefer its unprojected management
          // counterpart; only a previous Host does not have this endpoint.
          try { return await request('/visibility/catalog', signal) }
          catch (error) {
            if (error.status !== 404 || signal.aborted) throw error
            response = await models.catalog()
          }
        } else response = await session?.modelCatalog?.()
        if (response?.ok !== true) throw new Error(failureText(response?.error?.message ?? 'Catalog unavailable.'))
        return response.value ?? {}
      }
      const fallback = () => native ??= Promise.resolve().then(async () => {
        const value = await nativeCatalog()
        const groups = Array.isArray(value.groups) ? value.groups.map(group => ({ ...group,
          models: Array.isArray(group.models) ? group.models.map(model => model.reasoning?.efforts?.length
            ? { ...model, requestReasoning: model.reasoning } : model) : [] })) : []
        return { groups, failures: Array.isArray(value.failures) ? value.failures : [], features: normalizeFeatureManifest(value.features), source: 'catalog' }
      })
      if (!priority && (typeof models?.catalog === 'function' || typeof session?.modelCatalog === 'function') && !store.getSnapshot().groups.length) {
        early = setTimeout(() => {
          if (!signal.aborted && !finished) void fallback().then(next => {
            if (!finished && !signal.aborted && next.groups.length) stage(next)
          }, () => { native = undefined })
        }, options?.quickDelayMs ?? 180)
      }
      const primary = new AbortController()
      const cancelPrimary = () => primary.abort(signal.reason)
      signal.addEventListener('abort', cancelPrimary, { once: true })
      try {
        signal.throwIfAborted()
        const query = priority === 2 ? '?fresh=1&reload=1' : priority === 1 ? '?fresh=1' : ''
        const value = await bounded(primary, primaryBudgetMs, local => request('/models' + query, local))
        if (!Array.isArray(value.groups)) throw new Error('Malformed capability catalog.')
        return { groups: value.groups, failures: Array.isArray(value.failures) ? value.failures : [],
          providers: Array.isArray(value.providers) ? value.providers : [], learned: record(value.learned) ? value.learned : null,
          syncProviders: Array.isArray(value.syncProviders) ? value.syncProviders.filter(p => typeof p?.id === 'string' && p.id && typeof p.name === 'string') : null,
          features: normalizeFeatureManifest(value.features), source: 'host', generatedAt: Number.isFinite(value.generatedAt) ? value.generatedAt : 0 }
      } catch (error) {
        signal.throwIfAborted()
        // Preserve the original failure as the detail while the official
        // catalog fills the list, provided this connection is still current.
        return { ...await fallback(), detailsError: failureText(error) }
      } finally {
        finished = true
        clearTimeout(early)
        signal.removeEventListener('abort', cancelPrimary)
      }
    },
  })
  return { ...store, refresh: () => store.load({ fresh: true }), reload: () => store.load({ reload: true }),
    async syncProvider(provider, signal) {
      const state = store.getSnapshot()
      if (state.source !== 'host' || !state.syncProviders?.some(row => row.id === provider)) throw new Error('Provider unavailable.')
      const { added, removed, kept } = await store.mutate('sync-provider', local => request('/sync-provider', local, { provider }), null, null, signal)
      if (![added, removed, kept].every(n => Number.isSafeInteger(n) && n >= 0) || !(added || kept)) throw new Error('Malformed provider sync receipt.')
      return { added, removed, kept }
    },
    afterChange: ({ fresh = true } = {}) => store.load({ fresh, supersede: true }) }
}

export function createOverrides(options) {
  const initial = { status: 'idle', entries: [], revisions: null, available: null, error: null, pending: false, refreshing: false }
  const unavailable = { ...initial, status: 'ready', available: false }
  const readyState = (value) => {
    if (!Array.isArray(value?.overrides)) throw new Error('Malformed override list.')
    if (!Array.isArray(value.revisions)) return unavailable
    const revisions = new Map()
    for (const item of value.revisions) {
      if (typeof item?.provider !== 'string' || typeof item.model !== 'string' ||
          typeof item.revision !== 'string' || item.revision === '') throw new Error('Malformed override revisions.')
      const key = overrideIdentity(item.provider, item.model)
      if (revisions.has(key)) throw new Error('Duplicate override revision.')
      revisions.set(key, item.revision)
    }
    if (value.overrides.length !== revisions.size || value.overrides.some((entry) =>
      !revisions.has(overrideIdentity(entry?.provider, entry?.model)))) throw new Error('Missing override revision.')
    return { ...unavailable, available: true, entries: value.overrides, revisions }
  }
  const store = mirror({ name: 'overrides', initial, timeoutMs: options?.timeoutMs,
    read: async (signal) => {
      try { return readyState(await request('/overrides', signal)) } catch (error) {
        if (error.status === 404) return unavailable
        throw error
      }
    },
  })
  const write = async (payload, expectedRevision) => {
    const state = store.getSnapshot()
    if (state.status !== 'ready' || !state.available || state.pending) throw new Error('Override list is not ready.')
    if ((state.revisions.get(overrideIdentity(payload.provider, payload.model)) ?? null) !== expectedRevision) {
      throw Object.assign(new Error('Override changed.'), { status: 409 })
    }
    return store.mutate(payload.remove ? 'remove' : 'save', (signal) => request('/overrides', signal, { ...payload, expectedRevision }),
      (value) => value.localReadUnavailable === true && typeof value.provider?.written === 'boolean'
        ? { ...state, status: 'error', error: 'overrides/read-after-save' } : readyState(value),
      (error) => error.status === 404 ? unavailable : { ...state, status: 'error', error: failureText(error) })
  }
  return { ...store,
    // A selector can stay mounted between editor visits. Still refresh the
    // editor’s revisions on entry (load coalesces any in-flight first read).
    subscribe(fn, { selector = false } = {}) {
      const stop = store.subscribe(fn)
      if (!selector) void store.load()
      return stop
    },
    save: write, remove: (provider, model, revision) => write({ remove: true, provider, model }, revision),
  }
}

const emptySnapshot = () => ({ status: 'idle', snapshot: null, error: null, pending: false })
const snapshotOf = (value) => ({ status: 'ready', snapshot: value })

export function createSubagentDescriptionsApi(options) {
  const initial = emptySnapshot()
  const path = '/subagent-descriptions'
  const isRevision = value => Number.isSafeInteger(value) && value >= 0
  const changed = () => Object.assign(new Error('The subagent settings changed.'), { status: 409 })
  const decode = value => {
    if (typeof value.instance !== 'string' || !value.instance || !isRevision(value.revision) ||
        (value.nativeRevision !== null && !isRevision(value.nativeRevision)) || !Array.isArray(value.routes) ||
        !['writable', 'enabled', 'nativeAvailable', 'nativeEnabled'].every(key => typeof value[key] === 'boolean') ||
        (value.nativeAvailable && (value.nativeRevision === null || value.nativeEnabled && !value.routes.length)) ||
        (!value.nativeAvailable && (value.routes.length || value.nativeEnabled || value.nativeWritable)) ||
        (Object.hasOwn(value, 'nativeWritable') && typeof value.nativeWritable !== 'boolean') ||
        (Object.hasOwn(value, 'injectIntoPrompt') && typeof value.injectIntoPrompt !== 'boolean')) {
      throw new Error('Malformed subagent settings.')
    }
    const retained = value.retained ?? []
    if (!Array.isArray(retained)) throw new Error('Malformed retained notes.')
    const ids = new Set()
    for (const route of [...value.routes, ...retained]) {
      if (typeof route?.provider !== 'string' || !route.provider || typeof route.model !== 'string' || !route.model ||
          typeof route.description !== 'string') throw new Error('Malformed subagent model.')
      const id = overrideIdentity(route.provider, route.model)
      if (ids.has(id)) throw new Error('Duplicate subagent model.')
      ids.add(id)
    }
    return snapshotOf({ ...value, retained })
  }
  const store = mirror({ name: 'subagent-descriptions', initial, timeoutMs: options?.timeoutMs,
    warnOnLost: action => action === 'save', read: async signal => decode(await request(path, signal)) })

  return { ...store, async save(patch, displayed) {
    const state = store.getSnapshot()
    const current = state.snapshot
    if (state.epoch !== displayed?.epoch || !current || current.instance !== displayed.snapshot?.instance ||
        current.revision !== displayed.snapshot?.revision || current.nativeRevision !== displayed.snapshot?.nativeRevision) throw changed()
    if (state.status !== 'ready' || state.refreshing || state.pending || !current.writable) throw new Error('Subagent settings are not ready.')
    const { instance, revision: expectedRevision, nativeRevision: expectedNativeRevision } = current
    const id = row => overrideIdentity(row.provider, row.model)
    const changesModels = Boolean(patch.add?.length || patch.remove?.length)
    if (changesModels && !current.nativeWritable) throw changed()
    const selected = new Set(current.routes.map(id))
    for (const row of patch.remove ?? []) if (!selected.delete(id(row))) throw changed()
    for (const row of patch.add ?? []) {
      if (selected.has(id(row))) throw changed()
      selected.add(id(row))
    }
    const order = [...selected]
    const notes = new Map([...current.routes, ...current.retained].filter(row => row.description).map(row => [id(row), row.description]))
    for (const row of patch.edits ?? []) {
      if (row.description) notes.set(id(row), row.description)
      else notes.delete(id(row))
    }
    const payload = { ...patch, instance, expectedRevision, expectedNativeRevision }
    try {
      return await store.mutate('save', signal => request(path, signal, payload), value => {
        const next = decode(value)
        // Require an exact receipt for the whole allowlist, including retained
        // notes. A route-only save may leave the plugin revision unchanged.
        if (value.instance !== instance || value.revision < expectedRevision ||
            (changesModels ? !(value.nativeRevision > expectedNativeRevision) : value.nativeRevision !== expectedNativeRevision) ||
            value.nativeAvailable !== current.nativeAvailable || value.nativeEnabled !== (current.nativeEnabled && selected.size > 0) ||
            value.enabled !== (patch.enabled ?? current.enabled) || value.injectIntoPrompt !== (patch.injectIntoPrompt ?? current.injectIntoPrompt) ||
            value.routes.length !== order.length || value.routes.some((row, index) => id(row) !== order[index]) ||
            next.snapshot.retained.length !== [...notes.keys()].filter(key => !selected.has(key)).length ||
            [...value.routes, ...next.snapshot.retained].some(row => row.description !== (notes.get(id(row)) ?? ''))) {
          throw new Error('Unconfirmed subagent settings receipt.')
        }
        return next
      }, error => ({ ...store.getSnapshot(), status: 'error', error: failureText(error) }))
    } catch (error) {
      if (store.getSnapshot().epoch === state.epoch) {
        void store.invalidate({ reset: error?.code === 'subagent-descriptions/instance' })
      }
      throw error
    }
  } }
}

export function createCommandModeApi() {
  const path = '/command-mode'
  const decode = value => {
    if (typeof value.instance !== 'string' || !value.instance || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
      typeof value.enabled !== 'boolean' || typeof value.writable !== 'boolean') throw new Error('Malformed command mode settings.')
    return snapshotOf(value)
  }
  const store = mirror({ name: 'command-mode', initial: emptySnapshot(), warnOnLost: () => true,
    read: async signal => decode(await request(path, signal)) })

  return { ...store, async save(enabled, displayed) {
    const state = store.getSnapshot()
    const current = state.snapshot
    if (state.status !== 'ready' || state.pending || state.refreshing || !current?.writable) return false
    if (typeof enabled !== 'boolean' || state.epoch !== displayed?.epoch || current.instance !== displayed.snapshot?.instance ||
        current.revision !== displayed.snapshot?.revision) return false
    const { instance, revision: expectedRevision } = current
    try {
      await store.mutate('save', signal => request(path, signal, { instance, expectedRevision, enabled }), value => {
        const next = decode(value)
        if (value.instance !== instance || value.revision < expectedRevision || value.enabled !== enabled) {
          throw new Error('Unconfirmed command mode settings receipt.')
        }
        return next
      }, error => ({ ...store.getSnapshot(), error: failureText(error) }))
      return true
    } catch (error) {
      if (store.getSnapshot().epoch === state.epoch) {
        await store.invalidate({ reset: error?.code === 'command-mode/instance' })
      }
      return false
    }
  } }
}

function verifyValue(value) {
  if (!record(value?.state)) throw new Error('Malformed verification snapshot.')
  return snapshotOf(value)
}

export function createVerifyApi(options) {
  const store = mirror({ name: 'verify', initial: emptySnapshot(), timeoutMs: options?.timeoutMs,
    read: async (signal) => verifyValue(await request('/verify', signal)),
    cadence: ({ snapshot }) => snapshot?.state?.running || snapshot?.state?.pendingWrite ? 2_000 : 60_000,
  })
  const post = (action, payload) => store.mutate(action, (signal) => request('/verify', signal, payload), (value) => {
    const next = verifyValue(value)
    const { runId, running, phase } = value.state
    if (typeof running !== 'boolean' || typeof runId !== 'string' || !runId ||
        (action === 'start' && value.accepted !== true) ||
        (action === 'cancel' && (runId !== payload.runId || phase !== 'cancelled'))) {
      throw new Error('Unconfirmed verification receipt.')
    }
    return next
  },
    (error) => ({ ...store.getSnapshot(), status: 'error', error: failureText(error) })).catch((error) => {
    // Timeout does not mean the Host rejected the write. Refresh observed state; never replay a start/cancel.
    if (error?.name !== 'AbortError') void store.invalidate()
    throw error
  })
  const bulk = createBulkEffortsApi(options)
  return { ...store, bulk, start: (payload) => post('start', payload),
    cancel(runId) {
      const current = store.getSnapshot().snapshot?.state?.runId
      // Do not silently substitute the latest ID: the user clicked *their* displayed run.
      if (typeof runId !== 'string' || !runId || current !== runId) return Promise.reject(Object.assign(new Error('The verification run changed.'), { status: 409 }))
      return post('cancel', { cancel: true, runId })
    },
    dispose() { store.dispose(); bulk.dispose() },
  }
}

export function catalogAdvertisesBulk(state) {
  return state?.status === 'ready' && state.source === 'host' &&
    Array.isArray(state.learned?.features) && state.learned.features.includes('bulkEfforts')
}

export function createBulkEffortsApi(options) {
  const outcomes = ['pending', 'written', 'skipped', 'failed']
  const scanRows = (rows) => {
    if (!Array.isArray(rows)) return null
    const keys = new Set(), counts = { pending: 0, written: 0, skipped: 0, failed: 0 }
    for (const row of rows) {
      if (!record(row) || !outcomes.includes(row.status) || typeof row.provider !== 'string' || !row.provider ||
          typeof row.model !== 'string' || !row.model) return null
      const key = overrideIdentity(row.provider, row.model)
      if (keys.has(key)) return null
      keys.add(key); counts[row.status]++
    }
    return counts
  }
  const valueOf = (value) => {
    if (typeof value?.enabled !== 'boolean' || typeof value.running !== 'boolean') throw new Error('Malformed bulk-effort status.')
    const counts = scanRows(value.rows)
    if (!counts || !record(value.counts) || !outcomes.every(k => value.counts[k] === counts[k])) {
      throw Object.assign(new Error('Incomplete bulk capability receipt.'), { code: 'bulk/receipt' })
    }
    return { ...snapshotOf(value), available: true, mayBeEnabled: false }
  }
  const store = mirror({ name: 'bulk-efforts', initial: { ...emptySnapshot(), available: null, mayBeEnabled: false },
    timeoutMs: options?.timeoutMs, warnOnLost: () => true,
    read: async (signal) => {
      try { return valueOf(await request('/bulk-efforts', signal)) } catch (error) {
        // Older Hosts lack this endpoint. Keep the last known switch state if
        // the same Host's endpoint disappears after a successful read.
        if (error.status === 404 && store.getSnapshot().available !== true) return { available: false }
        throw error
      }
    },
    cadence: (state) => state.available === false ? 0 : state.snapshot?.running ? 2_000 : state.snapshot?.enabled || state.mayBeEnabled ? 10_000 : 60_000,
  })
  const requireEnable = () => {
    const { status, snapshot, mayBeEnabled } = store.getSnapshot()
    if (!options?.canEnableBulk?.() || status !== 'ready' || snapshot?.enabled !== false || snapshot.running || mayBeEnabled) {
      throw new Error('Bulk capability filling is not available.')
    }
  }
  const change = (action, fields) => store.mutate(action, (signal) => request('/bulk-efforts', signal, { ...fields, action }),
    valueOf, (error) => {
      const state = store.getSnapshot()
      // Transport failures and incomplete receipts leave the enable outcome unknown.
      const mayBeEnabled = state.mayBeEnabled || (action === 'enable' && ![400, 404, 409].includes(error.status))
      return { ...state, status: 'error', error: failureText(error), mayBeEnabled }
    })
  return { ...store,
    async enable(options) {
      requireEnable()
      return change('enable', options && (options.preview || options.overwrite)
        ? { preview: options.preview === true, overwrite: options.overwrite === true } : {})
    },
    async applyPreview({ previewId, rows }) {
      if (!previewId || store.getSnapshot().snapshot?.previewId !== previewId || !Array.isArray(rows)) throw new Error('Preview changed.')
      return change('applyPreview', { previewId, rows })
    },
    async cancelPreview({ previewId }) {
      if (!previewId || store.getSnapshot().snapshot?.previewId !== previewId) throw new Error('Preview changed.')
      return change('cancelPreview', { previewId })
    },
    async disable() {
      const state = store.getSnapshot()
      if (state.snapshot?.enabled !== true && !state.mayBeEnabled) throw new Error('Bulk capability filling is not known to be on.')
      return change('disable')
    },
  }
}
