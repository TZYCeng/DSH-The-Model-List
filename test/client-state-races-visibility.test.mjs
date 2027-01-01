import assert from 'node:assert/strict'
import test from 'node:test'
import { editHiddenRoutes, hiddenIndex, routeFields, routeKey } from '../client-src/visibility-codec.mjs'
import { createVisibility } from '../client-src/catalog-store.mjs'
import { hiddenSetOf, keyOf } from '../client-src/format.mjs'
import { patchDirectoryStore } from '../client-src/composer-filter.mjs'
import { toModelListCsv } from '../lib/export-csv.js'

const route = (provider, model) => ({ provider, model })
const left = route('a/b', 'c'), right = route('a', 'b/c'), other = route('other', 'm')
const routes = [left, right, other]
const groups = routes.map(({ provider: id, model }) => ({ id, models: [{ id: model }] }))
const states = list => routes.map(({ provider, model }) => hiddenSetOf({ value: { hidden: list } }).has(keyOf(provider, model)))

test('simple keys are unchanged; exact route tags are injective and disjoint from every old key', () => {
  assert.equal(keyOf('relay', 'm'), 'relay/m')
  const cases = [...routes, route('a%', '/b,c'), route('a%2F', 'b/c'), route('a/', 'b%2Fc'),
    route('mv2:hide:["a","b"]', '../x%2f'), route('\ud800', 'path/name'), route('p\0x', 'm\n/"'), route('p', 'a//b')]
  const keys = cases.map(({ provider, model }) => routeKey(provider, model))
  assert.equal(new Set(keys).size, cases.length)
  for (const [i, r] of cases.entries()) {
    assert.deepEqual(routeFields(keys[i]), [r.provider, r.model]);
    if ([r.provider, r.model].some(x => x.includes('/'))) assert.equal(keys[i].includes('/'), false)
  }
  assert.equal(routeFields('a/b/c'), null, 'ambiguous legacy route keys must not be split')
})

test('old slash blankets hide every ambiguous candidate while preserving current selection metadata', () => {
  const old = ['gone/m', 'a/b/c', 'future-metadata']
  assert.deepEqual(states(old), [true, true, false])
  const partial = editHiddenRoutes(old, [left], true) // only one of the routes was even present in this editor
  assert.deepEqual(states(partial), [false, true, false])
  assert.ok(partial.includes('a/b/c') && partial.includes('gone/m') && partial.includes('future-metadata'))
  assert.deepEqual(old, ['gone/m', 'a/b/c', 'future-metadata'])
  let hidden = old
  const form = { getSnapshot: () => ({ value: { hidden } }) }
  const store = { getSnapshot: () => base }; let base = { groups, current: left }
  const record = patchDirectoryStore(store, form)
  const ids = () => store.getSnapshot().groups.flatMap(g => g.models.map(m => [g.id,m.id]))
  assert.deepEqual(ids(), [['other','m']])
  assert.equal(store.getSnapshot().current, left)
  base = { ...base, current: right }; assert.deepEqual(ids(), [['other','m']])
  assert.equal(store.getSnapshot().current, right)
  hidden = partial; base = { ...base, current: null }; assert.deepEqual(ids(), [['a/b','c'],['other','m']])
  assert.deepEqual(toModelListCsv({ groups }, { hidden }).trim().split('\r\n').slice(1).map(row => row.split(',')[2]), ['0','1','0'])
  record.restore(); assert.equal(store.getSnapshot(), base)
  // The legacy shadow is safe to remove when EVERY possible split was explicitly shown.
  assert.deepEqual(editHiddenRoutes(partial, [right], true), ['gone/m', 'future-metadata'])
})

test('a new exact hidden route writes an old-client shadow; stale metadata cannot resurrect another route', () => {
  let list = editHiddenRoutes([], [left], false)
  assert.deepEqual(states(list), [true, false, false]); assert.ok(new Set(list).has('a/b/c'), 'old menu remains hidden')
  list = editHiddenRoutes(list, [right], false)
  assert.deepEqual(states(list), [true, true, false])
  list = editHiddenRoutes(list, [left], true)
  assert.deepEqual(states(list), [false, true, false]); assert.ok(list.includes('a/b/c'))
  const oldClientShow = list.filter(key => key !== 'a/b/c')
  assert.deepEqual(states(oldClientShow), [false, false, false])
  list = editHiddenRoutes(oldClientShow, [left], false)
  assert.deepEqual(states(list), [true, false, false]); assert.deepEqual(editHiddenRoutes(list, [left], true), [])
  const noEdit = ['a/b/c','old','old']; assert.equal(editHiddenRoutes(noEdit, [left], false), noEdit)
  assert.equal(hiddenIndex(['mv2:hide:!malformed','legacy']).hasRoute('p', 'm'), false)
})

const envelope = value => Response.json({ ok: true, value })
const tick = () => new Promise(setImmediate)
const snapshot = (instance, revision, hidden = []) => ({ instance, revision, hidden, writable: true })

function wire(t) {
  const calls = []
  t.mock.method(globalThis, 'fetch', (url, init) => {
    assert.equal(url, '/api/dsh-the-model-list/visibility')
    const reply = Promise.withResolvers()
    calls.push({ ...reply, init, body: init.body && JSON.parse(init.body) })
    return reply.promise
  })
  const store = createVisibility()
  const off = store.subscribe(() => {})
  t.after(() => { off(); store.dispose() })
  return { calls, store }
}

test('visibility sends only the reviewed route intent and refuses a concurrent conflict without replay', async t => {
  const { calls, store } = wire(t)
  calls[0].resolve(envelope(snapshot('host-a', 8, ['gone/old'])))
  await store.load()
  const displayed = store.getSnapshot()
  const pending = store.writeRoutes([left], false, displayed)
  assert.deepEqual(calls[1].body, { instance: 'host-a', expectedRevision: 8, visible: false, routes: [left] })
  assert.equal(await store.writeRoutes([other], false, displayed), false)
  calls[1].resolve(Response.json({ ok: false, error: { code: 'visibility/conflict' } }, { status: 409 }))
  assert.equal(await pending, false); await tick()
  assert.equal(calls.length, 3); assert.equal(calls[2].body, undefined)
  calls[2].resolve(envelope(snapshot('host-a', 9, ['gone/old', 'other/m']))); await store.load()
  assert.deepEqual(states(store.getSnapshot().value.hidden), [false, false, true])
  assert.equal(await store.writeRoutes([left], false, displayed), false)
  assert.equal(calls.length, 3)
})

test('Host reset clears menu visibility immediately and new writes work while an old reply hangs', async t => {
  const { calls, store } = wire(t)
  calls[0].resolve(envelope(snapshot('host-a', 1, ['other/m'])))
  await store.load()
  const previous = store.getSnapshot()
  const write = store.writeRoutes([left], false, previous)
  const next = store.invalidate({ reset: true })
  assert.equal(store.getSnapshot().value, null)
  assert.equal(calls[1].init.signal.aborted, true)
  assert.equal(await write, false)
  calls[2].resolve(envelope(snapshot('host-b', 1))); await next
  assert.equal(await store.writeRoutes([left], false, previous), false)
  const current = store.writeRoutes([other], false, store.getSnapshot())
  calls[3].resolve(envelope(snapshot('host-b', 2, ['other/m']))); assert.equal(await current, true)
  calls[1].resolve(envelope(snapshot('host-a', 2, ['a/b/c']))); await tick()
  assert.equal(store.getSnapshot().instance, 'host-b')
  assert.deepEqual(store.getSnapshot().value.hidden, ['other/m'])
})

test('a visibility receipt must confirm requested targets and the same instance', async t => {
  const { calls, store } = wire(t)
  calls[0].resolve(envelope(snapshot('host-a', 1))); await store.load()
  const pending = store.writeRoutes([left], false)
  calls[1].resolve(envelope(snapshot('host-b', 2, ['a/b/c']))); assert.equal(await pending, false); await tick()
  assert.equal(store.getSnapshot().instance, 'host-a')
  calls[2].resolve(envelope(snapshot('host-a', 2))); await store.load()
  const missing = store.writeRoutes([left], false)
  calls[3].resolve(envelope(snapshot('host-a', 3))); assert.equal(await missing, false); await tick()
  calls[4].resolve(envelope(snapshot('host-a', 3))); await store.load()
  assert.deepEqual(store.getSnapshot().value.hidden, [])
})
