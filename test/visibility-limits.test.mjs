import test from 'node:test'
import assert from 'node:assert/strict'
import { createVisibility } from '../client-src/catalog-visibility.mjs'

const snapshot = { instance: 'directory', revision: 12, writable: true, hidden: [] }
const budget = 1024 * 1024
const route = { provider: 'group', model: 'entry', kind: 'text', name: '' }
function requestBytes(routes) {
  return Buffer.byteLength(JSON.stringify({ instance: snapshot.instance, expectedRevision: snapshot.revision, visible: true, routes }))
}

async function directory(t) {
  const writes = []
  t.mock.method(globalThis, 'fetch', (_url, options) => {
    if (options.method === 'POST') writes.push(JSON.parse(options.body))
    return Promise.resolve(Response.json({ ok: true, value: snapshot }))
  })
  const store = createVisibility()
  t.after(() => store.dispose())
  await store.load()
  return { store, writes }
}

test('reject oversized UTF-8 request even when the routes array alone fits', async t => {
  const { store, writes } = await directory(t)
  const room = budget - requestBytes([route])
  const name = '界'.repeat(Math.floor(room / 3)) + 'x'.repeat(room % 3) + '!'
  const routes = [{ ...route, name }]
  assert.ok(Buffer.byteLength(JSON.stringify(routes)) < budget)
  assert.equal(requestBytes(routes), budget + 1)
  assert.equal(await store.writeRoutes(routes, true), false)
  assert.equal(writes.length, 0)
})

test('exact byte limit is accepted and only serialized route fields count', async t => {
  const { store, writes } = await directory(t)
  const name = 'a'.repeat(budget - requestBytes([route]))
  assert.equal(await store.writeRoutes([{ ...route, name, extra: 'ignored' }], true), true)
  assert.equal(writes.length, 1)
  assert.equal(Buffer.byteLength(JSON.stringify(writes[0])), budget)
  assert.deepEqual(Object.keys(writes[0].routes[0]), Object.keys(route))
})

test('reject over 10000 targets without partial submission, accept exactly 10000', async t => {
  const { store, writes } = await directory(t)
  const routes = Array.from({ length: 10001 }, (_, i) => ({ provider: 'group', model: String(i) }))
  assert.ok(requestBytes(routes) < budget)
  assert.equal(await store.writeRoutes(routes, true), false)
  assert.equal(writes.length, 0)
  assert.equal(await store.writeRoutes(routes.slice(0, 10000), true), true)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].routes.length, 10000)
})

test('large provider batch can exceed bytes long before reaching the count limit', async t => {
  const { store, writes } = await directory(t)
  const routes = Array.from({ length: 6000 }, (_, i) => ({
    provider: 'p'.repeat(16), model: String(i).padStart(64, 'm'), name: 'n'.repeat(64),
  }))
  assert.ok(requestBytes(routes) > budget)
  assert.equal(await store.writeRoutes(routes, false), false)
  assert.equal(writes.length, 0)
})
