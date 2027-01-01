import test from 'node:test'
import assert from 'node:assert/strict'
import { mirror } from '../client-src/catalog-resource.mjs'
import { createVisibility, createCatalog, catalogAdvertisesBulk } from '../client-src/catalog-store.mjs'
import { hiddenIndex, editHiddenRoutes } from '../client-src/visibility-codec.mjs'

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function local(t, serve) {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const value = await serve(options?.body ? JSON.parse(options.body) : undefined)
    return Response.json({ ok: true, value })
  })
}

test('reset retires late reads and writes and coalesces current reads', async t => {
  const pending = deferred()
  const work = deferred()
  let reads = 0
  const store = mirror({ name: 'catalog', initial: { status: 'idle' },
    read: () => ++reads === 1 ? pending.promise : { reads } })
  t.after(store.dispose)
  const first = store.load()
  assert.equal(first, store.load())
  await store.invalidate({ reset: true })
  await store.load()
  pending.reject(new Error('old'))
  await first
  assert.equal(store.getSnapshot().reads, 2)
  const writing = store.mutate('save', () => work.promise)
  work.reject(new Error('late'))
  await store.invalidate({ reset: true })
  await store.load()
  await assert.rejects(writing, { name: 'AbortError' })
  assert.equal(store.getSnapshot().reads, 3)
  assert.equal(store.getSnapshot().error, null)
})

test('external snapshot supersedes both scheduled and pending reads', async t => {
  const cold = deferred()
  let reads = 0
  const store = mirror({ name: 'catalog', initial: {}, read: () => { reads++; return cold.promise } })
  t.after(store.dispose)
  store.subscribe(() => {})
  const first = store.load()
  store.replace({ count: 2 })
  cold.resolve({ count: 1 })
  await first
  assert.equal(store.getSnapshot().count, 2)
  const queued = store.invalidate()
  store.replace({ count: 3 })
  await queued
  assert.equal(reads, 1)
  assert.equal(store.getSnapshot().count, 3)
})

test('refresh requested during a write survives and keeps strongest priority', async t => {
  const work = deferred(), observed = deferred()
  const seen = []
  const store = mirror({ name: 'catalog', initial: {}, read: (_, priority) => {
    seen.push(priority)
    if (priority) observed.resolve()
    return {}
  } })
  t.after(store.dispose)
  store.subscribe(() => {})
  await store.load()
  const writing = store.mutate('save', () => work.promise)
  await store.load({ reload: true })
  await store.load({ fresh: true })
  work.resolve({})
  await writing
  await observed.promise
  assert.deepEqual(seen, [0, 2])
})

test('stale catalog stays visible but cannot sync or enable bulk until reloaded', async t => {
  let stale = true
  local(t, () => ({ stale, groups: [{ models: [] }], syncProviders: [{ id: 'one', name: 'One' }],
    learned: { features: ['bulkEfforts'] } }))
  const catalog = createCatalog({})
  t.after(catalog.dispose)
  await catalog.load()
  assert.equal(catalog.getSnapshot().groups.length, 1)
  assert.equal(catalogAdvertisesBulk(catalog.getSnapshot()), false)
  await assert.rejects(catalog.syncProvider('one'), /Provider unavailable/)
  stale = false
  await catalog.reload()
  assert.equal(catalogAdvertisesBulk(catalog.getSnapshot()), true)
})

test('hide, reopen and restore leave a same-named model elsewhere unchanged', async t => {
  const route = { provider: 'first', model: 'general' }
  let data = { instance: 'catalog', revision: 0, writable: true, hidden: [] }
  local(t, body => {
    if (body) data = { ...data, revision: data.revision + 1, hidden: editHiddenRoutes(data.hidden, body.routes, body.visible) }
    return data
  })
  const store = createVisibility()
  t.after(store.dispose)
  await store.load()
  const first = store.getSnapshot()
  const save = store.writeRoutes([route], false, first)
  assert.equal(await store.writeRoutes([route], true, first), false)
  assert.equal(await save, true)
  assert.equal(await store.writeRoutes([route], true, first), false)
  const reopened = createVisibility()
  t.after(reopened.dispose)
  await reopened.load()
  const hidden = () => hiddenIndex(reopened.getSnapshot().value.hidden)
  assert.equal(hidden().hasRoute('first', 'general'), true)
  assert.equal(hidden().hasRoute('second', 'general'), false)
  assert.equal(await reopened.writeRoutes([route], true), true)
  await reopened.load()
  assert.equal(hidden().hasRoute('first', 'general'), false)
})

test('older visibility revision cannot roll a confirmed setting back', async t => {
  let revision = 2
  local(t, () => ({ instance: 'catalog', revision, writable: true, hidden: [] }))
  const store = createVisibility()
  t.after(store.dispose)
  await store.load()
  revision = 1
  await store.load()
  assert.equal(store.getSnapshot().status, 'error')
  assert.equal(store.getSnapshot().revision, 2)
  revision = 3
  await store.load()
  assert.equal(store.getSnapshot().revision, 3)
})

test('a successful transport without the requested visibility change is not a receipt', async t => {
  local(t, () => ({ instance: 'catalog', revision: 1, writable: true, hidden: [] }))
  const store = createVisibility()
  t.after(store.dispose)
  await store.load()
  assert.equal(await store.writeRoutes([{ provider: 'first', model: 'general' }], false), false)
  assert.equal(store.getSnapshot().status, 'error')
  assert.equal(store.getSnapshot().writable, false)
  await store.load()
  assert.equal(store.getSnapshot().status, 'ready')
  assert.deepEqual(store.getSnapshot().value.hidden, [])
})

test('failed catalog reads retain the last view without granting writes and can recover', async t => {
  let failed = false
  local(t, () => {
    if (failed) throw new Error('offline')
    return { groups: [{ models: [] }], learned: { features: ['bulkEfforts'] } }
  })
  const catalog = createCatalog({})
  t.after(catalog.dispose)
  await catalog.load()
  failed = true
  await catalog.refresh()
  assert.equal(catalog.getSnapshot().status, 'error')
  assert.equal(catalog.getSnapshot().stale, true)
  assert.equal(catalog.getSnapshot().groups.length, 1)
  assert.equal(catalogAdvertisesBulk(catalog.getSnapshot()), false)
  failed = false
  await catalog.reload()
  assert.equal(catalogAdvertisesBulk(catalog.getSnapshot()), true)
})
