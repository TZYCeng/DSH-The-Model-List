import test from 'node:test'
import assert from 'node:assert/strict'
import { updatePacksForEpoch, canSetVisibility, directoryWritable, sameVisibilityTargets, runDirectoryWrite } from '../client-src/settings-visibility.mjs'
import { editHiddenRoutes, hiddenIndex } from '../client-src/visibility-codec.mjs'

const left = { provider: 'east', model: 'shared', kind: 'chat' }
const right = { ...left, provider: 'west' }
const picture = { ...left, model: 'illustration', kind: 'image' }
function shown(list, route) {
  const reloaded = hiddenIndex(JSON.parse(JSON.stringify(list)))
  return !reloaded.hasRoute(route.provider, route.model, route.kind, route.name)
}

test('hide, reload and restore only the selected provider', () => {
  const hidden = editHiddenRoutes([], [left], false)
  assert.equal(shown(hidden, left), false)
  assert.equal(shown(hidden, right), true)
  assert.equal(shown(editHiddenRoutes(hidden, [left], true), left), true)
})

test('default-hidden route can be explicitly shown and hidden again', () => {
  assert.equal(shown([], picture), false)
  const visible = editHiddenRoutes([], [picture], true)
  assert.equal(shown(visible, picture), true)
  const closed = editHiddenRoutes(visible, [picture], false)
  assert.equal(shown(closed, picture), false)
  assert.equal(shown(closed, left), true)
})

test('legacy slash collisions do not merge independently hidden routes', () => {
  const first = { provider: 'one/two', model: 'three' }
  const second = { provider: 'one', model: 'two/three' }
  const hidden = editHiddenRoutes([], [first], false)
  assert.equal(shown(hidden, first), false)
  assert.equal(shown(hidden, second), true)
})

test('filtered bulk confirmation ignores order but detects scope or metadata changes', () => {
  const selected = [left, right]
  assert.ok(sameVisibilityTargets(selected, [right, left]))
  assert.ok(!sameVisibilityTargets(selected, [left, left]))
  assert.ok(!sameVisibilityTargets(selected, [right, picture]))
  assert.ok(!sameVisibilityTargets(selected, [right, { ...left, kind: 'audio' }]))
  const saved = editHiddenRoutes([], [left, picture], false)
  assert.equal([left, right, picture].filter(row => shown(saved, row)).length, 1)
  assert.ok(shown(saved, right))
})

test('old directory remains read-only until recovery', () => {
  const state = { status: 'ready' }
  for (const field of ['refreshing', 'pending', 'stale']) assert.ok(!directoryWritable({ ...state, [field]: true }))
  assert.ok(!directoryWritable({ status: 'error' }))
  assert.ok(directoryWritable(state))
})

test('recovery restores only authorized visibility writes under takeover', () => {
  const directory = { status: 'ready' }
  const snapshot = { status: 'ready', writable: true }
  assert.ok(!canSetVisibility({ ...directory, stale: true }, snapshot, {}))
  assert.ok(!canSetVisibility(directory, snapshot, { takeover: false }))
  assert.ok(!canSetVisibility(directory, { ...snapshot, writable: false }, {}))
  assert.ok(!canSetVisibility(directory, { ...snapshot, pending: true }, {}))
  assert.ok(canSetVisibility(directory, snapshot, { takeover: true }))
  assert.ok(canSetVisibility(directory, snapshot, {}))
})

test('pack updates ignore a previous connection before settings unmount', () => {
  const received = []
  let epoch = 1
  const catalog = { getSnapshot: () => ({ epoch }) }
  const optional = { update: rows => received.push(rows) }
  const previous = epoch++
  updatePacksForEpoch(catalog, previous, optional, [{ enabled: false }])
  updatePacksForEpoch(catalog, epoch, optional, [{ enabled: true }])
  updatePacksForEpoch(catalog, previous, optional, [])
  assert.deepEqual(received, [[{ enabled: true }]])
  updatePacksForEpoch(catalog, epoch, optional, [])
  assert.equal(received.length, 2)
  assert.deepEqual(received[1], [])
})

function harness() {
  const snapshot = { epoch: 1 }
  const lock = { current: null }
  const events = []
  const run = work => runDirectoryWrite(lock, snapshot.epoch, { getSnapshot: () => snapshot }, work,
    job => events.push(job ? 'busy' : 'ready'), error => events.push(error ? 'failed' : 'clear'), 'save')
  return { snapshot, events, run }
}

test('ignore a second click until first write finishes and allow a later retry', async () => {
  const { events, run } = harness()
  const first = run(() => true)
  await run(() => assert.fail())
  await first
  await run(() => false)
  assert.deepEqual(events, ['busy', 'clear', 'ready', 'busy', 'clear', 'ready', 'failed'])
  await run(() => true)
  assert.deepEqual(events.slice(-3), ['busy', 'clear', 'ready'])
})

test('reconnect fences a late rejection and preserves the new lock', async () => {
  const { events, snapshot, run } = harness()
  const old = Promise.withResolvers()
  const current = Promise.withResolvers()
  const first = run(() => old.promise)
  snapshot.epoch++
  const second = run(() => current.promise)
  old.reject(new Error())
  await first
  await run(() => assert.fail())
  assert.deepEqual(events, ['busy', 'clear', 'busy', 'clear'])
  current.resolve(true)
  await second
  assert.equal(events.at(-1), 'ready')
})
