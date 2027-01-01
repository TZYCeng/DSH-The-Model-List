import test from 'node:test'
import assert from 'node:assert/strict'
import { checkerDetails } from '../client-src/checker-progress.mjs'

const t = (key, values) => [key, values]

test('only the visible running batches are retained, in order, with the exact overflow count', () => {
  const batches = Array.from({ length: 10000 }, (_, i) => ({ status: i % 2 ? 'running' : 'done' }))
  const result = checkerDetails({ batches }, true, 'public', t)
  assert.deepEqual(result.activeBatches, [batches[1], batches[3], batches[5]])
  assert.equal(result.moreBatches, 4997)
  const stopped = checkerDetails({ batches }, false, 'public', t)
  assert.deepEqual(stopped.activeBatches, [])
  assert.equal(stopped.moreBatches, 0)
})

test('source totals respect an explicit zero and do not count pending sources', () => {
  const sources = ['ok', 'empty', 'pending', 'http', 'bad-json', 'failed', 'too-large'].map(status => ({ status }))
  const details = checkerDetails({ sources }, false, 'public', t)
  assert.equal(details.complete, 2)
  assert.equal(details.sourceFailures, 4)
  assert.equal(checkerDetails({ sources, sourceFailures: 0 }, false, 'public', t).sourceFailures, 0)
  const initial = checkerDetails(undefined, false, 'public', t)
  assert.equal(initial.complete, 0)
  assert.equal(initial.sourceFailures, 0)
})

test('progress routing respects mode and omits unused search backends', () => {
  const data = { phase: 'public', catalogMatches: 3, publicReliable: 2, searchBackends: { 'host-web': 2 } }
  const details = checkerDetails(data, true, 'public', t)
  assert.deepEqual(details.routing, [['checker.catalogMatches', { count: 3 }], ['checker.reliable', { count: 2 }]])
  assert.deepEqual(details.searchBackends, [['checker.searchBackend.host-web', { count: 2 }]])
  assert.deepEqual(checkerDetails(data, true, 'checker', t).routing, [])
})
