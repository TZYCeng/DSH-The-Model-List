import test from 'node:test'
import assert from 'node:assert/strict'
import { mapWorkers } from '../lib/catalog-work.js'
import { createModelInfoService } from '../lib/model-info.js'
import { PublicRows, firstFact, publicIndex } from '../lib/catalog-public-index.js'

function fixture() {
  let calls = 0, time = 0
  const registry = {
    listProviders() { calls++; return [{ id: 'local' }] },
    listModels: () => [{ id: 'alpha' }],
    resolveModelInfo: () => ({}),
  }
  const service = createModelInfoService(registry, { ttlMs: 20, now: () => time, learned: {} })
  return { registry, service, calls: () => calls, tick: value => { time = value } }
}

test('failed refresh retains only display data; a normal read retries and unlocks writes', async () => {
  const { registry, service } = fixture()
  const initial = await service.read()
  assert.equal(initial.groups.length, 1)
  assert.equal(service.peek(), initial)
  const list = registry.listProviders
  registry.listProviders = () => { throw new Error('offline') }
  service.invalidate({ keepSnapshot: true })
  const failed = await service.read({ fresh: true })
  assert.equal(failed.stale, true)
  assert.equal(failed.groups, initial.groups)
  assert.equal(failed.failures.length, 1)
  assert.equal(service.peek(), null)
  assert.equal(service.isStale(), true)
  registry.listProviders = list
  const recovered = await service.read()
  assert.notEqual(recovered, initial)
  assert.equal(service.peek(), recovered)
  assert.equal(service.isStale(), false)
})

test('a hard invalidation forgets the old provider generation, even after a failed reload', async () => {
  const { registry, service } = fixture()
  await service.read()
  service.invalidate()
  registry.listProviders = () => null
  const failed = await service.read()
  assert.equal(failed.stale, true)
  assert.deepEqual(failed.groups, [])
  registry.listProviders = () => []
  const recovered = await service.read()
  assert.equal(service.peek(), recovered)
  assert.deepEqual(recovered.groups, [])
})

test('expired or clock-reversed rows cannot authorize writes; refreshes coalesce', async () => {
  const { service, calls, tick } = fixture()
  const initial = await service.read()
  tick(19)
  assert.equal(await service.read(), initial)
  const newer = service.read({ fresh: true })
  assert.equal(service.read(), newer)
  assert.equal(service.peek(), null)
  await newer
  assert.equal(calls(), 2)
  tick(39)
  assert.equal(service.peek(), null)
  await service.read()
  tick(38)
  assert.equal(service.peek(), null)
  await service.read()
  assert.equal(calls(), 4)
})

test('a superseded request cannot clear or populate the next generation', async () => {
  const { service } = fixture()
  const first = service.read()
  service.invalidate()
  const second = service.read()
  await assert.rejects(first, { name: 'AbortError' })
  assert.equal(await service.read(), await second)
  await service.dispose()
  assert.equal(service.peek(), null)
  await assert.rejects(service.read(), /disposed/)
})

test('all provider listings failed is different from a healthy empty list', async () => {
  const { service, registry } = fixture()
  registry.listModels = () => { throw new Error('listing unavailable') }
  assert.equal((await service.read()).stale, true)
  assert.equal(service.peek(), null)
  registry.listModels = () => []
  const healthy = await service.read()
  assert.equal(service.peek(), healthy)
})
test('a failed refresh cannot expose the original snapshot while its TTL is still valid', async () => {
  const { registry, service } = fixture()
  const good = await service.read()
  const list = registry.listProviders
  registry.listProviders = () => { throw new Error('enumeration failed') }
  const refresh = service.read({ fresh: true })
  assert.equal(service.read(), refresh)
  const fallback = await refresh
  assert.equal(fallback.stale, true)
  assert.equal(fallback.groups, good.groups)
  assert.equal(service.peek(), null)
  assert.equal((await service.read()).stale, true)
  registry.listProviders = list
  assert.notEqual(await service.read(), good)
  assert.equal(service.isStale(), false)
})

test('a single unavailable provider does not replace a new partial result with old rows', async () => {
  const { registry, service } = fixture()
  await service.read()
  registry.listProviders = () => [{ id: 'available' }, { id: 'offline' }]
  registry.listModels = id => {
    if (id === 'offline') throw new Error('temporary')
    return [{ id: 'next' }]
  }
  const partial = await service.read({ fresh: true })
  assert.equal(partial.groups.length, 1)
  assert.equal(partial.groups[0].models[0].id, 'next')
  assert.equal(partial.failures.length, 1)
  assert.equal(service.isStale(), false)
})

test('parser indexes survive reads but not changed or newly ambiguous rows', () => {
  const rows = new PublicRows()
  rows.set('alpha', {})
  const initial = publicIndex(rows)
  assert.equal(publicIndex(rows), initial)
  firstFact(rows, 'beta', undefined, 'Beta')
  const updated = publicIndex(rows)
  assert.notEqual(updated, initial)
  assert.ok(updated.folded.has('beta'))
  rows.delete('beta')
  assert.ok(!publicIndex(rows).folded.has('beta'))
  rows.set('gamma', {})
  assert.ok(publicIndex(rows).folded.has('gamma'))
  rows.clear()
  assert.equal(publicIndex(rows).folded.size, 0)
})

test('caller-owned mutable maps do not keep a persistent index', () => {
  const rows = new Map()
  const initial = publicIndex(rows)
  rows.set('alpha', {})
  assert.notEqual(publicIndex(rows), initial)
  assert.ok(publicIndex(rows).folded.has('alpha'))
})

test('a late sibling cannot take another row after a failure', async () => {
  const gate = Promise.withResolvers()
  const seen = []
  const failed = new Error('row failed')
  const run = mapWorkers([1, 2, 3, 4], 2, undefined, async row => {
    seen.push(row)
    if (row === 1) return gate.promise
    throw failed
  })
  await assert.rejects(run, error => error === failed)
  gate.resolve()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(seen, [1, 2])
})

test('a synchronous visitor failure stops even the initial fan-out', async () => {
  const seen = []
  await assert.rejects(mapWorkers([1, 2, 3], 3, undefined, row => {
    seen.push(row)
    throw new Error('stop')
  }), /stop/)
  assert.deepEqual(seen, [1])
})

test('success preserves input order even with reversed completion', async () => {
  const gate = Promise.withResolvers()
  const run = mapWorkers([1, 2], 2, undefined, async row => {
    if (row === 1) await gate.promise
    else gate.resolve()
    return row * 2
  })
  assert.deepEqual(await run, [2, 4])
})
