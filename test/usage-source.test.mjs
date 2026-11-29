import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createUsageLedger } from '../lib/usage-ledger.js'
import { toUsageCsv } from '../lib/export-csv.js'

const stamp = (month, day) => new Date(2026, month - 1, day, 12).getTime()
const now = () => stamp(4, 30)
const row = (day, provider, model, inputTokens) => ({ day, provider, model, inputTokens,
  outputTokens: inputTokens + 1, cacheReadTokens: inputTokens + 2, cacheWriteTokens: inputTokens + 3 })
const alpha = [row('2026-02-11', 'relay', 'old', 1), row('2026-04-04', 'a', 'b/c', 2),
  row('2026-04-28', 'a/b', 'c', 3), row('2026-04-30', 'a/b', 'c', 4)]
const beta = [row('2026-04-30', 'fallback', 'other', 5)]
const spend = row('2026-04-30', 'checker', 'selected', 6)

function setup(t, options = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-source-'))
  const events = new Map([['a', alpha], ['b', beta]])
  const calls = { opens: [], preferred: 0 }
  const persistence = {
    identity: Symbol('sessionPersistence'),
    async list() { return [...events].map(([id, rows]) => ({ header: { id, createdAt: now() },
      revision: `r${rows.length}`, ...(id === 'b' ? { eventCount: rows.length } : {}) })) },
    async open(id) {
      calls.opens.push(id)
      const log = events.get(id).map(({ day, provider, model, ...usage }, seq) => {
        const [y,m,d] = day.split('-').map(Number)
        return { type: 'assistant/message', time: new Date(y,m-1,d,12).getTime(), seq,
          data: { turn: 0, step: seq, usage, message: { source: { kind: 'model', provider, model } } } }
      })
      return { header: { createdAt: now() }, inheritedEventCount: 0,
        async read(offset, length) { return { events: log.slice(offset, offset + length) } }, async close() {} }
    },
  }
  const answer = (req, sessions) => ({ version: 1, from: req.from, timeZone: req.timeZone,
    persistenceIdentity: persistence.identity, sessions })
  const reply = (session, overrides) => ({ ...session, rows: events.get(session.id), complete: true, ...overrides })
  let implementation = (req) => answer(req, req.sessions.filter(s => s.id === 'a').map(s => reply(s)))
  const source = { version: 1, readSessionUsage(req) {
    calls.preferred++
    assert.equal(req.persistenceIdentity, persistence.identity)
    assert.equal(req.from, '2025-02-28')
    assert.equal(req.timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone)
    assert.ok(req.signal instanceof AbortSignal)
    return implementation(req)
  } }
  let configured = source
  const ledger = createUsageLedger({ home, now, sessionPersistence: persistence,
    logger: { warn() {} }, getPreferredUsageSource: () => configured, ...options })
  t.after(async () => { await ledger.dispose(); fs.rmSync(home, { recursive: true, force: true }) })
  return { ledger, calls, events, source, answer, reply,
    configure(next) { configured = next }, implement(next) { implementation = next } }
}

test('preferred per-session usage skips raw reads and preserves all ranges, day/route data, checker spend and CSV', async t => {
  const fast = setup(t), slow = setup(t, { getPreferredUsageSource: undefined })
  for (const x of [fast, slow]) x.ledger.notePluginUsage({ ...spend, time: now(), usage: spend })
  await fast.ledger.rescan(); await slow.ledger.rescan()
  assert.deepEqual(fast.calls, { opens: ['b'], preferred: 1 })
  const snapshot = fast.ledger.read(), reference = slow.ledger.read()
  assert.deepEqual(snapshot, reference)
  assert.deepEqual(snapshot.ranges, { today: [15,18,21,24], week: [18,22,26,30], month: [20,25,30,35], total: [21,27,33,39] })
  const csv = toUsageCsv(await fast.ledger.readForExport())
  assert.equal(csv, toUsageCsv(await slow.ledger.readForExport()))
  assert.match(csv, /,a,b\/c,,2,3,4,5\r\n/)
  assert.match(csv, /,a\/b,c,,7,9,11,13\r\n/)
  assert.match(csv, /2026-02-11,1,2,3,4\r\n/)
  assert.deepEqual(fast.calls, { opens: ['b'], preferred: 2 })

  fast.events.set('a', [...alpha, row('2026-04-30', 'a/b', 'c', 7)]) // duplicate day/route is not a valid aggregate
  assert.deepEqual((await fast.ledger.readForExport()).ranges.total, [28,35,42,49])
  assert.deepEqual(fast.calls.opens, ['b','a'])
  fast.configure(undefined)
  await fast.ledger.rescan({ force: true }); assert.deepEqual(fast.calls.opens, ['b','a','a','b'])
  assert.deepEqual(fast.ledger.read().ranges.total, [28,35,42,49])
})

for (const failure of ['stale revision', 'stale count', 'incomplete', 'duplicate session', 'duplicate row', 'missing cache-write',
  'fractional', 'impossible day', 'wrong time zone', 'wrong persistence', 'unknown version', 'throws', 'removed']) {
  test(`falls back without loss or duplication: ${failure}`, async t => {
    const x = setup(t)
    if (failure === 'removed') { await x.ledger.rescan(); x.calls.opens.length = 0; x.configure(undefined) }
    else if (failure === 'unknown version') x.configure({ ...x.source, version: 2 })
    else x.implement(req => {
      if (failure === 'throws') throw Error('private backend exception')
      const a = x.reply(req.sessions[0]), b = x.reply(req.sessions[1]), sessions = [a, b]
      const result = x.answer(req, sessions)
      if (failure === 'stale revision') a.revision = 'stale'
      if (failure === 'stale count') b.eventCount--
      if (failure === 'incomplete') a.complete = false
      if (failure === 'duplicate session') sessions.push(a)
      if (failure === 'duplicate row') a.rows = [a.rows[0], a.rows[0]]
      if (failure === 'missing cache-write') a.rows = [{ ...a.rows[0], cacheWriteTokens: undefined }]
      if (failure === 'fractional') a.rows = [{ ...a.rows[0], inputTokens: 1.5 }]
      if (failure === 'impossible day') a.rows = [{ ...a.rows[0], day: '2026-02-31' }]
      if (failure === 'wrong time zone') result.timeZone = 'not the host zone'
      if (failure === 'wrong persistence') result.persistenceIdentity = Symbol('another')
      return result
    })
    await x.ledger.rescan()
    assert.deepEqual(x.ledger.read().ranges.total, [15,20,25,30])
    assert.equal(x.ledger.read().error, undefined)
    assert.ok(x.calls.opens.includes(failure === 'stale count' ? 'b' : 'a'))
  })
}

test('uncooperative optional service is bounded and late totals cannot be applied', async t => {
  const x = setup(t, { ioTimeoutMs: 40 })
  const wait = Promise.withResolvers(); let request
  x.implement(req => { request = req; return wait.promise })
  await x.ledger.rescan()
  assert.equal(request.signal.aborted, true)
  assert.deepEqual(x.calls.opens, ['a','b'])
  wait.resolve(x.answer(request, [x.reply(request.sessions[0], { rows: [] })]))
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(x.ledger.read().ranges.total, [15,20,25,30])
})
