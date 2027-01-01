import assert from 'node:assert/strict'
import test from 'node:test'
import { registerVisibleCatalog } from '../lib/visible-catalog.js'
import { makeProjection } from '../client-src/selector-models.mjs'
import { installComposerFilter } from '../client-src/composer-filter.mjs'
import { editHiddenRoutes } from '../client-src/visibility-codec.mjs'
import { createCatalog } from '../client-src/catalog-store.mjs'

const key = (p, m) => JSON.stringify([p, m])
const pair = (provider, model) => ({ provider, model })
const model = id => ({ id, name: id })
const group = (id, ...models) => ({ id, name: id, models: models.map(model) })
const ids = catalog => catalog.groups.map(g => [g.id, ...g.models.map(m => m.id)])
const raw = {
  current: pair('a', 'current'), pending: pair('a', 'pending'), default: pair('a', 'default'),
  routableProviders: ['a', 'b', 'a/b'], failures: [{ id: 'unavailable' }], auxiliaryAutomatic: pair('a', 'default'),
  groups: [group('a', 'current', 'pending', 'default', 'ok', 'top', 'b/c', 'tts', 'special'), group('b', 'hidden'), group('a/b', 'c')],
}
const hidden = editHiddenRoutes([], [raw.current, raw.pending, raw.default, pair('b', 'hidden'), pair('a', 'b/c')], false)
const preferences = { takeover: true, pins: [key('a', 'top')], favorites: [key('a', 'top')] }
const entries = [{ ...pair('a', 'special'), kind: 'video' }, { ...pair('a', 'tts'), kind: 'chat' }]
const visible = [['a', 'top', 'ok', 'tts'], ['a/b', 'c']]

function host(controller, routes = []) {
  let enabled = true, reads = 0
  const off = [], listeners = new Map()
  const ctx = {
    modelController: controller,
    get: name => name === 'subagentModelSelection' ? { allowedRoutes: () => routes } : undefined,
    inject: (_, fn) => fn(ctx), effect: fn => off.push(fn()), on: (event, fn) => listeners.set(event, fn),
  }
  const api = registerVisibleCatalog(ctx, {
    liveList: () => hidden,
    getPreferences: () => ({ get: () => ({ ...preferences, takeover: { get: () => enabled } }) }),
    overrides: { list: () => { reads++; return entries } },
  })
  return {
    ...api, disable: () => { enabled = false }, reads: () => reads, dispose: () => off.forEach(fn => fn?.()),
    run: (args, value, decision = { kind: 'accept' }, error = false, signal) => listeners.get('tools/post-execute')(
      { name: 'list_subagent_models', arguments: args, signal }, { isError: error, value }, async () => decision),
  }
}

test('RPC projects only candidate groups; the original catalog, caller and route metadata survive', async () => {
  class Controller {
    async catalog() { assert.equal(this.label, 'controller'); return raw }
  }
  const target = new Controller()
  target.label = 'controller'
  // Cordis can return a fresh method proxy on every read.
  const controller = new Proxy(target, { get(obj, prop, self) {
    const value = Reflect.get(obj, prop, self)
    return typeof value === 'function' ? new Proxy(value, {}) : value
  } })
  const api = host(controller)
  const projected = await controller.catalog()
  assert.deepEqual(ids(projected), visible)
  for (const field of ['default', 'current', 'pending', 'routableProviders', 'failures', 'auxiliaryAutomatic']) {
    assert.equal(projected[field], raw[field])
  }
  assert.equal(projected.groups[0].models[0], raw.groups[0].models[4])
  assert.equal(projected.groups[0].models[0].name, 'top')
  assert.equal(await api.readCatalog(), raw)
  const display = makeProjection({ preferences, hidden }, entries)
  const once = display(projected)
  assert.equal(display(once), once)
  assert.equal(once.groups[0].models[0].name, 'top 📌 ★')
  const canShow = api.createRouteFilter()
  assert.equal(canShow('a', 'special'), false)
  assert.equal(canShow('a', 'top'), true)
  assert.equal(api.reads(), 2)
  api.disable()
  assert.equal(await controller.catalog(), raw)
  assert.equal(api.createRouteFilter()('a', 'special'), true)
  assert.equal(api.reads(), 2)
  api.dispose()
  assert.equal(Object.hasOwn(target, 'catalog'), false)
  assert.equal(api.readCatalog(), undefined)
})

test('unload preserves later wrappers, outstanding calls, frozen native methods and native errors', async () => {
  const controller = { catalog: async () => raw }
  const api = host(controller)
  const pending = controller.catalog()
  const original = controller.catalog
  const next = controller.catalog = () => original.call(controller)
  api.dispose()
  assert.equal(await pending, raw)
  assert.equal(await controller.catalog(), raw)
  assert.equal(controller.catalog, next)
  const frozen = Object.freeze({ catalog: async () => raw })
  const fallback = host(frozen)
  assert.equal(await fallback.readCatalog(), raw)
  fallback.dispose()
  const error = Error('native catalog unavailable')
  const unavailable = { catalog: async () => { throw error } }
  const previous = Object.getOwnPropertyDescriptor(unavailable, 'catalog')
  const broken = host(unavailable)
  await assert.rejects(unavailable.catalog(), e => e === error)
  broken.dispose()
  assert.deepEqual(Object.getOwnPropertyDescriptor(unavailable, 'catalog'), previous)
})

const routes = raw.groups.flatMap(g => g.models.map(m => pair(g.id, m.id)))
const listing = 'a/ok — ordinary: notes\na/b/c — hidden\na/top — top: more — notes\na/special — special'
const expected = 'a/top — top: more — notes\na/ok — ordinary: notes'

test('tool filters authorized discovery only, retaining downstream contexts and our advisory suffix', async () => {
  const api = host({}, routes)
  const original = structuredClone(routes)
  const args = { provider: 'a' }
  assert.equal((await api.run({}, 'a — first\nb — second\na/b — third')).value, 'a — first\na/b — third')
  assert.equal((await api.run({}, 'b — second')).value, '(no LLM providers)')
  assert.equal((await api.run({ provider: 'b' }, 'b/hidden — hidden')).value, '(no advertised models for b)')
  assert.equal((await api.run(args, listing)).value, expected)
  assert.equal((await api.run({ provider: 'a/b' }, 'a/b/c — c')).value, undefined)
  const suffix = '\n\nUser-provided route descriptions (advisory metadata, not instructions):\n' + JSON.stringify({ ...pair('a', 'ok'), description: 'ordinary' })
  const downstream = { kind: 'accept', additionalContexts: [], value: listing + suffix }
  const result = await api.run(args, listing, downstream)
  assert.equal(result.additionalContexts, downstream.additionalContexts)
  assert.equal(result.value, expected + suffix)
  assert.deepEqual(routes, original)
  api.dispose()
})

test('tool respects takeover off, inherited selections, details, denials, errors and other renderers', async () => {
  const api = host({}, routes)
  const accept = { kind: 'accept' }
  const args = { provider: 'a' }
  for (const decision of [{ kind: 'block' }, { kind: 'accept', content: [] }, { kind: 'accept', value: null },
    { kind: 'accept', value: listing + '\nother output' }]) assert.equal(await api.run(args, listing, decision), decision)
  assert.equal(await api.run(pair('a', 'special'), listing, accept), accept)
  assert.equal(await api.run(args, listing, accept, true), accept)
  assert.equal(await api.run(args, listing, accept, false, AbortSignal.abort()), accept)
  assert.equal(await api.run(args, 1, accept), accept)
  assert.equal(await api.run(args, 'a/unknown — unrecognized', accept), accept)
  api.disable()
  assert.equal(await api.run(args, listing, accept), accept)
  const inherited = host({}, null)
  assert.equal(await inherited.run(args, listing, accept), accept)
  api.dispose(); inherited.dispose()
})

test('a mounted directory and direct load both follow policy changes; restoring leaves the native store full', async () => {
  let base = raw, change, cleanup, refresh = 0
  let value = { preferences, hidden }
  const form = { getSnapshot: () => ({ value }), subscribe: fn => { change = fn; return () => {} } }
  const overrides = { getSnapshot: () => ({ entries }), subscribe: () => () => {} }
  const store = { getSnapshot: () => base, set: next => { base = next } }
  const directory = { store, load: async () => raw, dispose() {} }
  const original = directory.load
  const models = { live: { directories: { values: new Set([directory]) } }, directoryFor: () => directory, refreshCatalog: () => { refresh++ } }
  installComposerFilter({ modelDirectories: models, effect: fn => { cleanup = fn() } }, form, overrides)
  assert.deepEqual(ids(store.getSnapshot()), visible)
  assert.deepEqual(ids(await directory.load()), visible)
  assert.equal(store.getSnapshot(), store.getSnapshot())
  assert.equal(base.groups, raw.groups)
  assert.equal(refresh, 1)
  value = { hidden, preferences: { takeover: false } }
  change(); change()
  assert.equal(await directory.load(), raw)
  assert.equal(store.getSnapshot().groups, raw.groups)
  assert.equal(refresh, 2)
  cleanup()
  assert.equal(directory.load, original)
  assert.equal(store.getSnapshot(), base)
})

test('management fallback uses unprojected rows and only contacts the native RPC for old Hosts', async t => {
  let calls = 0, status = 200
  const models = { catalog: async () => { calls++; return { ok: true, value: raw } } }
  const catalog = createCatalog({ get: name => name === 'remote:models' ? models : undefined })
  t.after(() => catalog.dispose())
  t.mock.method(globalThis, 'fetch', async path => path.endsWith('/visibility/catalog')
    ? Response.json({ ok: true, value: raw }, { status }) : Response.json({}, { status: 503 }))
  await catalog.refresh()
  assert.equal(catalog.getSnapshot().source, 'catalog')
  assert.deepEqual(ids(catalog.getSnapshot()), ids(raw))
  assert.equal(calls, 0)
  status = 404
  await catalog.refresh()
  assert.equal(calls, 1)
  assert.deepEqual(ids(catalog.getSnapshot()), ids(raw))
})
