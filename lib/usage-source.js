/** The Model List's opt-in Host contract, not a dsh-context internal API. */
import { routeKey } from './visibility-identity.js'
import { boundedOperation } from './async-operation.js'

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const id = (value) => typeof value === 'string' && value.length > 0
const count = (value) => Number.isSafeInteger(value) && value >= 0
const dictionary = () => Object.create(null)

function exactBuckets(rows, from) {
  if (!Array.isArray(rows)) return undefined
  const buckets = dictionary()
  for (const row of rows) {
    if (!record(row)) return undefined
    const { day, provider, model, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = row
    if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < from) return undefined
    const date = new Date(`${day}T00:00:00Z`)
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return undefined
    const tuple = [inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens]
    if (!tuple.every(count)) return undefined
    const route = provider === null && model === null ? 'unknown'
      : id(provider) && id(model) ? routeKey(provider, model) : undefined
    if (route === undefined) return undefined
    const byRoute = buckets[day] ??= dictionary()
    if (Object.hasOwn(byRoute, route)) return undefined
    const total = byRoute['*'] ??= [0, 0, 0, 0]
    for (let i = 0; i < tuple.length; i++) {
      total[i] += tuple[i]
      if (!count(total[i])) return undefined
    }
    byRoute[route] = tuple
  }
  return buckets
}

/** Only one bounded aggregate request per scan, with independent per-session fallback. */
export async function readPreferredUsage({ getSource, persistence, candidates, needsRead, from, timeZone, signal, timeoutMs }) {
  const results = new Map()
  if (typeof getSource !== 'function' || !candidates.length) return results
  try {
    const source = getSource()
    const persistenceIdentity = persistence.identity
    if (typeof persistenceIdentity !== 'symbol' || source?.version !== 1 || typeof source.readSessionUsage !== 'function') return results
    // Filter duplicate listing entries before asking the source to attest a revision.
    const seen = new Map()
    for (const meta of candidates) {
      const { key, revision, eventCount, formatStatus } = meta
      if (!id(key)) continue
      const eligible = !seen.has(key) && !meta.error && needsRead(meta) && id(revision) &&
        (formatStatus === undefined || formatStatus === 'current') && (eventCount === undefined || count(eventCount))
      seen.set(key, eligible ? Object.freeze({ id: key, revision, ...(eventCount === undefined ? {} : { eventCount }) }) : null)
    }
    const sessions = Object.freeze([...seen.values()].filter(Boolean))
    if (!sessions.length) return results
    const result = await boundedOperation(opSignal => source.readSessionUsage(Object.freeze({
      persistenceIdentity, from, timeZone, sessions, signal: opSignal,
    })), { label: 'preferred usage source', signal, timeoutMs })
    signal.throwIfAborted()
    if (result?.version !== 1 || result.persistenceIdentity !== persistenceIdentity || result.from !== from ||
        result.timeZone !== timeZone || !Array.isArray(result.sessions)) return results
    const answered = new Set()
    for (const row of result.sessions) {
      const key = row?.id
      const expected = seen.get(key)
      if (!expected) continue
      if (answered.has(key)) { results.delete(key); continue }
      answered.add(key)
      if (row.revision !== expected.revision || row.complete !== true ||
          (expected.eventCount !== undefined && row.eventCount !== expected.eventCount)) continue
      const buckets = exactBuckets(row.rows, from)
      if (buckets !== undefined) results.set(key, buckets)
    }
    return results
  } catch {
    signal.throwIfAborted()
    return new Map()
  }
}
