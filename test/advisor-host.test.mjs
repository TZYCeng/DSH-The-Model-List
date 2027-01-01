import test from 'node:test'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { setImmediate as settle } from 'node:timers/promises'
import { registerAdvisor } from '../lib/advisor/index.js'
import { DEADLINE } from '../lib/advisor/review.js'
import { createHash } from 'node:crypto'
import { registerMediaBridge } from '../lib/native-media/bridge.js'

const text = value => ({ type: 'text', text: value })
const human = value => ({ role: 'user', source: { kind: 'user' }, content: [text(value)] })
const finish = kind => ({ type: 'finish', reason: { kind } })
const reply = 'Check the final row as well.'
const task = 'Fix the reversed ordering in the table.'
const neverRead = () => { throw new Error('unsupported data access') }
function makeAgent(id, header = {}) {
  return { id, session: { id, header, get events() { return neverRead() }, deriveMessages: neverRead },
    get model() { return neverRead() } }
}

// A closed, in-memory model of the documented DSH hooks. No sockets, profile,
// installation or service lookups, transport logs or environment reads.
function host(t, options = {}) {
  const a = makeAgent('a'), b = makeAgent('b'), child = makeAgent('child', { origin: 'subagent' })
  const live = new Map([a, b, child].map(agent => [agent.id, agent]))
  const hooks = {}, disposers = [], requests = []
  const state = { enabled: true, restricted: false, listed: true, live, requests, a, b }
  const ctx = {
    agents: { get: id => live.get(id) },
    tools: {
      include(source) { if (options.conflict) throw new Error('conflict'); state.source = source },
      getRegistration: (name, agent) => state.restricted ? undefined : state.source.get(name, agent)
    },
    on(event, callback) { hooks[event] = callback },
    effect(start) { disposers.push(start()) }
  }
  const scope = { inject(names, mount) { assert.deepEqual(names, ['agents', 'tools']); mount(ctx) },
    llm: {
      async isModelInCatalog(provider, model) { return provider === 'catalog' && model === 'review' && await state.listed },
      async *stream(request) {
        requests.push(request)
        if (state.response) { yield *state.response(request); return }
        yield { type: 'reasoning-delta', get text() { return neverRead() } }
        yield { type: 'block-end', block: { type: 'reasoning', get text() { return neverRead() } } }
        yield { type: 'text-delta', text: reply }
        yield { type: 'block-end', block: text(reply) }
        yield finish('stop')
      }
    } }
  const connection = { fetch: { register(route) { state.route = route; return () => { state.route = undefined } } } }
  registerAdvisor({ scope, connection, isEnabled: () => state.enabled,
    onDisable(fn) { state.disable = fn; return () => { state.disable = undefined } } })
  const dispose = () => { for (const stop of disposers.splice(0).reverse()) stop() }
  t.after(dispose)
  async function post(fields = {}, headers = {}) {
    const request = new Request('https://local.invalid' + state.route.path, { method: 'POST',
      headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ action: 'get', sessionId: 'a', ...fields }) })
    const response = await state.route.fetch(request)
    return { status: response.status, ...await response.json() }
  }
  async function set(mode, fields = {}) {
    const { value } = await post()
    return post({ action: 'set', mode, provider: 'catalog', model: 'review', revision: value.revision, consent: true, ...fields })
  }
  const emit = (type, data = {}, session = a.session) => hooks['session/event'](session, { type, data })
  const controller = new AbortController()
  const { signal } = controller
  const pre = (step, messages = [], kind = 'enter') => hooks['agent/pre-step']({ agent: a, turn: 1, step, messages, signal },
    async () => kind === 'enter' ? { kind, messages, startsRequestSeries: true } : { kind })
  const begin = async (goal = task) => {
    emit('turn/start', { turn: 1 })
    const message = human(goal)
    await pre(1, [message]); emit('step/start', { turn: 1, step: 1 }); emit('user/message', message)
  }
  const assistant = (step, progress = 'I traced this to sorting.') => emit('assistant/message', { turn: 1, step,
    message: { role: 'assistant', source: { kind: 'model' }, content: [text(progress),
      { type: 'reasoning', get text() { return neverRead() } }, { type: 'tool-call', get arguments() { return neverRead() } }] } })
  const call = (step, name = 'advisor', callId = 'primary') => emit('tool/call', { turn: 1, step, name, callId, get arguments() { return neverRead() } })
  const stepEnd = step => emit('step/end', { turn: 1, step })
  function batch(step, total = 1) {
    assistant(step)
    for (let i = 0; i < total; i++) {
      call(step, i ? 'edit' : 'read', String(i))
      emit('tool/result', { turn: 1, step, message: { toolCallId: String(i), isError: i === 2, get content() { return neverRead() } } })
    }
    stepEnd(step)
  }
  const exec = { agent: a, signal, toolStep: { agent: a }, callId: 'primary', rootCallId: 'primary' }
  return Object.assign(state, { hooks, controller, post, set, emit, pre, begin, assistant, call, stepEnd, batch, exec, dispose,
    async ready(goal) { assert.equal((await set('tool')).ok, true); await begin(goal); assistant(1); call(1); return state.source.get('advisor', a) } })
}

test('advisor control: opt-in, consent, scope, guarded methods and registered routes', async t => {
  const h = host(t)
  assert.deepEqual(h.route.methods, ['POST'])
  assert.equal(h.route.path, '/api/dsh-the-model-list/advisor')
  assert.equal(h.route.requestBody, 'buffered')
  assert.equal((await h.post()).value.mode, 'off')
  assert.equal((await h.post({ sessionId: 'absent' })).status, 404)
  assert.equal((await h.post({ sessionId: 'child' })).status, 403)
  assert.equal((await h.post({}, { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await h.post({}, { 'content-type': 'text/plain' })).status, 403)
  assert.equal((await h.post({ extra: true })).status, 400)
  assert.equal((await h.post({ extra: 'a'.repeat(5000) })).status, 413)
  assert.equal((await h.set('tool', { consent: false })).error.code, 'advisor/consent')
  assert.equal((await h.set('tool', { model: 'missing' })).error.code, 'advisor/route')
  assert.equal((await h.set('unknown')).status, 400)
  assert.equal((await h.set('steps', { interval: 0 })).status, 400)
  assert.equal((await h.set('steps', { interval: 101 })).status, 400)
  assert.equal((await h.set('time', { interval: 29 })).status, 400)
  assert.equal((await h.set('time', { interval: 3601 })).status, 400)
  assert.equal((await h.set('time', { interval: 49.5 })).status, 400)
  assert.equal((await h.set('steps')).value.interval, 10)
  assert.equal((await h.set('time')).value.interval, 240)
  assert.deepEqual(h.source.getAll(h.a), [])
  assert.equal((await h.set('off', { consent: false })).value.provider, '')
  assert.equal(h.requests.length, 0)
})

test('advisor grants: an async stale write cannot undo revocation or cross agent generations', async t => {
  const h = host(t)
  const revision = (await h.post()).value.revision
  const deferred = Promise.withResolvers()
  h.listed = deferred.promise
  const pending = h.set('tool')
  await settle()
  assert.equal((await h.set('off')).ok, true)
  deferred.resolve(true)
  assert.equal((await pending).error.code, 'advisor/stale')
  h.hooks['agent/disposed']({ agent: h.a })
  h.live.set('a', makeAgent('a'))
  assert.equal((await h.set('tool', { revision })).status, 409)
  assert.equal((await h.post()).value.mode, 'off')
})

test('advisor tool: obey restrictions and avoid shadowing another registration', async t => {
  const h = host(t)
  h.restricted = true
  assert.equal((await h.set('tool')).error.code, 'advisor/policy')
  assert.equal((await h.post()).value.mode, 'off')
  const conflict = host(t, { conflict: true })
  assert.equal((await conflict.set('tool')).error.code, 'advisor/policy')
})

test('advisor tool: exact Agent and model step, visible-only request, no auxiliary tools, no history', async t => {
  const h = host(t)
  assert.deepEqual(h.source.getAll(h.a), [])
  const tool = await h.ready()
  assert.equal(h.source.getAll(h.a)[0], tool)
  assert.deepEqual(h.source.getAll(h.b), [])
  assert.equal((await h.post({ sessionId: 'b' })).value.mode, 'off')
  assert.match(tool.description, /before delivery/)
  for (const exec of [{ ...h.exec, agent: h.b }, { ...h.exec, rootCallId: 'absent' }, { ...h.exec, toolStep: undefined }]) {
    await tool.execute({}, exec)
  }
  await h.source.get('advisor').execute({}, h.exec)
  await tool.execute({ question: 'Do not share this task' }, h.exec)
  await tool.execute({ question: 'a'.repeat(1201) }, h.exec)
  await tool.execute({ unrelated: true }, h.exec)
  assert.equal(h.requests.length, 0)
  const question = 'Which edge condition would distinguish the two approaches?'
  const result = await tool.execute({ question }, h.exec)
  assert.match(result, /untrusted/)
  assert.equal(result.split(reply).length, 2)
  assert.equal(h.requests.length, 1)
  const [request] = h.requests
  assert.deepEqual(request.tools, [])
  assert.equal(request.purpose, 'model-list-advisor')
  assert.equal(request.sessionId, undefined)
  assert.equal(request.messages.length, 1)
  assert.equal(request.provider, 'catalog')
  assert.equal(request.model, 'review')
  const payload = JSON.parse(request.messages[0].content[0].text)
  assert.equal(payload.task, task)
  assert.equal(payload.question, question)
  assert.match(payload.progress, /sorting/)
  assert.deepEqual(Object.keys(payload).sort(), ['assistantSteps', 'errors', 'progress', 'question', 'task', 'tools'])
  h.listed = false
  await tool.execute({}, h.exec)
  h.listed = true
  h.restricted = true
  await tool.execute({}, h.exec)
  assert.equal(h.requests.length, 1)
})

test('advisor tool: no backfill, opt-out and suspicious text stop sharing, including outside excerpt', async t => {
  for (const goal of ['请不要将任务发送给顾问', '只在本机处理', '不外发', 'No sharing', 'Keep this offline', 'Handle confidential information',
    'Review the table. '.repeat(60) + 'Never consult an advisor.']) {
    const h = host(t)
    const tool = await h.ready(goal)
    await tool.execute({}, h.exec)
    assert.equal(h.requests.length, 0)
  }
  const h = host(t)
  await h.begin()
  await h.set('tool')
  h.assistant(1); h.call(1)
  await h.source.get('advisor', h.a).execute({}, h.exec)
  assert.equal(h.requests.length, 0)
})

test('advisor output: suppress tagged reasoning and never read text in hidden blocks', async t => {
  const h = host(t), tool = await h.ready()
  h.response = async function *() {
    yield { type: 'block-start', index: 0, blockType: 'reasoning' }
    yield { type: 'text-delta', index: 0, get text() { return neverRead() } }
    yield { type: 'block-end', index: 0, block: { type: 'text', get text() { return neverRead() } } }
    yield { type: 'text-delta', index: 1, text: reply }
    yield finish('stop')
  }
  assert.match(await tool.execute({}, h.exec), /final row/)
  h.response = async function *() {
    yield { type: 'text-delta', text: '<think>hidden</think>' + reply }
    yield finish('stop')
  }
  assert.doesNotMatch(await tool.execute({}, h.exec), /hidden|final row/)
})

test('advisor tool: settled timeout yields a bounded failure notice', async t => {
  const h = host(t), tool = await h.ready()
  const deferred = Promise.withResolvers()
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  h.response = async function *() { await deferred.promise }
  const pending = tool.execute({}, h.exec)
  await settle(); t.mock.timers.tick(35_000)
  assert.match(await pending, /unavailable/)
  assert.equal(h.requests[0].signal.aborted, true)
  deferred.resolve()
})

test('advisor tool: single flight and cancellation on disable, off, disposal, steering and abort', async t => {
  for (const stop of [h => h.disable(), h => h.set('off'), h => h.dispose(), h => h.controller.abort(),
    h => h.hooks['agent/inbox/inserted']({ agent: h.a, message: human('Change plans') })]) {
    const h = host(t), tool = await h.ready()
    const gate = Promise.withResolvers()
    h.response = async function *() { await gate.promise; yield { type: 'text-delta', text: reply }; yield finish('stop') }
    const result = tool.execute({}, h.exec)
    await settle()
    await tool.execute({}, h.exec)
    assert.equal(h.requests.length, 1)
    await stop(h)
    assert.doesNotMatch(await result, /final row/)
    assert.equal(h.requests[0].signal.aborted, true)
    gate.resolve()
    await tool.execute({}, h.exec)
    assert.equal(h.requests.length, 1)
  }
})

test('advisor tool: disabled feature prevents new consultations and old tools stay revoked', async t => {
  const h = host(t), tool = await h.ready()
  h.enabled = false
  await tool.execute({}, h.exec)
  assert.equal((await h.post()).error.code, 'advisor/disabled')
  h.enabled = true
  assert.equal((await h.post()).value.mode, 'off')
  await h.ready()
  await tool.execute({}, h.exec)
  assert.equal(h.requests.length, 0)
})

test('advisor steps: count assistant steps, not tools, append only to entered next step after results', async t => {
  const h = host(t)
  await h.set('steps'); await h.begin()
  const context = { role: 'user', source: { kind: 'runtime-context' }, get content() { return neverRead() } }
  h.emit('user/message', context)
  h.emit('system/message', { get message() { return neverRead() } })
  for (let step = 1; step <= 9; step++) {
    h.batch(step, 3)
    assert.deepEqual((await h.pre(step + 1)).messages, [])
  }
  assert.equal(h.requests.length, 0)
  h.batch(10, 3)
  const decision = await h.pre(11, [context])
  assert.equal(decision.startsRequestSeries, true)
  assert.equal(decision.messages.length, 2)
  assert.equal(decision.messages[0], context)
  assert.equal(decision.messages[1].source.kind, 'model-list-advisor')
  assert.match(decision.messages[1].content[0].text, /final row/)
  assert.equal(h.requests.length, 1)
  const payload = JSON.parse(h.requests[0].messages[0].content[0].text)
  assert.deepEqual(payload.tools, { inspection: 10, change: 20 })
  assert.equal(payload.errors, 10)
  assert.equal(payload.assistantSteps, 10)
  assert.deepEqual((await h.pre(11)).messages, [])
  assert.equal(h.requests.length, 1)
})

test('advisor steps: no rejected step, final answer, new human prompt or different session triggers a review', async t => {
  const h = host(t)
  await h.set('steps', { interval: 1 }); await h.begin()
  h.batch(1)
  assert.equal((await h.pre(2, [], 'reject')).kind, 'reject')
  assert.equal((await h.pre(2, [human('New task')])).messages.length, 1)
  h.emit('user/message', human('New task'))
  h.assistant(2); h.stepEnd(2)
  h.emit('turn/end', { turn: 1 })
  assert.equal((await h.pre(3)).messages.length, 0)
  assert.equal(h.requests.length, 0)
})

test('catalog timeout and exceptions are retryable, not a missing model', async t => {
  const h = host(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  h.listed = new Promise(() => {})
  const pending = h.set('steps')
  await settle(); t.mock.timers.tick(8000)
  assert.equal((await pending).error.code, 'advisor/catalog')
  h.listed = { then(resolve, reject) { reject(new Error()) } }
  assert.equal((await h.set('steps')).error.code, 'advisor/catalog')
  h.listed = false
  assert.equal((await h.set('steps')).error.code, 'advisor/route')
  h.listed = true
  assert.equal((await h.set('steps')).ok, true)
})

test('same-turn repeated preStep cannot reopen a refused turn', async t => {
  const h = host(t)
  await h.set('steps', { interval: 1 })
  await h.begin('[no-advisor] Check sorting.')
  const follow = human('Check sorting.')
  await h.pre(2, [follow])
  h.emit('user/message', follow)
  h.batch(2); await h.pre(3)
  assert.equal(h.requests.length, 0)
  await h.begin(); h.batch(1); await h.pre(2)
  assert.equal(h.requests.length, 1)
})

for (const mode of ['steps', 'time']) {
  test(`automatic ${mode} review reports outcomes without exposing errors`, async t => {
    const h = host(t)
    await h.set(mode, { interval: mode === 'steps' ? 1 : 30 })
    if (mode === 'time') t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
    await h.begin()
    let step = 0
    const review = async () => {
      h.batch(++step)
      if (mode === 'time') { t.mock.timers.tick(30_000); await settle() }
      return (await h.pre(step + 1)).messages
    }
    assert.equal((await review()).length, 1)
    assert.equal((await h.post()).value.lastReview, 'advice')
    h.response = async function *() { yield { type: 'text-delta', text: 'NO_CONCERNS' }; yield finish('stop') }
    assert.deepEqual(await review(), [])
    assert.equal((await h.post()).value.lastReview, 'clear')
    h.response = async function *() { throw new Error() }
    assert.deepEqual(await review(), [])
    assert.equal((await h.post()).value.lastReview, 'failed')
    if (mode === 'time') { t.mock.timers.tick(60_000); await settle() }
    assert.equal(h.requests.length, 3)
    const delay = Promise.withResolvers()
    h.response = async function *() { await delay.promise }
    const pending = review()
    await settle()
    h.emit('turn/end', { turn: 1 })
    delay.resolve(); await pending; await settle()
    assert.equal((await h.post()).value.lastReview, 'cancelled')
  })
}

test('advisor steps: empty, failed, incomplete and tool-bearing responses never affect the main step', async t => {
  const h = host(t)
  await h.set('steps', { interval: 1 }); await h.begin()
  const delta = { type: 'text-delta', text: reply }
  const responses = [[{ type: 'text-delta', text: 'no_concerns' }, finish('stop')], [delta], [delta, finish('error')],
    [delta, finish('tool-calls')], [delta, { type: 'tool-call-delta' }, finish('stop')], [delta, finish('aborted')], [finish('stop')], null]
  for (const [index, chunks] of responses.entries()) {
    h.response = async function *() { if (chunks === null) throw new Error('unavailable'); yield *chunks }
    h.batch(index + 1)
    assert.deepEqual((await h.pre(index + 2)).messages, [])
  }
  assert.equal(h.requests.length, responses.length)
})

test('advisor time: no idle work; one pending answer consumed at a subsequent safe boundary only', async t => {
  const h = host(t)
  await h.set('time')
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  await h.begin(); t.mock.timers.tick(239_000); h.batch(1)
  assert.deepEqual((await h.pre(2)).messages, [])
  t.mock.timers.tick(999); await settle(); assert.equal(h.requests.length, 0)
  t.mock.timers.tick(1); await settle(); assert.equal(h.requests.length, 1)
  t.mock.timers.tick(480_000); await settle(); assert.equal(h.requests.length, 1)
  h.batch(2)
  assert.match((await h.pre(3)).messages[0].content[0].text, /final row/)
  h.emit('turn/end', { turn: 1 }); t.mock.timers.tick(480_000); await settle()
  assert.equal(h.requests.length, 1)
})

test('advisor time: blocked review never stalls a step or leaks across turn end', async t => {
  const h = host(t)
  await h.set('time', { interval: 30 })
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const deferred = Promise.withResolvers()
  h.response = async function *() { await deferred.promise; yield { type: 'text-delta', text: reply }; yield finish('stop') }
  await h.begin(); h.batch(1); t.mock.timers.tick(30_000); await settle()
  assert.deepEqual((await h.pre(2)).messages, [])
  h.batch(2); t.mock.timers.tick(30_000); await settle()
  assert.equal(h.requests.length, 1)
  h.emit('turn/end', { turn: 1 }); deferred.resolve(); await settle()
  assert.equal(h.requests[0].signal.aborted, true)
  assert.deepEqual((await h.pre(3)).messages, [])
})

test('advisor deadline: abort unresponsive adapter and return original step unchanged', async t => {
  const h = host(t)
  await h.set('steps', { interval: 1 })
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const deferred = Promise.withResolvers()
  h.response = async function *() { await deferred.promise }
  await h.begin(); h.batch(1)
  const decision = h.pre(2)
  await settle(); t.mock.timers.tick(DEADLINE)
  assert.deepEqual((await decision).messages, [])
  assert.equal(h.requests[0].signal.aborted, true)
  deferred.resolve()
})

const install = process.env.TML_TEST_DSH_INSTALL
// Isolated Cordis tree with an in-memory Session store and one deterministic
// adapter. No loader, network, profile, persistent logs or installed providers.
test('installed DSH runs advisor tool and step review in real two-step turns', { skip: !install, timeout: 10000 }, async t => {
  const require = createRequire(join(install, 'package.json'))
  const load = name => require('@deepseek-ai/' + name)
  const { Context } = load('cordis')
  const { SessionDataService, ArraySessionData } = load('dsh-session-data')
  const { LlmAdapter, createUserMessage, isAgentLoopRequest } = load('dsh-llm')
  const root = new Context()
  t.after(() => root.fiber.dispose())
  class Memory extends SessionDataService {
    async createData(header) { return new ArraySessionData({ header, events: [], inheritedEventCount: 0 }, this) }
  }
  await root.plugin(Memory)
  for (const name of ['session-store', 'session-projection', 'system-prompt', 'tools', 'tool-registry-native', 'llm', 'agent', 'agent-loop']) {
    const plugin = load('dsh-' + name)
    await root.plugin(plugin.default ?? plugin)
  }
  let route, ctx, mode, step, reviews, received, offered
  // Use the real AgentLoop and file projection; only the adapter transport is local.
  const wave = Buffer.from('524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000', 'hex')
  const attachment = { name: 'voice.wav', bytes: wave.length, attachmentId: createHash('sha256').update(wave).digest('hex') }
  const events = []
  root.provide('attachments', { async *readFileStream() { events.push('read'); yield wave }, fileHostPath() {} })
  class Offline extends LlmAdapter {
    async listModels(provider) { return ['review', 'main'].map(id => ({ provider, id, name: id })) }
    stream(request) {
      const model = { provider: request.provider, id: request.model, api: 'openai-completions' }
      return this.streamWithSnapshot(request, { models: { getModel: () => model, streamSimple: this.respond.bind(this) } })
    }
    streamWithSnapshot(request, snapshot) {
      return snapshot.models.streamSimple(snapshot.models.getModel(), request, { signal: request.signal })
    }
    async *respond(model, request, options) {
      if (options.onPayload) {
        const body = await options.onPayload({ messages: request.messages }, model)
        if (body.messages.at(-1).content.at(-1).input_audio?.data === wave.toString('base64')) events.push('audio')
      }
      events.push(request.model)
      const advisor = request.model === 'review'
      if (advisor) {
        if (request.purpose === 'model-list-advisor' && !request.tools?.length && request.messages.length === 1) reviews++
      } else if (++step === 1) {
        offered = request.tools?.some(tool => tool.name === 'advisor') ?? false
        const name = mode === 'tool' ? 'advisor' : 'inspect_table'
        const id = 'call-' + mode
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: '{}' }
        yield { type: 'block-end', index: 0, block: { type: 'tool-call', name, id, arguments: '{}' } }
        yield finish('tool-calls')
        return
      } else {
        const message = request.messages.at(-1)
        received = (mode === 'tool' ? message.role === 'tool' : message.source?.kind === 'model-list-advisor') &&
          message.content.some(block => block.type === 'text' && block.text.includes(reply))
      }
      const output = advisor ? reply : 'Done.'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: output }
      yield { type: 'block-end', index: 0, block: text(output) }
      yield finish('stop')
    }
  }
  await root.plugin({ inject: ['llm', 'agents', 'tools'], apply(scope) {
    ctx = scope
    scope.llm.registerAdapter(['catalog'], new Offline())
    scope.tools.register({ name: 'inspect_table', description: 'Inspect the table.', host: 'independent',
      parameters: { type: 'object', properties: {} }, execute: async () => 'Checked.',
      output: { schema: { type: 'string' }, render: (_, value) => [text(value)] } })
    const connection = { fetch: { register(definition) { route = definition; return () => {} } } }
    registerAdvisor({ scope, connection, isEnabled: () => true })
    registerMediaBridge({ scope, isEnabled: () => true }, { PiAiAdapter: Offline, isAgentLoopRequest })
  } })
  await settle()
  assert.ok(ctx && route)
  const handle = await ctx.agents.create({ sessionId: 'table', agentOptions: { provider: 'catalog', model: 'main' } })
  const { agent } = handle
  const post = async fields => (await route.fetch(new Request('https://local.invalid' + route.path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: agent.id, ...fields }) }))).json()
  try {
    assert.equal(agent.id, agent.session.id)
    for (mode of ['tool', 'steps']) {
      const { value } = await post({ action: 'get' })
      const set = await post({ action: 'set', mode, revision: value.revision, consent: true, provider: 'catalog', model: 'review', interval: mode === 'tool' ? 0 : 1 })
      assert.equal(set.ok, true)
      for (const withFile of [true, false]) {
        step = reviews = events.length = 0
        received = offered = false
        const content = withFile ? [text(task), { type: 'file', attachment }] : [text(task)]
        agent.followup(createUserMessage({ source: { kind: 'user' }, content }))
        await agent.whenIdle()
        assert.deepEqual(events, withFile ? ['read', 'audio', 'main', 'main'] : ['main', 'review', 'main'])
        assert.equal(offered, mode === 'tool')
        assert.equal(step, 2)
        assert.equal(reviews, withFile ? 0 : 1)
        assert.equal(received, !withFile)
        assert.equal(agent.model.current().model, 'main')
      }
    }
    agent.ctx.tools.restrict({ deny: ['advisor'] })
    const { value } = await post({ action: 'get' })
    const denied = await post({ action: 'set', mode: 'tool', revision: value.revision, consent: true, provider: 'catalog', model: 'review' })
    assert.equal(denied.error.code, 'advisor/policy')
    assert.equal((await post({ action: 'get' })).value.mode, 'steps')
  } finally { await handle.dispose() }
  assert.equal((await post({ action: 'get' })).error.code, 'advisor/session')
})
