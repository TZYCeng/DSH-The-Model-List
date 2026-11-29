# Optional usage source

The Model List can use an already-computed per-session aggregate supplied by a Host plugin. It still enumerates sessions through the public `sessionPersistence.list()` API. An accepted aggregate replaces that session's replay for the refresh, so its log does not have to be opened. An absent, incompatible, stale, incomplete, or slow source falls back to the existing session ledger. No source is required, and no browser route, third-party package import, or network request is made for this integration.

## Installed dsh-context compatibility

Verified on DSH `0.2.2-rc.5` with `dsh-context` `0.88.0`. That release has no public Host aggregate service. Its package export and Host Inspect expose no such provider. It does declare public per-session projections, but they do not match this report's accounting:

- `contextActivity` groups by step-start day, consumes `assistant/message` usage (not usage from failed `assistant/attempt` events), and keeps at most 400 activity days. Its day/route costs use the current request header's route and do not supply the original event data needed to recover route or settlement-day differences. The Model List uses settlement days, includes attempt usage under its replacement/retry rules, and has a 14-month retention window.
- `contextTimeline` has session cost totals and a bounded request window, not the complete event-day/route/four-counter history needed for the report and CSV. `contextHeaders` carries request headers, not settled usage.
- DSH's public `sessionProjectionCache.cachedSnapshot()` is a potentially stale listing view. The installed JSONL `sessionPersistence.list()` and `stat()` do not report a logical event count that would let us compare a listed revision with a projection watermark, and a fresh watermark would not fix the counter differences. The Context Insights page's internal routes are not integration interfaces and are not called.

**Installing dsh-context 0.88.0 does not enable the fast path.** A future compatible release or a separate trusted Host provider may opt in to the contract below. Until then, the existing cached and paged ledger remains in use.

## Host contract v1

Opt in by publishing a Cordis Host service named `modelListUsageSource` with `version: 1` and the following single method. This is The Model List's contract, not an API shipped by dsh-context.

```ts
type SessionRevision = {
  id: string
  revision: string // opaque token from sessionPersistence.list(), not a seq
  eventCount?: number
}

type UsageRow = {
  day: string // local calendar YYYY-MM-DD in the requested zone
  provider: string | null
  model: string | null
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

interface ModelListUsageSourceV1 {
  version: 1
  readSessionUsage(request: {
    persistenceIdentity: symbol
    from: string // inclusive lower day bound
    timeZone: string
    sessions: readonly Readonly<SessionRevision>[]
    signal: AbortSignal
  }): Promise<{
    version: 1
    persistenceIdentity: symbol
    from: string
    timeZone: string
    sessions: Array<SessionRevision & { complete: true; rows: UsageRow[] }>
  } | undefined>
}
```

Only answer for the same mounted `ctx.sessionPersistence.identity`; return the provider's actual identity and the requested bounds. Return a session only when its rows are known complete for that **exact storage revision** and cover all days on or after `from`. Carry its event count when the request supplies one. Do not echo a revision simply because the session ID, a file modification time, or a projected watermark looks similar. Omit any unavailable session rather than opening its log solely to satisfy this call; the consumer will do its normal bounded fallback. An empty `rows` array is an affirmative statement that there was no qualifying usage. Observe `signal`; the consumer waits at most one second before falling back.

For each session, match the durable ledger's accounting: exclude the fork-inherited prefix; use the last per-event usage sample (explicit assistant-message usage takes precedence over stream chunks); replace successive samples in the same turn and step unless separated by a retry; preserve the first sample's day for identical usage even if later attribution improves. Use the settlement event's local day (or the creation day if no valid event time), the exact historical route from message/request context, and two `null` route fields for an unresolved route. Include one row per day and route, with four nonnegative safe integer counters. Insert zeros for provider-omitted cache counters, but do not manufacture counts for a metric that the aggregate cannot recover. Return no global totals or checker spend. Checker spend is tracked separately and added exactly once by the ledger.

The consumer uses the same rows to produce today, Monday-to-today week, current calendar month, retained total, per-day values, current-month per-route values, and CSV. An aggregate is not used on an explicit internal forced replay or on the disk-only fallback. Previously accepted totals remain the last known result if both sources fail; the existing incomplete-scan warning still applies.
