import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { registerMediaBridge } from '../lib/native-media/bridge.js'
import { registerNativeMedia } from '../lib/native-media/index.js'
import { MAX_MEDIA_BYTES } from '../lib/native-media/codec.js'

const wave = Buffer.from('524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000', 'hex')
const video = Buffer.from('1a45dfa3874282847765626d18538067ff1654ae6b85ae838381011f43b67587a3858100008000', 'hex')
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const file = (name = 'voice.wav', bytes = wave) => ({ type: 'file', attachment: { name, bytes: bytes.length, attachmentId: digest(bytes) } })
const text = text => ({ type: 'text', text })
const user = (id, ...content) => ({ role: 'user', source: { kind: 'user' }, id, content })
const selection = { provider: 'local-test', model: 'offline' }
const agent = (id = 'main') => ({ session: { id, header: { origin: 'user' } } })
const stop = { type: 'finish', reason: { kind: 'stop' } }
const handle = ref => `handle: ${ref.name}`
const project = messages => messages.map(m => ({ ...m, content: m.content.map(b => b.type === 'file' ? text(handle(b.attachment)) : b) }))
const collect = iterable => Array.fromAsync(iterable)
const current = () => user('fresh', text('start'), file(), text('middle'), file('clip.webm', video), text('end'))

class Adapter {
  async * streamWithSnapshot(request, snapshot) {
    await Promise.resolve()
    const model = snapshot.models.getModel(request.provider, request.model)
    yield* snapshot.models.streamSimple(model, request.messages, { signal: request.signal })
  }
}
function setup(t, { api = 'openai-completions', adapter = new Adapter(), alter, read, active = true } = {}) {
  const events = {}, reads = [], payloads = [], disposers = []
  const scope = {
    on(name, handler) { events[name] = handler }, effect(register) { disposers.push(register()) },
    llm: { adapters: new Map([[selection.provider, { adapter }]]), fileRequestText: handle },
    get(name) {
      assert.equal(name, 'attachments')
      return { async * readFileStream(ref, signal) {
        reads.push(ref.name)
        if (read) return yield* read(ref, signal)
        const bytes = ref.name.endsWith('.wav') ? wave : video
        yield bytes.subarray(0, 5); yield bytes.subarray(5)
      } }
    },
  }
  const models = Object.freeze({
    getModel: (provider, id) => ({ provider, id, api }),
    async * streamSimple(model, messages, options) {
      let payload = api === 'google-generative-ai'
        ? { contents: messages.map(({ role, content }) => ({ role, parts: content.map(({ text }) => ({ text })) })) }
        : { messages: messages.map(({ role, content }) => ({ role, content })) }
      if (alter) alter(payload, model, options)
      if (options.onPayload) payload = await options.onPayload(payload, model)
      payloads.push(payload)
      yield stop
    },
  })
  let disable
  registerMediaBridge({ scope, isEnabled: () => active, onDisable(fn) { disable = fn } }, {
    PiAiAdapter: Adapter, isAgentLoopRequest: request => request.loop === true,
  })
  t.after(() => disposers.forEach(dispose => dispose()))
  async function claim(messages, who = agent(), decision = { kind: 'enter', messages }) {
    const { signal } = new AbortController()
    await events['agent/pre-step']({ agent: who, messages, modelSelection: selection, signal }, async () => decision)
    return { ...selection, sessionId: who.session.id, signal, messages, loop: true }
  }
  function stream(request) {
    return events['llm/stream'](Object.freeze(request), async function* () {
      const projected = { ...request, messages: project(request.messages) }
      yield* adapter.streamWithSnapshot(projected, Object.freeze({ models }))
    })
  }
  return { claim, stream, reads, payloads, adapter, disable() { active = false; disable() } }
}

test('only fresh user file positions become Chat media; handles in text/history and normal files remain text', async t => {
  const h = setup(t)
  const message = current()
  message.content.push(text(handle(file().attachment)), file('notes.pdf'))
  const request = await h.claim([message])
  request.messages = [user('old', file()), message, { ...user('context', file()), source: { kind: 'runtime-context' } }]
  const before = structuredClone(request.messages)
  assert.deepEqual(await collect(h.stream(request)), [stop])
  assert.deepEqual(h.reads, ['voice.wav', 'clip.webm'])
  const [old, now, other] = h.payloads[0].messages
  assert.deepEqual(old.content, other.content)
  assert.deepEqual(now.content, [text('start'), { type: 'input_audio', input_audio: { data: wave.toString('base64'), format: 'wav' } },
    text('middle'), { type: 'video_url', video_url: { url: 'data:video/webm;base64,' + video.toString('base64') } },
    text('end'), text('handle: voice.wav'), text('handle: notes.pdf')])
  assert.deepEqual(request.messages, before)
  assert.equal(Object.hasOwn(h.adapter, 'streamWithSnapshot'), false)
  await collect(h.stream(request))
  assert.equal(h.reads.length, 2)
})

test('Gemini inlineData preserves original bytes and MIME', async t => {
  const h = setup(t, { api: 'google-generative-ai' })
  await collect(h.stream(await h.claim([current()])))
  const parts = h.payloads[0].contents[0].parts
  assert.deepEqual(parts[1].inlineData, { mimeType: 'audio/wav', data: wave.toString('base64') })
  assert.deepEqual(parts[3].inlineData, { mimeType: 'video/webm', data: video.toString('base64') })
})

test('subagent, recall, tool, injected, rejected, disabled and path input never authorize content', async t => {
  const h = setup(t)
  const child = agent(); child.session.header.origin = 'subagent'
  for (const request of [await h.claim([current()], child), await h.claim([{ ...current(), source: { kind: 'relay' } }]),
    await h.claim([{ ...current(), role: 'tool' }]), await h.claim([], agent(), { kind: 'enter', messages: [current()] }),
    await h.claim([current()], agent(), { kind: 'reject' }), await h.claim([current()], agent(), { kind: 'enter', messages: [] }),
    await h.claim([user('path', file('/a.wav'), text('b.mp4'))])]) {
    await collect(h.stream(request))
  }
  const request = await h.claim([current()])
  for (const changes of [{ loop: false }, { purpose: 'title' }, { model: 'other' }, { sessionId: 'other' }, { signal: new AbortController().signal }]) {
    await collect(h.stream({ ...request, ...changes }))
  }
  h.disable()
  await collect(h.stream(request))
  assert.deepEqual(h.reads, [])
})

test('mismatched refs, duplicate identities and size violations fail before reading', async t => {
  const h = setup(t)
  const tooBig = current(); tooBig.content[1].attachment.bytes = MAX_MEDIA_BYTES + 1
  const tooMany = user('many', ...Array.from({ length: 17 }, () => file()))
  const total = current(); total.content[1].attachment.bytes = total.content[3].attachment.bytes = MAX_MEDIA_BYTES
  for (const request of [await h.claim([tooBig]), await h.claim([tooMany]), await h.claim([total]),
    { ...await h.claim([current()]), messages: [current(), current()] },
    { ...await h.claim([current()]), messages: [user('fresh', text('start'), file('changed.wav'))] }]) {
    assert.equal((await collect(h.stream(request)))[0].reason.kind, 'error')
  }
  assert.deepEqual(h.reads, [])
  assert.deepEqual(h.payloads, [])
})

test('unknown adapters and protocols, payload drift, missing or repeated markers never upload', async t => {
  class OtherAdapter extends Adapter {}
  const other = setup(t, { adapter: new OtherAdapter() })
  assert.equal((await collect(other.stream(await other.claim([current()]))))[0].reason.kind, 'error')
  assert.equal(other.payloads.length, 0)
  for (const options of [{ api: 'openai-responses' }, { alter: (_, m) => { m.id = 'other' } },
    { alter: body => { body.messages[0].role = 'tool' } }, { alter: body => body.messages[0].content.splice(1, 1) },
    { alter: body => body.messages.push(body.messages[0]) }]) {
    const h = setup(t, options)
    await assert.rejects(collect(h.stream(await h.claim([current()]))), /Native media/)
    assert.equal(h.reads.length + h.payloads.length, 0)
    assert.equal(Object.hasOwn(h.adapter, 'streamWithSnapshot'), false)
  }
})

test('corruption, partial reads and backend errors never produce a partial upload or leak error details', async t => {
  for (const read of [async function* () { yield wave.subarray(1) }, async function* () { yield Buffer.alloc(wave.length) },
    async function* () { yield Buffer.alloc(wave.length + 1) }, async function* () { throw new Error('private storage detail') }]) {
    const h = setup(t, { read })
    await assert.rejects(collect(h.stream(await h.claim([current()]))), e => /Native media/.test(e.message) && !e.message.includes('private'))
    assert.equal(h.payloads.length, 0)
  }
})

test('interleaved streams on the same instance keep references isolated; disable aborts in-flight reads', async t => {
  const h = setup(t)
  const a = await h.claim([user('id1', file())]), b = await h.claim([user('id2', file('clip.webm', video))], agent('second'))
  await Promise.all([collect(h.stream(a)), collect(h.stream(b)), collect(h.stream({ ...a, loop: false }))])
  assert.deepEqual(h.payloads.map(p => p.messages[0].content[0].type).sort(), ['input_audio', 'text', 'video_url'])
  assert.equal(Object.hasOwn(h.adapter, 'streamWithSnapshot'), false)
  const cancel = setup(t, { async *read(_, signal) { yield wave.subarray(0, 2); cancel.disable(); assert.ok(signal.aborted); yield wave.subarray(2) } })
  await assert.rejects(collect(cancel.stream(await cancel.claim([current()]))), /cancelled/)
  assert.equal(cancel.payloads.length, 0)
  assert.equal(Object.hasOwn(cancel.adapter, 'streamWithSnapshot'), false)
})

const install = process.env.TML_TEST_DSH_INSTALL
for (const api of ['openai-completions', 'google-generative-ai']) {
  test('installed DSH prepared adapter and real SDK onPayload, offline: ' + api, { skip: !install, timeout: 10000 }, async t => {
    const load = createRequire(resolve(install, 'package.json'))
    const { PiAiAdapter } = load('@deepseek-ai/dsh-llm-pi-ai')
    const { LlmRuntime, markAgentLoopRequest } = load('@deepseek-ai/dsh-llm')
    const { Context } = load('@deepseek-ai/cordis')
    const ctx = new Context()
    t.after(() => ctx.fiber.dispose())
    await ctx.plugin(LlmRuntime)
    const store = { async *readFileStream(ref) { yield ref.name === 'clip.webm' ? video : wave }, fileHostPath() { return undefined } }
    ctx.provide('attachments', store)
    const model = { api, provider: selection.provider, id: selection.model, name: 'Offline', baseUrl: 'https://invalid.invalid',
      input: ['text'], reasoning: false, contextWindow: 32000, maxTokens: 1024,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }
    const profile = { modelErrors: new Map(), configuredMaxTokens: new Map(), streamIdleTimeoutMs: 5000 }
    const profiles = new Map([[model.provider, profile]])
    const adapter = new PiAiAdapter({ profiles: () => profiles, resolveApiKey: async () => undefined })
    const { pathToFileURL } = await import('node:url')
    const sdk = await import(pathToFileURL(resolve(install, '../../@earendil-works/pi-ai/dist/api', api + '.lazy.js')).href)
    const protocol = (api === 'openai-completions' ? sdk.openAICompletionsApi : sdk.googleGenerativeAIApi)()
    let observed, attempts = 0
    // An isolated SDK transport and a forced stop in the payload callback:
    // no network, no ambient auth, no provider configured in a real profile.
    adapter.snapshot = { profiles, models: {
      getModel: () => model,
      streamSimple(target, context, options) {
        const convert = options.onPayload
        assert.equal(typeof convert, 'function')
        return protocol.streamSimple(target, context, { ...options, apiKey: crypto.randomUUID(),
          fetch: async () => { attempts++; throw new Error('Unexpected transport') },
          async onPayload(body, m) {
            observed = JSON.parse(JSON.stringify(await convert(body, m)))
            throw new Error('Offline stop')
          },
        })
      },
    } }
    ctx.llm.registerAdapter([model.provider], adapter)
    registerNativeMedia({ scope: ctx, isEnabled: () => true, onDisable: () => () => {} })
    const messages = [user('current', text('listen'), file(), text('watch'), file('clip.webm', video))]
    const signal = new AbortController().signal
    const decision = await ctx.waterfall('agent/pre-step', { agent: agent(), modelSelection: selection, messages, signal }, async () => ({ kind: 'enter', messages }))
    assert.equal(decision.kind, 'enter')
    const prepared = await ctx.llm.prepareCall(selection, signal)
    const request = markAgentLoopRequest(Object.freeze({ ...prepared.config, sessionId: 'main', signal, messages }))
    const output = await collect(prepared.stream(request))
    assert.equal(attempts, 0)
    assert.equal(output.at(-1)?.reason?.kind, 'error')
    assert.ok(observed, 'the real SDK reached its offline body boundary')
    const chat = api === 'openai-completions'
    const blocks = chat ? observed.messages.at(-1).content : observed.contents.at(-1).parts
    assert.equal(chat ? blocks.at(-3).input_audio.data : blocks.at(-3).inlineData.data, wave.toString('base64'))
    if (chat) assert.equal(blocks.at(-1).video_url.url, 'data:video/webm;base64,' + video.toString('base64'))
    else assert.deepEqual(blocks.at(-1).inlineData, { mimeType: 'video/webm', data: video.toString('base64') })
    assert.equal(Object.hasOwn(adapter, 'streamWithSnapshot'), false)
  })
}
