import assert from 'node:assert/strict'
import test from 'node:test'
import { directoryGroups, groupSummary, visibilityTargets } from '../client-src/directory-groups.mjs'
import { computeFilteredGroups } from '../client-src/pure.mjs'
import { editHiddenRoutes, hiddenIndex } from '../client-src/visibility-codec.mjs'

const catalog = [{ id: 'first', models: [
  { id: 'chat-a', name: 'Alpha', kind: 'chat' },
  { id: 'chat-b', name: 'Beta', kind: 'chat' },
  { id: 'chat-c', name: 'Gamma', kind: 'chat' },
  { id: 'gpt-image-2', kind: 'image' },
  { id: 'outside', kind: 'chat' },
] }]
const initial = ['first/chat-b', 'first/outside', 'missing/stale']

test('group headers show totals while the toolbar targets only changed routes and preserves stale entries', () => {
  const view = list => directoryGroups(catalog, hiddenIndex(list), false)
  const blocks = view(initial)
  const summary = { key: 'group.count', values: { total: 5 } }
  assert.deepEqual(groupSummary(blocks[0]), summary)
  assert.deepEqual(visibilityTargets(blocks, true).map(r => r.model), ['chat-b', 'gpt-image-2', 'outside'])
  assert.deepEqual(visibilityTargets(blocks, false).map(r => r.model), ['chat-a', 'chat-c'])
  for (const visible of [true, false]) {
    const changed = editHiddenRoutes(initial, visibilityTargets(blocks, visible), visible)
    assert.ok(changed.includes('missing/stale'))
    const after = view(changed)
    assert.deepEqual(groupSummary(after[0]), summary)
    assert.deepEqual(visibilityTargets(after, visible), [])
    assert.equal(visibilityTargets(after, !visible).length, 5)
  }
})

test('search and visibility changes move only matching routes between the two action lists', () => {
  const view = (list, visibility = 'all') => {
    const hidden = hiddenIndex(list)
    const filtered = computeFilteredGroups(catalog, { hidden, query: ' CHAT- ', filter: 'chat', visibility })
    return directoryGroups(filtered, hidden, false)
  }
  const blocks = view(initial)
  assert.deepEqual(groupSummary(blocks[0], { activeFilters: true, allCount: 5 }), { key: 'group.matchCount', values: { matches: 3, total: 5 } })
  const show = visibilityTargets(blocks, true)
  const hide = visibilityTargets(blocks, false)
  assert.deepEqual(visibilityTargets(view(initial, 'disabled'), true), show)
  assert.deepEqual(visibilityTargets(view(initial, 'disabled'), false), [])
  assert.deepEqual(visibilityTargets(view(initial, 'enabled'), false), hide)
  assert.deepEqual(visibilityTargets(view(initial, 'enabled'), true), [])
  const changed = editHiddenRoutes(initial, hide, false)
  assert.deepEqual(view(changed, 'enabled'), [])
  assert.deepEqual(visibilityTargets(view(changed, 'disabled'), true).map(r => r.model), ['chat-a', 'chat-b', 'chat-c'])
  assert.deepEqual(editHiddenRoutes(initial, show, true), ['first/outside', 'missing/stale'])
})

test('family groups count routes separately from providers and retain exact identities when switching back', () => {
  const groups = [
    { id: 'a/b', models: [{ id: 'gpt-5' }, { id: 'gpt-5-mini' }] },
    { id: 'a', models: [{ id: 'b/gpt-5' }, { id: 'c/gpt-5' }] },
  ]
  const list = editHiddenRoutes([], [{ provider: 'a', model: 'b/gpt-5' }], false)
  const blocks = directoryGroups(computeFilteredGroups(groups, { family: 'GPT' }), hiddenIndex(list), true)
  assert.deepEqual(groupSummary(blocks[0], { byModel: true, activeFilters: true, allCount: 2 }),
    { key: 'directory.family.count', values: { count: 2, total: 3 } })
  assert.deepEqual(visibilityTargets(blocks, true).map(r => [r.provider, r.model]), [['a', 'b/gpt-5']])
  const hide = visibilityTargets(blocks, false)
  assert.deepEqual(hide.map(r => [r.provider, r.model]), [['a/b', 'gpt-5'], ['a', 'c/gpt-5'], ['a/b', 'gpt-5-mini']])
  const providers = directoryGroups(groups, hiddenIndex(editHiddenRoutes(list, hide, false)), false)
  assert.deepEqual(providers.map(group => groupSummary(group).values), [{ total: 2 }, { total: 2 }])
  assert.deepEqual(visibilityTargets(providers, true).map(r => [r.provider, r.model]),
    [['a/b', 'gpt-5'], ['a/b', 'gpt-5-mini'], ['a', 'b/gpt-5'], ['a', 'c/gpt-5']])
  assert.deepEqual(visibilityTargets(providers, false), [])
})
