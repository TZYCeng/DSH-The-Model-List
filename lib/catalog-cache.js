/** One catalog generation. Only complete snapshots are eligible for reuse. */
export function createCatalogCache({ load, now, ttlMs, previous }) {
  let snapshot = previous?.snapshot
  let stale = previous?.stale ?? false
  let savedAt = -Infinity
  let pending = null

  const peek = () => {
    if (!snapshot || pending) return null
    const age = now() - savedAt
    return age >= 0 && age < ttlMs ? snapshot : null
  }

  const read = (fresh, signal) => {
    if (signal.aborted) return Promise.reject(signal.reason)
    if (pending) return pending
    if (!fresh) {
      const hit = peek()
      if (hit) return Promise.resolve(hit)
    }

    // Retain the last success for display, not for writes or subsequent hits.
    savedAt = -Infinity
    const run = load(fresh, signal).then(value => {
      signal.throwIfAborted()
      stale = value.stale === true
      if (stale) {
        // Never hide the current failure behind the previous diagnostics.
        return snapshot ? { ...snapshot, failures: value.failures, stale: true } : value
      }
      snapshot = value
      savedAt = now()
      return value
    }, error => {
      if (!signal.aborted) stale = true
      throw error
    }).finally(() => { if (pending === run) pending = null })
    pending = run
    return run
  }

  return { read, peek, current: () => pending, isStale: () => stale, previous: () => ({ snapshot, stale }) }
}
