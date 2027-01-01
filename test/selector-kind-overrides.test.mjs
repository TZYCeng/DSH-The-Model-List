import assert from 'node:assert/strict'
import test from 'node:test'
import { createOverrides, createVisibility } from '../client-src/catalog-store.mjs'
import { installComposerFilter } from '../client-src/composer-filter.mjs'
import { makeProjection } from '../client-src/selector-models.mjs'
import { editHiddenRoutes } from '../client-src/visibility-codec.mjs'

const local = { provider: 'a', model: 'local-v1', kind: 'image' }
const demo = { provider: 'a', model: 'demo-image', kind: 'chat' }
const groups = [{ id: 'a', models: [Object.freeze({ id: local.model }), Object.freeze({ id: demo.model })] }]
const ids = snapshot => snapshot.groups.map(g => [g.id, ...g.models.map(m => m.id)])

test('manual kinds are exact, outrank native and inferred kinds, and never replace visibility exceptions', () => {
  const catalog = { groups: [
    { id: 'a', models: [...groups[0].models, { id: 'b/c' }] },
    { id: 'b', models: groups[0].models },
    { id: 'a/b', models: [{ id: 'c', kind: 'chat' }] },
  ] }
  const entries = [local, demo, { provider: 'a/b', model: 'c', kind: 'audio' }]
  assert.deepEqual(ids(makeProjection({}, entries)(catalog)), [['a', demo.model, 'b/c'], ['b', local.model]])
  const hidden = editHiddenRoutes(editHiddenRoutes([], [local], true), [demo], false)
  assert.deepEqual(ids(makeProjection({ hidden }, entries)(catalog)), [['a', local.model, 'b/c'], ['b', local.model]])
  assert.equal(makeProjection({ hidden, preferences: { takeover: false } }, entries)(catalog), catalog)
  assert.deepEqual(ids(makeProjection({}, [{ ...demo, kind: 'invalid' }])(catalog)),
    [['a', local.model, 'b/c'], ['b', local.model], ['a/b', 'c']])
})

test('manual non-chat kinds hide even current, default and pending candidates without changing route metadata', () => {
  const [current, fallback, pending, other] = ['one', 'two', 'three', 'four'].map(model => ({ provider: 'p', model }))
  const routes = [current, fallback, pending, other]
  const base = { groups: [{ id: 'p', models: routes.map(({ model }) => ({ id: model })) }], current, default: fallback, pending }
  const project = makeProjection({ hidden: ['p/one'] }, routes.map(route => ({ ...route, kind: 'video' })))
  const hidden = project(base)
  assert.deepEqual(ids(hidden), [])
  assert.equal(hidden.current, current)
  assert.equal(hidden.default, fallback)
  assert.equal(hidden.pending, pending)
  const idle = project({ ...base, pending: null })
  assert.deepEqual(ids(idle), [])
  assert.equal(idle.pending, null)
  assert.deepEqual(ids(base), [['p', 'one', 'two', 'three', 'four']])
})

test('a mounted directory and opt-in projection follow cold load, edits, clearing, restore and Host reset', async t => {
  let rows = [local, demo], reads = 0, legacy = false
  const reply = value => Response.json({ ok: true, value })
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.endsWith('/visibility')) return reply({ instance: 'host', revision: 1, writable: true, hidden: [] })
    assert.ok(url.endsWith('/overrides'), 'the menu must not trigger an enriched catalog scan')
    if (legacy) return new Response(null, { status: 404 })
    if (init.body) {
      const { expectedRevision, remove, ...entry } = JSON.parse(init.body)
      rows = rows.filter(row => row.provider !== entry.provider || row.model !== entry.model)
      if (!remove) rows.push(entry)
    } else reads++
    return reply({ overrides: rows, revisions: rows.map(({ provider, model }) => ({ provider, model, revision: 'rev' })) })
  })
  const form = createVisibility(), overrides = createOverrides()
  let state = { groups }, view, detach, notifications = 0
  const store = { getSnapshot: () => state, set(next) { state = next; notifications++ } }
  const directory = { store, dispose() {} }
  const modelDirectories = { directoryFor: () => directory, live: { directories: { values: new Set([directory]) } } }
  installComposerFilter({ modelDirectories, effect(run) { detach = run() }, provide(name, api) { view = api } }, form, overrides)
  t.after(() => { detach(); overrides.dispose(); form.dispose() })
  const check = model => {
    const expected = [['a', model]]
    assert.deepEqual(ids(store.getSnapshot()), expected)
    assert.deepEqual(ids(view.project({ groups })), expected)
    assert.equal(store.getSnapshot(), store.getSnapshot())
    assert.equal(state.groups, groups, 'the full native catalog stays intact')
  }
  check(local.model)
  await new Promise(setImmediate)
  assert.equal(reads, 1, 'mounting the composer alone loads overrides')
  check(demo.model)
  assert.ok(notifications > 0)
  let updates = 0
  const stop = view.subscribe(() => { updates++ })
  assert.equal(reads, 1, 'another selector shares the same list')
  const stopEditor = overrides.subscribe(() => {})
  await new Promise(setImmediate)
  assert.equal(reads, 2, 'editor still refreshes revisions with the menu mounted')
  const beforeSave = updates
  const beforePublish = notifications
  await overrides.save({ ...local, kind: 'chat' }, 'rev')
  assert.equal(store.getSnapshot().groups, groups)
  assert.ok(updates > beforeSave && notifications > beforePublish)
  await overrides.remove(demo.provider, demo.model, 'rev')
  check(local.model)
  await overrides.save(local, 'rev')
  assert.deepEqual(ids(store.getSnapshot()), [])
  await overrides.save({ provider: local.provider, model: local.model, contextWindow: 1024 }, 'rev')
  check(local.model)
  rows = [local, demo]
  await overrides.load({ supersede: true }) // Overrides can refresh independently of visibility.
  check(demo.model)
  stopEditor(); stop()
  legacy = true
  const reset = overrides.invalidate({ reset: true })
  check(local.model)
  await reset
  assert.equal(overrides.getSnapshot().available, false)
  check(local.model)
  detach()
  assert.equal(store.getSnapshot().groups, groups)
  const before = reads
  legacy = false
  await overrides.invalidate()
  assert.equal(reads, before, 'teardown releases the override subscription')
})
