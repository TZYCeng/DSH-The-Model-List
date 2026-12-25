import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createRequire, registerHooks } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { Config, apply, inject } from '../relay-host.js'

// The normal project suite has no required DSH peer. The same production
// modules can instead be loaded against Desktop's real ASAR-aware runtime.
const INSTALL = process.env.TML_TEST_DSH_INSTALL
const peer = '@deepseek-ai/dsh-llm'
let peerUrl
if (INSTALL) {
  peerUrl = pathToFileURL(createRequire(resolve(INSTALL, 'package.json')).resolve(peer)).href
} else {
  try { peerUrl = import.meta.resolve(peer) } catch {
    peerUrl = 'data:text/javascript,' + encodeURIComponent(`
      export class LlmError extends Error {
        constructor(message, code, options) { super(message); this.code = code; this.status = options?.status }
      }
      export class LlmAdapter {
        imageRequestTarget(provider, model, ref) { return {width: ref.width, height: ref.height, maxBytes: ref.bytes} }
      }
      export function attributionHeaders() { return {'user-agent':'test-dsh'} }
    `)
  }
}
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === peer) return { url: peerUrl, shortCircuit: true }
    return next(specifier, context)
  },
})
const runtime = await import(peerUrl)
const provider = 'tml-relay-local'
const model = 'relay-model'
const tool = { name: 'lookup', description: 'Look up a word', parameters: { type: 'object' } }
const user = text => ({ role: 'user', content: [{ type: 'text', text }] })
const options = extra => ({ provider, model, messages: [user('hello')], ...extra })
const collect = async iterable => { const chunks = []; for await (const chunk of iterable) chunks.push(chunk); return chunks }
const settings = (url, extra) => ({ routes: [{ id: 'local', baseURL: url, apiKeyRef: 'RELAY_TEST_KEY', models: [{ id: model, image: true, contextWindow: 200000, maxTokens: 2048 }], ...extra }] })

function context() {
  let adapter
  let reads = 0
  let credential = 'sample-test-key'
  const signals = []
  const images = []
  const ctx = {
    credentials: { async resolve(ref) { assert.equal(ref, 'RELAY_TEST_KEY'); reads++; return { value: credential } } },
    attachments: { async readImageRequest(ref, target, signal) {
      signals.push(signal)
      images.push([ref, target])
      return { mediaType: 'image/webp', data: new Uint8Array([1, 2, 3]) }
    } },
    effect(init) { this.dispose = init() },
    llm: { registerAdapter(providers, value) {
      assert.deepEqual(providers, [provider]); assert.ok(value instanceof runtime.LlmAdapter)
      adapter = value
      return () => { adapter = undefined }
    } },
  }
  return { ctx, get adapter() { return adapter }, get reads() { return reads }, images, signals, set key(value) { credential = value } }
}

async function serve(t, handler) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })
  return `http://127.0.0.1:${server.address().port}`
}

const sse = event => `event: ${event.type}\r\ndata: ${JSON.stringify(event)}\r\n\r\n`
const start = usage => ({ type: 'message_start', message: { content: [], usage } })
const begin = (index, content_block) => ({ type: 'content_block_start', index, content_block })
const delta = (index, value) => ({ type: 'content_block_delta', index, delta: value })
const end = index => ({ type: 'content_block_stop', index })
const stop = (stop_reason, usage) => ({ type: 'message_delta', delta: { stop_reason }, usage })
const done = { type: 'message_stop' }

function send(res, frames) {
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
  const payload = Buffer.from(': keepalive\r\n\r\n' + frames.map(sse).join(''))
  // split a multibyte character across deliberate writes
  const split = payload.indexOf(Buffer.from('思')) + 1
  res.write(payload.subarray(0, split))
  setImmediate(() => res.end(payload.subarray(split)))
}

const normal = [start({ input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 20, cache_creation_input_tokens: 30 }),
  begin(0, { type: 'thinking', thinking: '', signature: '' }), delta(0, { type: 'thinking_delta', thinking: '思考' }),
  delta(0, { type: 'signature_delta', signature: 'wire-signature' }), end(0),
  begin(1, { type: 'redacted_thinking', data: 'opaque-token' }), end(1),
  begin(2, { type: 'text', text: '' }), delta(2, { type: 'text_delta', text: 'answer' }), end(2),
  stop('end_turn', { output_tokens: 7, cache_read_input_tokens: 20 }), done]

test('default route configuration imports and runs without touching Host services', async () => {
  assert.deepEqual(Config({}), { routes: [] })
  const trap = new Proxy({}, { get() { throw Error('unexpected service access') } })
  await apply(trap, Config({}))
  assert.equal((await import('../relay-host.js')).apply, apply)
})

test('only explicit API-key routes can register and all are validated before registration', async () => {
  const trap = new Proxy({}, { get() { throw Error('unexpected service access') } })
  for (const url of ['http://example.com', 'ftp://localhost', 'http://localhost.evil', 'http://127.0.0.1@evil.test',
    'https://user:pass@example.com', 'https://api.example.com/path?key=secret', 'https://api.example.com/path#fragment']) {
    await assert.rejects(apply(trap, settings(url)), /baseURL/)
  }
  await assert.rejects(apply(trap, settings('https://example.com', { apiKeyRef: undefined })), /API key reference/)
  await assert.rejects(apply(trap, settings('https://example.com', { apiKey: 'raw', headers: {} })), /Invalid fields/)
  const { routes } = settings('https://example.com')
  await assert.rejects(apply(trap, { routes: [...routes, ...routes] }), /Duplicate/)
})

test('loopback wire request, separated thinking, signed replay, cache counts and key rotation', async t => {
  const requests = []
  const base = await serve(t, async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk
    requests.push({ path: req.url, headers: req.headers, payload: JSON.parse(raw) })
    send(res, normal)
  })
  const state = context()
  await apply(state.ctx, Config(settings(`${base}/gateway/v1`, { promptCaching: true })))
  assert.equal(state.reads, 0)
  const { adapter } = state
  assert.deepEqual(await adapter.listModels(provider), [{ provider, id: model, name: model, inputModalities: ['text', 'image'] }])
  assert.deepEqual((await adapter.resolveModel(provider, model)).context, { contextWindow: 200000 })
  const signal = new AbortController().signal
  const ref = { width: 3, height: 4, bytes: 5 }
  const opt = options({ system: 'system instructions', temperature: 0, stop: ['END'], tools: [tool], signal,
    messages: [{ role: 'user', content: [...user('hello').content, { type: 'image', attachment: ref }] }] })
  const chunks = await collect(adapter.stream(opt))
  assert.deepEqual(chunks.filter(c => c.type === 'reasoning-delta').map(c => c.text), ['思考'])
  assert.deepEqual(chunks.filter(c => c.type === 'text-delta').map(c => c.text), ['answer'])
  assert.deepEqual(chunks.find(c => c.type === 'usage')?.usage, { inputTokens: 10, outputTokens: 7, totalTokens: 67, cacheReadTokens: 20, cacheWriteTokens: 30 })
  const target = runtime.LlmAdapter.prototype.imageRequestTarget.call(adapter, provider, model, ref)
  const limits = 'maxImageBytes' in target ? { maxImageBytes: 5, imageTargetBytes: 5 } : { maxBytes: 5 }
  assert.deepEqual(state.images, [[ref, { width: 3, height: 4, ...limits }]])
  assert.deepEqual(state.signals, [signal])
  if (runtime.BlockAssembler) {
    const assembler = new runtime.BlockAssembler()
    for (const chunk of chunks) assembler.push(chunk)
    assert.deepEqual(assembler.replayState, chunks.at(-1).replayState)
  }
  state.key = 'rotated-test-key'
  const assistant = { role: 'assistant', content: chunks.filter(c => c.type === 'block-end').map(c => c.block),
    source: { provider, model, replayState: chunks.at(-1).replayState } }
  await collect(adapter.stream({ ...opt, messages: [user('hello'), assistant, user('again')] }))
  assert.equal(state.reads, 2)
  const [first, second] = requests
  assert.equal(first.path, '/gateway/v1/messages')
  assert.equal(first.headers['x-api-key'], 'sample-test-key')
  assert.equal(second.headers['x-api-key'], 'rotated-test-key')
  assert.equal(first.headers['anthropic-version'], '2023-06-01')
  assert.equal(first.headers['user-agent'], runtime.attributionHeaders()['user-agent'])
  for (const name of ['anthropic-beta', 'authorization', 'cookie', 'x-app']) assert.equal(first.headers[name], undefined)
  assert.equal(first.payload.max_tokens, 2048)
  assert.equal(first.payload.temperature, 0)
  assert.deepEqual(first.payload.stop_sequences, ['END'])
  assert.deepEqual(first.payload.messages[0].content[1], { type: 'image', source: { type: 'base64', media_type: 'image/webp', data: 'AQID' } })
  assert.deepEqual(first.payload.tools, second.payload.tools)
  assert.deepEqual(first.payload.system, second.payload.system)
  assert.equal(JSON.stringify(second.payload).match(/"cache_control"/g).length, 2)
  assert.deepEqual(second.payload.messages[1].content, [{ type: 'thinking', thinking: '思考', signature: 'wire-signature' },
    { type: 'redacted_thinking', data: 'opaque-token' }, { type: 'text', text: 'answer' }])
  state.ctx.dispose()
  assert.equal(state.adapter, undefined)
})

test('native tool-use and result history round trip without executing any tool', async t => {
  const requests = []
  const toolFrames = [start({ input_tokens: 1 }), begin(0, { type: 'tool_use', id: 'toolu_a', name: 'lookup', input: {} }),
    delta(0, { type: 'input_json_delta', partial_json: '{"word":' }), delta(0, { type: 'input_json_delta', partial_json: '"apple"}' }),
    end(0), stop('tool_use', { output_tokens: 4 }), done]
  const base = await serve(t, async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk
    requests.push(JSON.parse(raw))
    send(res, requests.length === 1 ? toolFrames : normal)
  })
  const state = context()
  await apply(state.ctx, settings(base))
  const opts = options({ tools: [tool], system: 'no markers by default' })
  const chunks = await collect(state.adapter.stream(opts))
  const call = chunks.find(c => c.type === 'block-end').block
  assert.deepEqual(chunks.at(-1), { type: 'finish', reason: { kind: 'tool-calls' } })
  assert.deepEqual(call, { type: 'tool-call', id: 'toolu_a', name: 'lookup', arguments: '{"word":"apple"}' })
  await collect(state.adapter.stream({ ...opts, messages: [...opts.messages,
    { role: 'assistant', content: [call] }, { role: 'tool', toolCallId: call.id, isError: true, content: user('not found').content },
    user('continue')] }))
  assert.equal(JSON.stringify(requests[0]).includes('cache_control'), false)
  assert.deepEqual(requests[1].messages.slice(1), [
    { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_a', name: 'lookup', input: { word: 'apple' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_a', content: user('not found').content, is_error: true }, ...user('continue').content] },
  ])
})

test('rejects redirects without forwarding keys and unsupported input before I/O', async t => {
  let hits = 0
  const destination = await serve(t, (req, res) => { hits++; res.end('unexpected') })
  let requests = 0
  const base = await serve(t, (req, res) => { requests++; res.writeHead(307, { location: destination }); res.end() })
  const state = context()
  await apply(state.ctx, settings(base))
  for (const extra of [{ reasoningEffort: 'high' }, { model: 'undeclared' }, { temperature: 2 }, { tools: [{ ...tool, deferLoading: true }] },
    { messages: [{ role: 'user', content: [{ type: 'file', attachment: {} }] }] },
    { messages: [user('hello'), { role: 'assistant', content: user('prefill').content }] }]) {
    await assert.rejects(collect(state.adapter.stream(options(extra))), { code: 'INVALID_REQUEST' })
  }
  assert.equal(state.reads, 0)
  assert.equal(requests, 0)
  state.key = ''
  await assert.rejects(collect(state.adapter.stream(options())), { code: 'INVALID_CREDENTIAL' })
  assert.equal(requests, 0)
  state.key = 'synthetic'
  await assert.rejects(collect(state.adapter.stream(options())), { code: 'HTTP_307' })
  assert.equal(requests, 1)
  assert.equal(hits, 0)
})

test('SSE errors, missing terminal events and unoffered tools reject', async t => {
  let frames
  const base = await serve(t, (_req, res) => send(res, frames))
  const state = context()
  await apply(state.ctx, settings(base))
  frames = [start(), { type: 'error', error: { type: 'overloaded_error', message: 'private upstream material' } }]
  await assert.rejects(collect(state.adapter.stream(options())), { code: 'SERVER', message: 'Messages provider reported a streaming error' })
  frames = [start(), stop('end_turn')]
  await assert.rejects(collect(state.adapter.stream(options())), { code: 'MALFORMED_RESPONSE' })
  frames = [start(), begin(0, { type: 'tool_use', id: 'toolu_a', name: 'undeclared', input: {} }), end(0), stop('tool_use'), done]
  await assert.rejects(collect(state.adapter.stream(options({ tools: [tool] }))), { code: 'MALFORMED_RESPONSE' })
  frames = [start(), begin(0, { type: 'server_tool_use', id: 'toolu_b', name: 'lookup', input: {} }), end(0), stop('tool_use'), done]
  await assert.rejects(collect(state.adapter.stream(options({ tools: [tool] }))), { code: 'MALFORMED_RESPONSE' })
})

test('Messages refusal emits merged cumulative usage once before CONTENT_REFUSED', async t => {
  let frames = [
    start({ input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 20, cache_creation_input_tokens: 30 }),
    stop(null, { output_tokens: 3, cache_read_input_tokens: 25 }),
    stop('refusal', { output_tokens: 7, cache_creation_input_tokens: 35 }), done,
  ]
  const base = await serve(t, (_req, res) => send(res, frames))
  const state = context()
  await apply(state.ctx, settings(base))
  const stream = state.adapter.stream(options())
  assert.deepEqual((await stream.next()).value, {
    type: 'usage', usage: { inputTokens: 10, outputTokens: 7, cacheReadTokens: 25, cacheWriteTokens: 35, totalTokens: 77 },
  })
  await assert.rejects(stream.next(), { code: 'CONTENT_REFUSED' })
  assert.equal((await stream.next()).done, true)

  frames = [start(), stop('refusal')]
  await assert.rejects(state.adapter.stream(options()).next(), { code: 'CONTENT_REFUSED' })
})

test('aborting a live stream interrupts the SSE body and request', async t => {
  const base = await serve(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(sse(start()) + sse(begin(0, { type: 'text', text: 'partial' })))
  })
  const state = context()
  await apply(state.ctx, settings(base))
  const controller = new AbortController()
  const iterable = state.adapter.stream(options({ signal: controller.signal }))
  assert.deepEqual((await iterable.next()).value, { type: 'block-start', index: 0, blockType: 'text' })
  controller.abort()
  await assert.rejects(collect(iterable), { name: 'AbortError' })
})

test('real DSH service registers the Host adapter and normalizes failures', { skip: !INSTALL, timeout: 2500 }, async t => {
  const cordisUrl = pathToFileURL(createRequire(resolve(INSTALL, 'package.json')).resolve('@deepseek-ai/cordis')).href
  const { Context } = await import(cordisUrl)
  const base = await serve(t, (_req, res) => send(res, normal))
  const ctx = new Context()
  ctx.plugin(runtime.LlmRuntime)
  const state = context()
  ctx.provide('credentials', state.ctx.credentials)
  ctx.provide('attachments', state.ctx.attachments)
  await new Promise((done, reject) => {
    ctx.plugin({ inject, apply: async pluginCtx => {
      try {
        await apply(pluginCtx, settings(base))
        const llm = pluginCtx.llm
        assert.deepEqual(llm.listProviders(), [{ id: provider, name: provider }])
        const chunks = await collect(llm.stream(options()))
        assert.equal(chunks.at(-1).reason.kind, 'stop')
        assert.deepEqual((await collect(llm.stream(options({ reasoningEffort: 'high' })))).at(-1).reason.failure.code, 'UNSUPPORTED_REASONING_EFFORT')
        assert.deepEqual((await collect(llm.stream(options({ temperature: 2 })))).at(-1).reason.failure.code, 'INVALID_REQUEST')
        done()
      } catch (error) { reject(error) }
    } })
  })
})

test.after(() => hooks.deregister())
