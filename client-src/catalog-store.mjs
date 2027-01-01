import { failureText, record, mirror, request } from './catalog-resource.mjs'
export { request } from './catalog-resource.mjs'
export { createVisibility } from './catalog-visibility.mjs'
export { createCatalog } from './catalog-requests.mjs'

/** A separate key space from the composer visibility keys. */
export function overrideIdentity(provider, model) {
  return JSON.stringify([provider, model])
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
  return state?.status === 'ready' && !state.stale && !state.refreshing && state.source === 'host' &&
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
