import test from 'node:test'
import assert from 'node:assert/strict'
import { createVisibility } from '../client-src/catalog-visibility.mjs'

const route = { provider: 'north', model: 'chat' }
const tick = () => new Promise(done => setImmediate(done))
function fixture(t) {
  const calls = []
  t.mock.method(globalThis, 'fetch', (url, init) => {
    assert.equal(url, '/api/dsh-the-model-list/visibility')
    const reply = Promise.withResolvers()
    calls.push({ method: init.method ?? 'GET', reply })
    return reply.promise
  })
  const store = createVisibility()
  const off = store.subscribe(() => {})
  t.after(() => { off(); store.dispose() })
  function ack(revision, hidden = [], preferences) {
    const value = { revision, instance: 'local', writable: true, hidden, preferences }
    calls.at(-1).reply.resolve(Response.json({ ok: true, value }))
  }
  ack(4)
  return { calls, store, ack }
}

test('own setting notification before and after receipt does not add a visibility GET', async t => {
  const { calls, store, ack } = fixture(t)
  await store.load()
  const prefs = store.getSnapshot().value.preferences
  const write = store.writeRoutes([route], false)
  await store.invalidate({ revision: 5 })
  assert.equal(store.getSnapshot().pending, true)
  assert.deepEqual(store.getSnapshot().value.hidden, [])
  ack(5, ['north/chat'])
  assert.equal(await write, true)
  await store.invalidate({ revision: 5 })
  await tick()
  assert.deepEqual(calls.map(c => c.method), ['GET', 'POST'])
  assert.equal(store.getSnapshot().value.preferences, prefs)
  assert.deepEqual(store.getSnapshot().value.hidden, ['north/chat'])
  assert.equal(store.getSnapshot().pending, false)
})

test('a newer external change racing a save is still read and updates preferences', async t => {
  const { calls, store, ack } = fixture(t)
  await store.load()
  const write = store.writeRoutes([route], false)
  await store.invalidate({ revision: 5 })
  await store.invalidate({ revision: 6 })
  await store.invalidate({ revision: 5 })
  ack(5, ['north/chat'])
  assert.equal(await write, true)
  await tick()
  assert.deepEqual(calls.map(c => c.method), ['GET', 'POST', 'GET'])
  ack(6, [], { takeover: false })
  await store.load()
  assert.equal(store.getSnapshot().revision, 6)
  assert.equal(store.getSnapshot().value.preferences.takeover, false)
})

test('missing revision still revalidates; resetting to the same revision is never skipped', async t => {
  const { calls, store, ack } = fixture(t)
  await store.load()
  const read = store.invalidate()
  await tick()
  assert.equal(calls.length, 2)
  ack(4)
  await read
  const reset = store.invalidate({ reset: true, revision: 4 })
  assert.equal(store.getSnapshot().epoch, 1)
  await tick()
  assert.equal(calls.length, 3)
  ack(4)
  await reset
})
