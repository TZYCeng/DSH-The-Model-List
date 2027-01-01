/** A reconnect can publish before React unmounts the previous settings view. */
export function updatePacksForEpoch(catalog, epoch, optional, rows) {
  if (catalog.getSnapshot().epoch === epoch) optional.update(rows)
}

/** A stale directory may still be browsed, but never used to select write targets. */
export function directoryWritable(state) {
  return state.status === 'ready' && state.stale !== true && !state.pending && !state.refreshing
}

export function visibilityWritable(snapshot) {
  return snapshot.status === 'ready' && snapshot.writable && !snapshot.refreshing && !snapshot.pending
}

export function canSetVisibility(state, snapshot, preferences) {
  return directoryWritable(state) && preferences.takeover !== false && visibilityWritable(snapshot)
}

/** Ignore sort changes, not changed kind/name (which can affect default visibility). */
export function sameVisibilityTargets(previous, current) {
  if (previous.length !== current.length) return false
  const identity = route => JSON.stringify([route.provider, route.model])
  const remaining = new Map(current.map(route => [identity(route), route]))
  if (remaining.size !== current.length) return false
  for (const route of previous) {
    const key = identity(route)
    const match = remaining.get(key)
    if (!match || match.kind !== route.kind || match.name !== route.name) return false
    remaining.delete(key)
  }
  return true
}

/** Synchronous gate for repeat clicks before React commits the disabled state. */
export async function runDirectoryWrite(lock, epoch, store, work, setOperation, setError, failure) {
  const current = () => epoch === store.getSnapshot().epoch
  if (!current() || lock.current?.epoch === epoch) return
  const job = { epoch }
  lock.current = job
  setOperation(job)
  setError(null)
  try {
    if (await work() === true) return
  } catch {
    // Report only the localized message, never transport details.
  } finally {
    if (lock.current === job) {
      lock.current = null
      setOperation(null)
    }
  }
  if (current()) setError({ epoch, message: failure })
}
