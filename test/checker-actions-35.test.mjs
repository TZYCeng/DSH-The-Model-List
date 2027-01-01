import test from 'node:test'
import assert from 'node:assert/strict'
import { createCheckerActions } from '../client-src/checker-actions.mjs'

function panel() {
  const state = { epoch: 1, snapshot: { state: { runId: 1 } }, pending: false }
  const actions = createCheckerActions({ getSnapshot: () => state }, state.epoch)
  const errors = []
  const perform = operation => actions.perform(operation, message => errors.push(message))
  return { state, actions, errors, perform }
}

test('checker reports current failures, not cancellation or success', async () => {
  const { perform, errors } = panel()
  await perform(() => { throw new Error('start failed') })
  await perform(async () => { throw new Error('cancel failed') })
  await perform(() => { throw Object.assign(new Error(), { name: 'AbortError' }) })
  await perform(async () => {})
  assert.deepEqual(errors, ['start failed', 'cancel failed'])
})

test('checker rejects calls bound to a previous host before dispatch', async () => {
  const { state, perform, errors } = panel()
  state.epoch++
  let calls = 0
  await perform(() => { calls++ })
  assert.equal(calls, 0)
  assert.deepEqual(errors, [])
})

test('an older failure cannot clear a newer operation or overwrite its result', async () => {
  for (const oldestFirst of [true, false]) {
    const { perform, errors } = panel()
    let failFirst, failSecond
    const first = perform(() => new Promise((_, reject) => { failFirst = reject }))
    const second = perform(() => new Promise((_, reject) => { failSecond = reject }))
    if (oldestFirst) {
      failFirst(new Error('obsolete'))
      await first
      assert.deepEqual(errors, [])
    }
    failSecond(new Error('current'))
    await second
    if (!oldestFirst) {
      failFirst(new Error('obsolete'))
      await first
    }
    assert.deepEqual(errors, ['current'])
  }
})

test('checker ignores late failure after disposal, reconnection, run change, or another pending write', async () => {
  for (const change of [
    ({ actions }) => actions.invalidate(),
    ({ state }) => { state.epoch++ },
    ({ state }) => { state.snapshot.state.runId++ },
    ({ state }) => { state.pending = true },
  ]) {
    const current = panel()
    let fail
    const done = current.perform(() => new Promise((_, reject) => { fail = reject }))
    change(current)
    fail(new Error('obsolete'))
    await done
    assert.deepEqual(current.errors, [])
  }
})
