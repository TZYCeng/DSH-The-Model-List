import test from 'node:test'
import assert from 'node:assert/strict'
import { confirmedVisibilityTargets, providerVisibility } from '../client-src/provider-visibility.mjs'
import { sameVisibilityTargets } from '../client-src/settings-visibility.mjs'
import { editHiddenRoutes, hiddenIndex } from '../client-src/visibility-codec.mjs'

const shared = { id: 'shared', kind: 'chat', name: 'Shared' }
const extra = { id: 'second', kind: 'chat' }
const audio = { id: 'sound', kind: 'audio', name: 'Speech' }
const directory = [
  { id: 'east', models: [shared, extra, audio] },
  { id: 'west', models: [shared, audio] },
]
const index = (list, groups = directory) => providerVisibility(groups, hiddenIndex(JSON.parse(JSON.stringify(list))),
  (hidden, group, model) => hidden.hasRoute(group.id, model.id, model.kind, model.name))

test('provider action spans nonmatching rows while global batch retains the search scope', () => {
  const all = index([])
  const matches = all.targets('west', false).concat(all.targets('east', false).slice(0, 1))
  const selected = confirmedVisibilityTargets({ provider: 'east', visible: false }, all, [], matches)
  assert.deepEqual(selected.map(r => [r.provider, r.model]), [['east', 'shared'], ['east', 'second']])
  assert.equal(confirmedVisibilityTargets({ visible: false }, all, [], matches), matches)
})

test('hide, reload and show every model preserves peer routes and default-hidden metadata', () => {
  const closed = editHiddenRoutes([], index([]).targets('east', false), false)
  const before = index(closed)
  assert.equal(before.targets('east', false).length, 0)
  assert.equal(before.targets('east', true).length, 3)
  assert.deepEqual(before.targets('east', true)[2], { provider: 'east', model: audio.id, kind: audio.kind, name: audio.name })
  const reopened = index(editHiddenRoutes(closed, before.targets('east', true), true))
  assert.equal(reopened.targets('east', true).length, 0)
  assert.equal(reopened.targets('east', false).length, 3)
  for (const visible of [true, false]) assert.deepEqual(reopened.targets('west', visible), index([]).targets('west', visible))
  assert.equal(reopened.hiddenCount, 1)
})

test('provider removal or catalog expansion invalidates confirmation without broadening the target', () => {
  const spec = { provider: 'east', visible: false }
  const original = index([]).targets('east', false)
  const updated = index([], [directory[1]])
  const missing = confirmedVisibilityTargets(spec, updated, [], updated.targets('west', false))
  assert.deepEqual(missing, [])
  assert.ok(!sameVisibilityTargets(original, missing))
  const expanded = index([], [...directory, { id: 'east', models: [{ id: 'third' }] }])
  assert.ok(!sameVisibilityTargets(original, confirmedVisibilityTargets(spec, expanded, [], [])))
})

test('empty provider and duplicate routes never create spurious writes', () => {
  const all = index([], [{ id: 'empty', models: [] }, { id: 'east', models: [shared, shared] }])
  assert.equal(all.targets('east', false).length, 1)
  assert.deepEqual(all.targets('empty', false), [])
  assert.deepEqual(all.targets('empty', true), [])
})
