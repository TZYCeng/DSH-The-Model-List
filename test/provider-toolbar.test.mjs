import assert from 'node:assert/strict'
import test from 'node:test'
import { providerChoices, syncSelection } from '../client-src/provider-toolbar.mjs'

const choices = providerChoices([{ id: 'a', name: 'Shared' }, { id: 'b', name: 'Shared' }, { id: 'c' }])
const noop = () => {}
function fixture(syncProvider) {
  const state = { epoch: 4 }
  const refreshes = []
  return { state, getSnapshot: () => state, refreshes, syncProvider, afterChange: options => refreshes.push(options) }
}

test('provider choices come only from eligible entries; duplicates and blank IDs cannot enlarge scope', () => {
  assert.deepEqual(providerChoices(undefined), [])
  assert.deepEqual(providerChoices([null, {}, { id: ' ' }, ...choices, { id: 'a' }]), [
    { id: 'a', name: 'Shared (a)' }, { id: 'b', name: 'Shared (b)' }, { id: 'c', name: 'c' },
  ])
})

test('a selected provider cannot fall back to syncing all when it disappears', async () => {
  const calls = []
  const catalog = fixture(id => { calls.push(id); return { added: 0, removed: 1, kept: 2 } })
  const signal = new AbortController().signal
  assert.equal(await syncSelection(catalog, 4, choices, 'gone', signal, noop), null)
  assert.deepEqual(calls, [])
  assert.equal(catalog.refreshes.length, 0)
  const result = await syncSelection(catalog, 4, choices, 'b', signal, noop)
  assert.deepEqual(calls, ['b'])
  assert.deepEqual(result, { total: 1, added: 0, removed: 1, failed: [] })
  assert.deepEqual(catalog.refreshes, [{ fresh: false }])
})

test('all providers run serially, continue after a failure and refresh the catalog once', async () => {
  const calls = [], progress = []
  const gate = Promise.withResolvers()
  const catalog = fixture(async id => {
    calls.push(id)
    if (id === 'a') await gate.promise
    if (id === 'b') throw new Error('unavailable')
    return { added: id === 'a' ? 2 : 1, removed: 1, kept: 1 }
  })
  const result = syncSelection(catalog, 4, choices, '', new AbortController().signal, step => progress.push(step.done))
  assert.deepEqual(calls, ['a'])
  gate.resolve()
  assert.deepEqual(await result, { total: 3, added: 3, removed: 2, failed: ['Shared (b)'] })
  assert.deepEqual(calls, ['a', 'b', 'c'])
  assert.deepEqual(progress, [0, 1, 2, 3])
  assert.deepEqual(catalog.refreshes, [{ fresh: false }])
})

test('cancellation or a new Host prevents remaining requests, refreshes and stale results', async () => {
  for (const cancel of [true, false]) {
    const controller = new AbortController()
    const calls = []
    const catalog = fixture((id, signal) => {
      calls.push([id, signal])
      if (cancel) controller.abort()
      else catalog.state.epoch++
      return { added: 1, removed: 0, kept: 0 }
    })
    assert.equal(await syncSelection(catalog, 4, choices, '', controller.signal, noop), null)
    assert.deepEqual(calls, [['a', controller.signal]])
    assert.deepEqual(catalog.refreshes, [])
  }
})

test('invalid counts are not shown as a success and refresh failures are distinct', async () => {
  const catalog = fixture(() => ({ added: 2, removed: -1 }))
  catalog.afterChange = async () => { throw new Error('unavailable') }
  const result = await syncSelection(catalog, 4, choices, 'c', new AbortController().signal, noop)
  assert.deepEqual(result, { total: 1, added: 0, removed: 0, failed: ['c'], refreshFailed: true })
})
