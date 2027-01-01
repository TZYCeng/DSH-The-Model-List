import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeStream } from '../lib/response-compat/index.js'
import { decodeStructured } from '../lib/response-compat/structured.js'

const jsonl = records => records.map(record => JSON.stringify(record)).join('\n')
const item = (type, id, text) => ({ type, item: { id, type: 'agent_message', text } })
const turn = [{ type: 'turn.started' }, item('item.completed', 'one', 'A')]
const done = { type: 'turn.completed' }
const chat = (delta, finish_reason) => ({ object: 'chat.completion.chunk', choices: [{ delta, finish_reason }] })
const tools = [{ name: 'sum', parameters: { type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] } }]
const fragment = (args, id, name) => ({ tool_calls: [{ index: 0, id, function: { name, arguments: args } }] })
const first = chat(fragment('{"n":', 'one', 'sum'))

async function run(records, signal) {
  const raw = jsonl(records)
  const source = [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: raw },
    { type: 'block-end', index: 0, block: { type: 'text', text: raw } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
  const events = await Array.fromAsync(normalizeStream(source, { signal, tools }, { allowJsonToolCalls: true }))
  const blocks = events.filter(e => e.type === 'block-end').map(e => e.block)
  return { source, events, blocks, kind: events.at(-1).reason.kind }
}

test('completed turn with interleaved item lifecycle', async () => {
  const result = await run([...turn, item('item.started', 'two'), item('item.updated', 'two'), item('item.completed', 'two', 'B'), done])
  assert.equal(result.kind, 'stop')
  assert.equal(result.blocks.map(b => b.text).join(''), 'AB')
})

for (const type of ['item.started', 'item.updated']) {
  test(`do not silently discard ${type} after completion`, async () => {
    const records = [...turn, item(type, 'two'), done]
    const result = await run(records)
    assert.deepEqual(result.events, result.source)
    assert.equal(decodeStructured(jsonl(records.slice(0, -1))), undefined)
  })
}

test('a started turn cannot end at an item completion', () => {
  assert.equal(decodeStructured(jsonl(turn)), undefined)
})

test('mixed content and refusal are both retained', async () => {
  const result = await run([chat({ content: 'A', refusal: 'B' }), chat({ refusal: 'C' }, 'stop')])
  assert.equal(result.blocks[0].text, 'ABC')
})

for (const [stop, kind] of [['length', 'max-tokens'], ['content_filter', 'error'], ['error', 'error'], ['cancelled', 'aborted']]) {
  test(`partial tools never dispatch on ${stop}`, async () => {
    const result = await run([first, chat({ refusal: 'B' }, stop)])
    assert.equal(result.kind, kind)
    assert.deepEqual(result.blocks, [{ type: 'text', text: 'B' }])
  })
}

test('complete argument fragments dispatch once only after a normal tool finish', async () => {
  const result = await run([first, chat(fragment('2}'), 'tool_calls')])
  assert.equal(result.kind, 'tool-calls')
  assert.deepEqual(result.blocks, [{ type: 'tool-call', name: 'sum', id: 'one', arguments: '{"n":2}' }])
})

test('conflicting tool fragment IDs leave the original stream untouched', async () => {
  const result = await run([first, chat(fragment('2}', 'two'), 'tool_calls')])
  assert.deepEqual(result.events, result.source)
})

test('cancelled outer streams and unknown finishes remain untouched', async () => {
  const cancelled = await run([...turn, done], AbortSignal.abort())
  assert.deepEqual(cancelled.events, cancelled.source)
  const unknown = await run([chat({ content: 'A' }, 'unsupported')])
  assert.deepEqual(unknown.events, unknown.source)
})

test('Responses refusal fragments defer to the final message without duplicating text', async () => {
  const content = [{ type: 'output_text', text: 'A' }, { type: 'refusal', refusal: 'B' }]
  const output = [{ type: 'message', role: 'assistant', content }]
  const result = await run([
    { type: 'response.refusal.delta', delta: 'B' },
    { type: 'response.refusal.done', refusal: 'B' },
    { type: 'response.completed', response: { id: 'one', status: 'completed', output } },
  ])
  assert.equal(result.blocks.map(b => b.text).join(''), 'AB')
})

test('Codex cancellation retains completed text but never reports success', async () => {
  const result = await run([...turn, { type: 'turn.cancelled' }])
  assert.equal(result.kind, 'aborted')
  assert.equal(result.blocks[0].text, 'A')
})
