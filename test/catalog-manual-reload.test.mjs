import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as settle } from 'node:timers/promises'
import { createCatalog } from '../client-src/catalog-requests.mjs'
import { createCatalogCache } from '../lib/catalog-cache.js'

test('manual refresh supersedes an in-flight fresh sweep and ignores late results', async t => {
  const reads = []
  t.mock.method(globalThis, 'fetch', (url, { signal }) => {
    const response = Promise.withResolvers()
    reads.push({ signal, query: new URLSearchParams(url.split('?')[1]),
      finish: generatedAt => response.resolve(Response.json({ ok: true, value: { groups: [{}], generatedAt } })) })
    return response.promise
  })
  const catalog = createCatalog({})
  t.after(() => catalog.dispose())
  const old = catalog.load({ fresh: true })
  const joined = catalog.load()
  await settle()
  assert.equal(reads.length, 1)
  const manual = catalog.refresh()
  await settle()
  assert.equal(reads.length, 2)
  assert.ok(reads[0].signal.aborted)
  assert.equal(reads[1].query.get('fresh'), '1')
  assert.equal(reads[1].query.get('reload'), '1')
  reads[1].finish(2)
  await manual
  reads[0].finish(1)
  await Promise.all([old, joined])
  await settle()
  assert.equal(catalog.getSnapshot().generatedAt, 2)

  const visibility = catalog.afterChange({ fresh: false })
  await settle()
  assert.equal(reads.length, 3)
  assert.equal(reads[2].query.size, 0)
  reads[2].finish(3)
  await visibility
})

test('fresh joins within a generation; a retired generation cannot commit', async () => {
  const sweeps = []
  const makeCache = () => createCatalogCache({ now: () => 0, ttlMs: 1000, load: () => {
    const sweep = Promise.withResolvers()
    sweeps.push(sweep)
    return sweep.promise
  } })
  const first = makeCache()
  const retired = new AbortController()
  const old = first.read(false, retired.signal)
  assert.equal(first.read(true, retired.signal), old)
  retired.abort()
  const next = makeCache()
  const current = next.read(true, new AbortController().signal)
  assert.equal(sweeps.length, 2)
  sweeps[1].resolve({ groups: [{}], generatedAt: 2 })
  await current
  sweeps[0].resolve({ groups: [{}], generatedAt: 1 })
  await assert.rejects(old, { name: 'AbortError' })
  assert.equal(first.peek(), null)
  assert.equal(next.peek().generatedAt, 2)
})
