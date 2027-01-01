import test from 'node:test'
import assert from 'node:assert/strict'
import { createVisibility } from '../client-src/catalog-visibility.mjs'
import { visibilityWritable } from '../client-src/settings-visibility.mjs'

const routes = [{ provider: 'group', model: 'entry' }]
const snapshot = revision => ({ instance: 'directory', revision, writable: true, hidden: [] })

async function start(t) {
  const reads = [], writes = []
  t.mock.method(globalThis, 'fetch', (_url, options) => {
    const reply = Promise.withResolvers()
    const calls = options.method === 'POST' ? writes : reads
    calls.push({ signal: options.signal, send: revision => reply.resolve(Response.json({ ok: true, value: snapshot(revision) })) })
    return reply.promise
  })
  const store = createVisibility({ timeoutMs: 1500 })
  const unsubscribe = store.subscribe(() => {})
  t.after(() => { unsubscribe(); store.dispose() })
  const ready = store.load()
  reads[0].send(1)
  await ready
  assert.equal(visibilityWritable(store.getSnapshot()), true)
  return { store, reads, writes }
}

test('external visibility change fences both writes immediately and throughout the GET', async t => {
  const { store, reads, writes } = await start(t)
  const old = store.getSnapshot()
  const current = store.invalidate({ revision: 2 })
  assert.equal(visibilityWritable(store.getSnapshot()), false)
  await Promise.resolve()
  assert.equal(reads.length, 2)
  assert.equal(await store.writeRoutes(routes, true, old), false)
  assert.equal(await store.savePreferences(old.value.preferences, old), false)
  assert.equal(writes.length, 0)
  assert.equal(reads[1].signal.aborted, false)
  reads[1].send(2)
  await current
  assert.equal(store.getSnapshot().revision, 2)
  assert.equal(visibilityWritable(store.getSnapshot()), true)
  assert.equal(await store.writeRoutes(routes, true, old), false)
  assert.equal(writes.length, 0)
})

test('same revision and ordinary poll keep the ready visibility controls usable', async t => {
  const { store, reads } = await start(t)
  const old = store.getSnapshot()
  await store.invalidate({ revision: 1 })
  assert.equal(reads.length, 1)
  const poll = store.load()
  assert.equal(store.getSnapshot(), old)
  reads[1].send(1)
  await poll
  assert.equal(visibilityWritable(store.getSnapshot()), true)
})

test('mismatched revision during a write never publishes a writable intermediate receipt', async t => {
  const { store, reads, writes } = await start(t)
  const seen = []
  const off = store.subscribe(() => {
    const state = store.getSnapshot()
    if (visibilityWritable(state)) seen.push(state.revision)
  })
  const saving = store.writeRoutes(routes, true)
  await store.invalidate({ revision: 3 })
  writes[0].send(2)
  assert.equal(await saving, true)
  assert.deepEqual(seen, [])
  const current = store.load()
  reads[1].send(3)
  await current
  assert.deepEqual(seen, [3])
  assert.equal(writes.length, 1)
  off()
})

test('an event for the exact write receipt does not schedule a redundant GET', async t => {
  const { store, writes, reads } = await start(t)
  const saving = store.writeRoutes(routes, true)
  await store.invalidate({ revision: 2 })
  writes[0].send(2)
  assert.equal(await saving, true)
  assert.equal(reads.length, 1)
  assert.equal(visibilityWritable(store.getSnapshot()), true)
})

test('reconnect supersedes an invalidated read and never replays a stale intent', async t => {
  const { store, reads, writes } = await start(t)
  const old = store.getSnapshot()
  const outdated = store.invalidate({ revision: 2 })
  await Promise.resolve()
  const replacement = store.invalidate({ reset: true })
  await Promise.resolve()
  assert.equal(reads[1].signal.aborted, true)
  reads[1].send(2)
  reads[2].send(1)
  await Promise.all([outdated, replacement])
  assert.notEqual(store.getSnapshot().epoch, old.epoch)
  assert.equal(await store.writeRoutes(routes, true, old), false)
  assert.equal(writes.length, 0)
})

test('a second notification supersedes a blocked read and stale data cannot unlock writes', async t => {
  const { store, reads, writes } = await start(t)
  const old = store.getSnapshot()
  const first = store.invalidate()
  await Promise.resolve()
  const second = store.invalidate({ revision: 3 })
  await Promise.resolve()
  assert.equal(reads[1].signal.aborted, true)
  reads[1].send(2)
  await first
  assert.equal(visibilityWritable(store.getSnapshot()), false)
  reads[2].send(0)
  await second
  assert.equal(store.getSnapshot().status, 'error')
  assert.equal(await store.savePreferences(old.value.preferences, old), false)
  assert.equal(writes.length, 0)
  const retry = store.load()
  reads[3].send(3)
  await retry
  assert.equal(visibilityWritable(store.getSnapshot()), true)
})

test('unversioned notification received while saving requires a read even after success', async t => {
  const { store, reads, writes } = await start(t)
  const saved = store.writeRoutes(routes, true)
  await store.invalidate()
  writes[0].send(2)
  assert.equal(await saved, true)
  assert.equal(visibilityWritable(store.getSnapshot()), false)
  const reread = store.load()
  reads[1].send(2)
  await reread
  assert.equal(visibilityWritable(store.getSnapshot()), true)
  assert.equal(writes.length, 1)
})
