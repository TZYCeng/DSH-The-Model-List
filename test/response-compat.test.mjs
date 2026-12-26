import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeStream, registerResponseCompat } from '../lib/response-compat/index.js'

const freeze = value => {
  if (value && typeof value === 'object') for (const item of Object.values(Object.freeze(value))) freeze(item)
  return value
}

async function* from(chunks) { yield* freeze(chunks) }
async function collect(source) { return Array.fromAsync(source) }
const finish = (reason = { kind: 'stop' }) => ({ type: 'finish', reason, replayState: { response: 'adapter state' } })
const usage = { type: 'usage', usage: { inputTokens: 15, outputTokens: 4 } }
const textBlock = (parts, index = 0, final = parts.join('')) => [
  { type: 'block-start', index, blockType: 'text' },
  ...parts.map(text => ({ type: 'text-delta', index, text })),
  { type: 'block-end', index, block: { type: 'text', text: final } },
]
const toolBlock = index => [
  { type: 'block-start', index, blockType: 'tool-call' },
  { type: 'tool-call-delta', index, id: 'provider-tool', name: 'lookup', argumentsDelta: '{}' },
  { type: 'block-end', index, block: { type: 'tool-call', id: 'provider-tool', name: 'lookup', arguments: '{}' } },
]
const blocks = chunks => chunks.filter(chunk => chunk.type === 'block-end').map(chunk => chunk.block)
const send = (parts, options, config) => collect(normalizeStream(from([...textBlock(parts), usage, finish()]), options, config))
const jsonLines = records => records.map(record => JSON.stringify(record)).join('\n')
const sse = records => records.map(record => `data: ${JSON.stringify(record)}\n\n`).join('')
const capturedToolName = 'lookup'

test('separates commentary while a native reasoning block remains open', async () => {
  const start = { type: 'block-start', index: 0, blockType: 'reasoning' }
  const end = { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'native' } }
  const output = await collect(normalizeStream(from([start, { type: 'reasoning-delta', index: 0, text: 'native' },
    ...textBlock(['<thin', 'king>**sample**</thinking>answer'], 1), end, ...toolBlock(2), finish({ kind: 'tool-calls' })])))
  assert.deepEqual(blocks(output), [{ type: 'reasoning', text: '**sample**' }, { type: 'text', text: 'answer' }, end.block, toolBlock(3).at(-1).block])
  assert.deepEqual(output.filter(c => c.type === 'text-delta').map(c => c.text), ['answer'])
  assert.deepEqual(output.filter(c => c.type === 'block-start').map(c => c.index), [0, 1, 2, 3])
})

test('does not flush a partial thinking prefix when a native tool or reasoning event arrives', async () => {
  const native = [{ type: 'block-start', index: 0, blockType: 'reasoning' },
    { type: 'reasoning-delta', index: 0, text: 'native' },
    { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'native' } }]
  const raw = '<thinking>sample</thinking>answer'
  for (let split = 1; split <= raw.length; split++) {
    const [start, first, last, end] = textBlock([raw.slice(0, split), raw.slice(split)], 1)
    const tool = toolBlock(2)
    const input = [native[0], start, first, native[1], usage, native[2], ...tool, last, end, finish({ kind: 'tool-calls' })]
    const out = await collect(normalizeStream(from(input)))
    assert.deepEqual(out.filter(c => c.type === 'text-delta').map(c => c.text), ['answer'])
    assert.deepEqual(out.filter(c => c.type === 'block-start').map(c => c.index), [0, 1, 2, 3])
    assert.deepEqual(blocks(out), [{ type: 'reasoning', text: 'sample' }, { type: 'text', text: 'answer' }, native[2].block, tool[2].block])
    assert.equal(out.filter(c => c === usage).length, 1)
    assert.equal(out.find(c => c.type === 'tool-call-delta').index, 3)
  }
  const [start, first, last, end] = textBlock(['<thi', 'ng>literal'], 1)
  const plain = [start, first, ...toolBlock(2), last, end, finish()]
  assert.deepEqual(await collect(normalizeStream(from(plain))), plain)
})

test('handles trimmed final wrappers and malformed standalone commentary markers', async () => {
  const raw = '<thinking>**sample**</thinking>'
  for (const output of [await send([' '+raw+' '], {}, {}), await collect(normalizeStream(from([...textBlock([' '+raw+' '], 0, raw), finish()])))]) {
    assert.deepEqual(blocks(output).filter(b => b.text.trim()), [{ type: 'reasoning', text: '**sample**' }])
    assert.ok(!output.some(c => c.type === 'text-delta' && c.text.trim()))
  }
  assert.deepEqual(blocks(await send(['<thin', 'king)'])), [{ type: 'reasoning', text: '[…]' }])
  assert.deepEqual(blocks(await send(['<thinking>**sample**'])), [{ type: 'reasoning', text: '**sample**' }])
  assert.deepEqual(blocks(await send(['<thinking) example'])), [{ type: 'text', text: '<thinking) example' }])
  assert.deepEqual(blocks(await send(['`<thinking>example</thinking>`'])), [{ type: 'text', text: '`<thinking>example</thinking>`' }])
})

const observation = { type: 'text', text: '工具记录（外部响应，仅供查看）："lookup"\n' }
const verifiedOptions = freeze({ provider: 'relay', model: 'model', tools: [{ name: capturedToolName, parameters: {} }] })

function assertObservational(output, expected) {
  assert.deepEqual(blocks(output), expected)
  assert.ok(output.every(chunk => chunk.type !== 'tool-call-delta' && chunk.blockType !== 'tool-call'))
  assert.equal(output.find(chunk => chunk.type === 'usage'), usage)
  assert.deepEqual(output.at(-1), { type: 'finish', reason: { kind: 'stop' } })
}

test('uses one waterfall continuation and returns the Cordis disposer', async () => {
  let listener, nextCalls = 0
  const disposer = () => { listener = undefined }
  const ctx = { on(event, callback) { assert.equal(event, 'llm/stream'); listener = callback; return disposer } }
  assert.equal(registerResponseCompat(ctx, {}), disposer)
  const request = freeze({ provider: 'untouched', model: 'untouched', messages: [] })
  const input = [...textBlock(['hello']), finish()]
  assert.deepEqual(await collect(listener(request, () => { nextCalls++; return from(input) })), input)
  assert.equal(nextCalls, 1)
  disposer()
  const disabled = registerResponseCompat(ctx, { enabled: false })
  disabled()
  assert.equal(listener, undefined)
})

test('normalizes paired leading tags across delta boundaries and preserves native tools', async () => {
  const nativeTool = toolBlock(1)
  const output = await collect(normalizeStream(from([
    ...textBlock(['<TH', 'INK>plan</thi', 'NK>', 'answer']),
    ...nativeTool, usage, finish({ kind: 'tool-calls' }),
  ])))
  assert.deepEqual(blocks(output), [{ type: 'reasoning', text: 'plan' }, { type: 'text', text: 'answer' }, nativeTool.at(-1).block])
  assert.deepEqual(output.filter(chunk => chunk.type === 'block-start').map(chunk => chunk.index), [0, 1, 2])
  assert.equal(output.find(chunk => chunk.type === 'tool-call-delta').argumentsDelta, '{}')
  assert.equal(output.find(chunk => chunk.type === 'usage'), usage)
  assert.deepEqual(output.at(-1), { type: 'finish', reason: { kind: 'tool-calls' } })
})

test('forwards unmodified native metadata, interleaved blocks, and usage in their original order', async () => {
  const nativeReasoning = [
    { type: 'block-start', index: 8, blockType: 'reasoning' },
    { type: 'reasoning-delta', index: 8, text: '<think>native</think>' },
    { type: 'block-end', index: 8, block: { type: 'reasoning', text: '<think>native</think>' } },
  ]
  const text = textBlock(['<think>hello</think>'], 12)
  const input = [text[0], nativeReasoning[0], usage, nativeReasoning[1], text[1], text[2], nativeReasoning[2], ...toolBlock(20), finish({ kind: 'tool-calls' })]
  const output = await collect(normalizeStream(from(input)))
  assert.deepEqual(output, input)
  for (let index = 0; index < input.length; index++) assert.equal(output[index], input[index])
})

test('preserves ordinary prose, code, unpaired tags, corrected final text, and bounded candidates', async () => {
  for (const [parts, final, config] of [
    [['before ', '<think>literal</think>']],
    [['```xml\n', '<think>literal</think>\n```']],
    [['<think>not closed']],
    [['<think>x</think><analysis>still open']],
    [['<think>old</think>'], 'canonical text'],
    [['<think>over limit</think>'], undefined, { maxStructuredChars: 8 }],
    [['<think>disabled</think>'], undefined, { reasoningTags: false }],
    [['{"anything":"ordinary JSON"}']],
    [['data: not an envelope']],
  ]) {
    const input = [...textBlock(parts, 2, final), usage, finish()]
    assert.deepEqual(await collect(normalizeStream(from(input), {}, config)), input)
  }
  let requested = 0
  async function* ordinary() {
    for (const chunk of [...textBlock(['hello', ' world']), finish()]) { requested++; yield chunk }
  }
  const output = normalizeStream(ordinary())[Symbol.asyncIterator]()
  assert.equal((await output.next()).value.type, 'block-start')
  assert.equal(requested, 2)
  await output.return()
})

test('leaves the native Messages relay entirely in control of its own response stream', async () => {
  const source = from([...textBlock(['<think>literal</think>']), ...toolBlock(1), finish({ kind: 'tool-calls' })])
  assert.equal(normalizeStream(source, { provider: 'tml-relay-demo' }), source)
})

test('leaves incomplete and mixed external envelopes visible as original text', async () => {
  for (const raw of [
    jsonLines([{ type: 'response.output_text.delta', delta: 'partial' }, { type: 'response.output_text.done', text: 'partial' }]),
    jsonLines([{ type: 'response.completed', response: { id: 'resp_1', status: 'completed', output: [] } }, { type: 'response.in_progress' }]),
    jsonLines([{ type: 'system', subtype: 'init' }, { type: 'stream_event', event: { type: 'message_start' } }, { type: 'result', subtype: 'success', result: 'partial' }]),
  ]) {
    const input = [...textBlock([raw]), usage, finish()]
    assert.deepEqual(await collect(normalizeStream(from(input))), input)
  }
})

test('decodes external Claude Code stream-json and deduplicates streamed assistant messages', async () => {
  const record = event => ({ type: 'stream_event', event })
  const content = [
    { type: 'thinking', thinking: 'ponder' }, { type: 'text', text: 'answer' },
    { type: 'tool_use', id: 'external', name: capturedToolName, input: { secret: 'omit' } },
  ]
  const protocol = jsonLines([
    { type: 'system', subtype: 'init' },
    record({ type: 'message_start', message: { id: 'message-id' } }),
    ...content.flatMap((content_block, index) => [
      record({ type: 'content_block_start', index, content_block }), record({ type: 'content_block_stop', index }),
    ]),
    record({ type: 'message_stop' }),
    { type: 'assistant', message: { id: 'message-id', role: 'assistant', content } },
    { type: 'result', subtype: 'success', result: 'answer', usage: { output_tokens: 700 } },
  ])
  const output = await send([protocol.slice(0, 17), protocol.slice(17)], verifiedOptions)
  assertObservational(output, [{ type: 'reasoning', text: 'ponder' }, { type: 'text', text: 'answer' }, observation])
  assert.ok(!JSON.stringify(output).includes('omit'))
})

test('supports Anthropic JSON and SSE thinking/text/tool observations', async () => {
  const content = [
    { type: 'thinking', thinking: 'ponder' }, { type: 'text', text: 'answer' },
    { type: 'tool_use', id: 'external', name: capturedToolName, input: { x: 1 } },
  ]
  const result = { type: 'message', id: 'msg_1', role: 'assistant', content, stop_reason: 'tool_use' }
  const expected = [{ type: 'reasoning', text: 'ponder' }, { type: 'text', text: 'answer' }, observation]
  assertObservational(await send([JSON.stringify(result)], verifiedOptions), expected)
  const embeddedStream = sse([
    { type: 'message_start' },
    ...content.flatMap((content_block, index) => [
      { type: 'content_block_start', index, content_block }, { type: 'content_block_stop', index },
    ]),
    { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
    { type: 'message_stop' },
  ])
  assertObservational(await send([embeddedStream], verifiedOptions), expected)
})

test('decodes CR-only and mixed SSE line endings without splitting CRLF inside an event', async () => {
  const first = ': keepalive\revent: message\rdata: {"object":"chat.completion.chunk",'
  const rest = 'data: "choices":[{"delta":{"content":"answer"}}]}'
  const stop = 'data: {"object":"chat.completion.chunk","choices":[{"delta":{},"finish_reason":"stop"}]}'
  const done = 'data: [DONE]'
  for (const parts of [
    [first, '\r' + rest + '\r\r' + stop + '\r\r' + done],
    [first + '\r', '\n' + rest + '\r', '\r\n' + stop + '\n\r' + done],
  ]) {
    assertObservational(await send(parts, verifiedOptions), [{ type: 'text', text: 'answer' }])
  }
})

test('supports OpenAI Chat SSE and a completed Responses envelope', async () => {
  const choice = (delta, finish_reason = null) => ({ object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] })
  const chat = sse([
    choice({ role: 'assistant', reasoning_content: 'ponder' }), choice({ content: 'answer' }),
    choice({ tool_calls: [{ index: 0, type: 'function', function: { name: 'look', arguments: '{' } }] }),
    choice({ tool_calls: [{ index: 0, function: { name: 'up', arguments: '}' } }] }),
    choice({}, 'tool_calls'),
  ]) + 'data: [DONE]\n\n'
  const response = {
    id: 'resp_1', object: 'response', status: 'completed', output: [
      { type: 'reasoning', summary: [{ type: 'summary_text', text: 'ponder' }] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'answer' }] },
      { type: 'function_call', status: 'completed', id: 'func_1', call_id: 'call_1', name: capturedToolName, arguments: '{}' },
    ],
  }
  const expected = [{ type: 'reasoning', text: 'ponder' }, { type: 'text', text: 'answer' }, observation]
  assertObservational(await send([chat], verifiedOptions), expected)
  assertObservational(await send([JSON.stringify(response)], verifiedOptions), expected)
  assertObservational(await send([sse([{ type: 'response.completed', response }])], verifiedOptions), expected)
})

test('Responses max_output_tokens keeps completed output without exposing an unfinished function call', async () => {
  for (const status of ['incomplete', 'in_progress']) {
    const response = {
      id: 'resp_cut', object: 'response', status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' },
      output: [
        { type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'answer' }] },
        { type: 'function_call', id: 'func_cut', status, name: capturedToolName, arguments: '{"secret":"unfinished' },
      ],
    }
    const stream = sse([{ type: 'response.incomplete', response }])
    for (const parts of [[JSON.stringify(response)], [stream.slice(0, 3), stream.slice(3)]]) {
      assert.deepEqual(await send(parts, verifiedOptions), [
        ...textBlock(['answer']), usage, { type: 'finish', reason: { kind: 'max-tokens' } },
      ])
    }
  }
})

test('preserves upstream failures, cancellation, throws, and early consumer closure', async () => {
  const body = JSON.stringify({ object: 'response', id: 'external', status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'answer' }] }] })
  for (const reason of [
    { kind: 'error', failure: { code: 'quota', message: 'Quota', status: 429, providerRetryAfterMs: 1337 } },
    { kind: 'aborted', failure: { code: 'ABORTED', message: 'Cancelled' } },
    { kind: 'max-tokens' },
  ]) {
    const input = [...textBlock([body]), usage, finish(reason)]
    const output = await collect(normalizeStream(from(input)))
    assert.deepEqual(output, input)
    assert.equal(output.at(-1), input.at(-1))
  }
  const controller = new AbortController()
  controller.abort()
  const input = [...textBlock([body]), finish()]
  assert.deepEqual(await collect(normalizeStream(from(input), { signal: controller.signal })), input)
  const error = new Error('original adapter exception')
  const pending = textBlock(['<thi']).slice(0, 2)
  async function* throwing() { yield* pending; throw error }
  const iterator = normalizeStream(throwing())[Symbol.asyncIterator]()
  assert.equal((await iterator.next()).value, pending[0])
  assert.equal((await iterator.next()).value, pending[1])
  await assert.rejects(iterator.next(), failure => failure === error)
  let closed = false
  async function* closable() { try { yield* textBlock(['already plain']) } finally { closed = true } }
  for await (const chunk of normalizeStream(closable())) { assert.equal(chunk.type, 'block-start'); break }
  assert.equal(closed, true)
})

test('emits an actual failure or cancellation for recognized contained failures', async () => {
  const captured = await send([JSON.stringify({ object: 'response', status: 'failed', id: 'resp_1', error: { code: 'server_error', message: 'From server' } })])
  assert.deepEqual(captured, [usage, { type: 'finish', reason: { kind: 'error', failure: { code: 'server_error', message: 'From server' } } }])
  const cancelled = await send([JSON.stringify({ object: 'response', status: 'cancelled', id: 'resp_1' })])
  assert.equal(cancelled.at(-1).reason.kind, 'aborted')
})

const allowCalls = { allowJsonToolCalls: true }
const lookup = { name: 'lookup', parameters: { type: 'object', properties: { x: { type: 'integer' } }, required: ['x'], additionalProperties: false } }
const callEnvelope = (...calls) => JSON.stringify({
  type: 'message', role: 'assistant', id: 'message', stop_reason: 'tool_use',
  content: calls.map(call => ({ type: 'tool_use', id: 'call', name: 'lookup', input: { x: 1 }, ...call })),
})

test('JSON tool conversion requires explicit opt-in and a matching declaration', async () => {
  const raw = callEnvelope({})
  const options = { tools: [lookup] }
  assertObservational(await send([raw], options), [observation])
  assertObservational(await send([raw], options, { allowJsonToolCalls: false }), [observation])
  const parts = [raw.slice(0, 2), raw.slice(2, -3), raw.slice(-3)]
  const output = await send(parts, options, allowCalls)
  const tool = { type: 'tool-call', name: 'lookup', id: 'call', arguments: JSON.stringify({ x: 1 }) }
  assert.deepEqual(output, [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id: tool.id, name: tool.name, argumentsDelta: tool.arguments },
    { type: 'block-end', index: 0, block: tool }, usage, { type: 'finish', reason: { kind: 'tool-calls' } },
  ])
})

test('missing, unknown, ambiguous, duplicate and invalid JSON calls remain original text', async () => {
  for (const [raw, tools] of [
    [callEnvelope({}), undefined], [callEnvelope({}), []],
    [callEnvelope({ name: 'other' }), [lookup]], [callEnvelope({}), [lookup, { ...lookup, name: 'functions.lookup' }]],
    [callEnvelope({ id: '' }), [lookup]], [callEnvelope({}, {}), [lookup]],
    [callEnvelope({ input: { x: 'one' } }), [lookup]], [callEnvelope({ input: {} }), [lookup]],
    [callEnvelope({ input: { x: 1, y: 2 } }), [lookup]],
  ]) assert.deepEqual(await send([raw], { tools }, allowCalls), [...textBlock([raw]), usage, finish()])
})

test('native tools, cancellation, disabled parsing and limits suppress JSON conversion', async () => {
  const raw = callEnvelope({}), options = { tools: [lookup] }
  const native = [...textBlock([raw]), ...toolBlock(1), usage, finish({ kind: 'tool-calls' })]
  assert.deepEqual(await collect(normalizeStream(from(native), options, allowCalls)), native)
  const input = [...textBlock([raw]), usage, finish()]
  for (const config of [{ enabled: false }, { structuredJson: false }, { maxStructuredChars: raw.length - 1 }]) {
    assert.deepEqual(await send([raw], options, { ...allowCalls, ...config }), input)
  }
  assert.deepEqual(await send([raw], { ...options, signal: AbortSignal.abort() }, allowCalls), input)
})

test('fragmented OpenAI tool deltas are assembled once, only after a terminal choice', async () => {
  const chunk = (delta, finish_reason = null) => ({ object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason }] })
  const steps = [
    chunk({ tool_calls: [{ index: 0, id: 'call', type: 'function', function: { name: 'look', arguments: '{"x":' } }] }),
    chunk({ tool_calls: [{ index: 0, function: { name: 'up', arguments: '1}' } }] }),
  ]
  const partial = sse(steps)
  const options = { tools: [lookup] }
  assert.deepEqual(await send([partial], options, allowCalls), [...textBlock([partial]), usage, finish()])
  const raw = sse([...steps, chunk({}, 'tool_calls')])
  const output = await send([raw.slice(0, 1), raw.slice(1, 8), raw.slice(8)], options, allowCalls)
  assert.deepEqual(blocks(output), [{ type: 'tool-call', name: 'lookup', id: 'call', arguments: JSON.stringify({ x: 1 }) }])
  assert.equal(output.filter(chunk => chunk.type === 'tool-call-delta').length, 1)
})

test('Codex completed records deduplicate across chunks and never execute observed activity', async () => {
  const item = { type: 'item.completed', item: { id: 'a', type: 'agent_message', text: 'answer' } }
  const raw = jsonLines([{ type: 'turn.started' }, { type: 'item.completed', item: { id: 'b', type: 'reasoning', text: 'plan' } },
    item, item, { type: 'item.completed', item: { id: 'c', type: 'mcp_tool_call', name: 'lookup' } }, { type: 'turn.completed' }])
  const output = await send([raw.slice(0, 5), raw.slice(5)], { tools: [lookup] }, allowCalls)
  assert.deepEqual(blocks(output).slice(0, 2), [{ type: 'reasoning', text: 'plan' }, { type: 'text', text: 'answer' }])
  assert.equal(blocks(output).length, 3)
  assert.equal(blocks(output)[2].type, 'text')
  assert.equal(output.at(-1).reason.kind, 'stop')
})
