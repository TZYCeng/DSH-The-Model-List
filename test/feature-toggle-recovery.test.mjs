import test from 'node:test'
import assert from 'node:assert/strict'
import { canStartFeatureRequest, resolveFeatureRequest } from '../client-src/feature-toggle-recovery.mjs'
import { createWriteBarrier } from '../lib/feature-write-barrier.js'

const id = 'command-mode'
const change = { id, enabled: true }
const manifest = enabled => ({ writable: true, features: [{ id, enabled }] })
function scenario(...responses) {
  const calls = []
  const controller = new AbortController()
  const request = async (path, signal, payload) => {
    calls.push([path, payload])
    assert.equal(signal.aborted, false)
    const response = responses.shift()
    if (response instanceof Error) throw response
    return response
  }
  const run = (action = 'change', payload = change) => resolveFeatureRequest(request, controller.signal, action, action === 'manage' ? undefined : payload)
  return { calls, controller, run }
}
test('confirmed change needs no second request', async () => {
  const s = scenario(manifest(true))
  assert.deepEqual(await s.run(), { state: manifest(true), outcome: 'confirmed' })
  assert.equal(s.calls.length, 1)
})
for (const lost of [new Error(), undefined, {}, manifest(false), manifest(null), { writable: true, features: [] }]) {
  test('uncertain receipt triggers one authoritative read, not another write', async () => {
    const s = scenario(lost, manifest(true))
    assert.deepEqual(await s.run(), { state: manifest(true), outcome: 'refreshed' })
    assert.deepEqual(s.calls, [['/features/change', change], ['/features/manage', undefined]])
  })
}
test('readback reflects actual state even when intent differs', async () => {
  const s = scenario(new Error(), manifest(false))
  assert.deepEqual(await s.run(), { state: manifest(false), outcome: 'refreshed' })
})
test('conflict is never promoted to a successful write', async () => {
  const s = scenario(Object.assign(new Error(), { status: 409 }), manifest(true))
  assert.deepEqual(await s.run(), { state: manifest(true), outcome: 'rejected' })
})
test('failed readback has no usable snapshot; retry only reads', async () => {
  const s = scenario(new Error(), new Error(), manifest(false))
  assert.deepEqual(await s.run(), { outcome: 'unknown' })
  assert.deepEqual(await s.run('manage'), { state: manifest(false), outcome: 'confirmed' })
  assert.deepEqual(s.calls.map(([path]) => path), ['/features/change', '/features/manage', '/features/manage'])
})
test('malformed readback is unknown', async () => {
  const s = scenario(undefined, manifest(null))
  assert.deepEqual(await s.run(), { outcome: 'unknown' })
})
test('abort during readback cannot publish stale state', async () => {
  const s = scenario(new Error(), new Promise(() => {}))
  const result = s.run()
  await new Promise(resolve => setImmediate(resolve))
  s.controller.abort()
  assert.deepEqual(await result, { outcome: 'aborted' })
  assert.equal(s.calls.length, 2)
})
test('guide state is separate from feature rows', async () => {
  const state = { ...manifest(false), guide: [], guideEnabled: true }
  const s = scenario(state)
  assert.equal((await s.run('change', { id: 'verification-guide', enabled: true })).outcome, 'confirmed')
  assert.equal(s.calls.length, 1)
})
test('read waits for all earlier writes, including a late failure', async () => {
  const barrier = createWriteBarrier()
  let release, fail
  const first = barrier.write(() => new Promise(resolve => { release = resolve }))
  const second = barrier.write(() => new Promise((_, reject) => { fail = reject }))
  const events = []
  const read = barrier.read(() => events.push('read'))
  release()
  await first
  assert.deepEqual(events, [])
  fail(new Error())
  await assert.rejects(second)
  await read
  assert.deepEqual(events, ['read'])
})

test('stalled writes cannot cause stale reads or block forever', async () => {
  const barrier = createWriteBarrier(1)
  let release
  const pending = barrier.write(() => new Promise(resolve => { release = resolve }))
  assert.equal(await barrier.read(() => 'stale', () => 'unavailable'), 'unavailable')
  release()
  await pending
  assert.equal(await barrier.read(() => 'ready'), 'ready')
})

test('write timeout starts an independent read and never retries a write', async () => {
  const signals = []
  const request = (path, signal) => {
    signals.push(signal)
    return path === '/features/manage' ? manifest(false) : new Promise(() => {})
  }
  const result = await resolveFeatureRequest(request, new AbortController().signal, 'change', change, 5)
  assert.equal(result.outcome, 'refreshed')
  assert.deepEqual(signals.map(item => item.aborted), [true, false])
})

test('readback timeout leaves no writable snapshot', async () => {
  const request = () => new Promise(() => {})
  const result = await resolveFeatureRequest(request, new AbortController().signal, 'change', change, 5)
  assert.deepEqual(result, { outcome: 'unknown' })
})

test('in-flight, stale and unknown states block mutations; only a fresh read unlocks', () => {
  const previous = manifest(false), current = manifest(true)
  assert.equal(canStartFeatureRequest({}, change, previous, previous), false)
  assert.equal(canStartFeatureRequest({}, undefined, previous, previous), false)
  assert.equal(canStartFeatureRequest(null, change, previous, null), false)
  assert.equal(canStartFeatureRequest(null, change, previous, current), false)
  assert.equal(canStartFeatureRequest(null, change, null, null), false)
  assert.equal(canStartFeatureRequest(null, undefined, null, null), true)
  assert.equal(canStartFeatureRequest(null, change, current, current), true)
  current.writable = false
  assert.equal(canStartFeatureRequest(null, change, current, current), false)
})
