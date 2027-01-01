import assert from 'node:assert/strict'
import test from 'node:test'
import { directoryGroups, groupVisibility } from '../client-src/directory-groups.mjs'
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

test('mixed group counts effective visibility and offers both changes without already-correct or stale routes', () => {
  const view = list => groupVisibility(directoryGroups(catalog, hiddenIndex(list), false)[0])
  const { summary, actions } = view(initial)
  assert.deepEqual(summary, { key: 'group.count', values: { enabled: 2, total: 5, hidden: 3 } })
  const [show, hide] = actions
  assert.deepEqual(actions.map(action => [action.key, action.visible, action.routes.length]), [
    ['group.showAll', true, 3], ['group.hideAll', false, 2],
  ])
  assert.deepEqual(show.routes.map(r => r.model), ['chat-b', 'gpt-image-2', 'outside'])
  assert.deepEqual(hide.routes.map(r => r.model), ['chat-a', 'chat-c'])
  for (const action of actions) {
    const changed = editHiddenRoutes(initial, action.routes, action.visible)
    assert.ok(changed.includes('missing/stale'))
    const after = view(changed)
    assert.deepEqual(after.summary.values, { enabled: action.visible ? 5 : 0, total: 5, hidden: action.visible ? 0 : 5 })
    assert.deepEqual(after.actions.map(next => [next.visible, next.routes.length]), [[!action.visible, 5]])
  }
})

test('search and visibility changes move only matching routes between the two action lists', () => {
  const view = (list, visibility = 'all') => {
    const hidden = hiddenIndex(list)
    const filtered = computeFilteredGroups(catalog, { hidden, query: ' CHAT- ', filter: 'chat', visibility })
    return directoryGroups(filtered, hidden, false).map(block => groupVisibility(block, { activeFilters: true, allCount: 5 }))
  }
  const [{ summary, actions }] = view(initial)
  assert.deepEqual(summary, { key: 'group.matchCount', values: { matches: 3, total: 5, enabled: 2, hidden: 1 } })
  const [show, hide] = actions
  assert.equal(show.key, 'group.showFiltered')
  assert.equal(hide.key, 'group.hideFiltered')
  assert.deepEqual(view(initial, 'disabled')[0].actions, [show])
  assert.deepEqual(view(initial, 'enabled')[0].actions, [hide])
  const changed = editHiddenRoutes(initial, hide.routes, hide.visible)
  assert.deepEqual(view(changed, 'enabled'), [])
  assert.deepEqual(view(changed, 'disabled')[0].actions[0].routes.map(r => r.model), ['chat-a', 'chat-b', 'chat-c'])
  assert.deepEqual(editHiddenRoutes(initial, show.routes, show.visible), ['first/outside', 'missing/stale'])
})

test('family groups count routes separately from providers and retain exact identities when switching back', () => {
  const groups = [
    { id: 'a/b', models: [{ id: 'gpt-5' }, { id: 'gpt-5-mini' }] },
    { id: 'a', models: [{ id: 'b/gpt-5' }, { id: 'c/gpt-5' }] },
  ]
  const list = editHiddenRoutes([], [{ provider: 'a', model: 'b/gpt-5' }], false)
  const [block] = directoryGroups(computeFilteredGroups(groups, { family: 'GPT' }), hiddenIndex(list), true)
  const { summary, actions } = groupVisibility(block, { byModel: true, activeFilters: true, allCount: 2 })
  assert.deepEqual(summary, { key: 'directory.family.count', values: { count: 2, enabled: 2, total: 3, hidden: 1 } })
  const [show, hide] = actions
  assert.deepEqual(show.routes.map(r => [r.provider, r.model]), [['a', 'b/gpt-5']])
  assert.deepEqual(hide.routes.map(r => [r.provider, r.model]), [['a/b', 'gpt-5'], ['a', 'c/gpt-5']])
  const changed = editHiddenRoutes(list, hide.routes, hide.visible)
  const providers = directoryGroups(groups, hiddenIndex(changed), false)
  assert.deepEqual(providers.map(group => groupVisibility(group).summary.values), [
    { enabled: 1, total: 2, hidden: 1 }, { enabled: 0, total: 2, hidden: 2 },
  ])
  assert.equal(providers[0].shown[0].model, 'gpt-5-mini')
})
