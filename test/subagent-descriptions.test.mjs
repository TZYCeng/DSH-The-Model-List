import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { Config } from '../index.js'
import {
  MAX_SUBAGENT_DESCRIPTION_LENGTH, SUBAGENT_DESCRIPTION_FIELDS, registerSubagentDescriptionHook,
  registerSubagentDescriptionPrompt, registerSubagentDescriptionsRoute,
} from '../lib/subagent-descriptions.js'

const namespace = 'the-model-list'
const nativeNamespace = 'subagent-model-selection-settings'
const { enabled, injectIntoPrompt, entries } = SUBAGENT_DESCRIPTION_FIELDS
const A = { provider: 'one/relay', model: 'vendor/Model' }
const B = { provider: 'one', model: 'relay/vendor/Model' }
const C = { provider: A.provider, model: 'vendor/model' }
const D = { provider: A.provider, model: 'different' }
const note = (route, description) => ({ ...route, description })
const modelLine = (route, detail) => `${route.provider}/${route.model} \u2014 ${detail}`
const url = 'http://localhost/api/dsh-the-model-list/subagent-descriptions'
const postBody = (seen, patch) => ({ instance: seen.instance, expectedRevision: seen.revision,
  expectedNativeRevision: seen.nativeRevision, ...patch })

function host({ routes = [A, B, C], nativeEnabled = true, nativeAvailable = true, descriptions = [], share = false, prompt, writable = true } = {}) {
  let raw = { [enabled]: share, [entries]: descriptions, hidden: ['leave/alone'], probe: false,
    ...(prompt === undefined ? {} : { [injectIntoPrompt]: prompt }) }
  let revision = 5, nativeRevision = 11, disposed = false
  let native = nativeAvailable ? { enabled: nativeEnabled, allowedModels: routes } : undefined
  let hook, route
  const calls = []
  const entry = { id: 'real-loader-entry' }
  const settings = { writable, describe(options) {
    assert.deepEqual(options, { redactSecrets: true })
    return [{ ns: namespace, value: structuredClone(raw), revision }, ...(native ? [{ ns: nativeNamespace, value: structuredClone(native), revision: nativeRevision }] : [])]
  } }
  const controls = {
    inEdit: () => {}, publish: true,
    native(value) { native = value; nativeRevision += 1 },
    own(value) { raw = { ...raw, ...value }; revision += 1 },
  }
  const configEditor = { async edit(target, change) {
    assert.equal(target, entry)
    controls.inEdit()
    const next = change(structuredClone(raw), {})
    calls.push(next)
    if (controls.publish && !isDeepStrictEqual(raw, next)) { raw = next; revision += 1 }
  } }
  registerSubagentDescriptionsRoute({ effect: register => { hook = register() } }, {
    namespace, getSettings: () => settings, getConfigEditor: () => configEditor, getEntry: () => entry,
    connection: { fetch: { register(registered) { route = registered; return () => { disposed = true } } } },
  })
  assert.equal(route.path, new URL(url).pathname)
  assert.equal(route.requestBody, 'buffered')
  assert.deepEqual(route.methods, ['GET', 'POST'])
  const request = body => route.fetch(new Request(url, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }))
  const read = async () => {
    const response = await request()
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return (await response.json()).value
  }
  const save = async (before, patch) => {
    const response = await request(postBody(before, patch))
    return { status: response.status, ...(await response.json()) }
  }
  return { calls, controls, settings, request, read, save, dispose: hook, disposed: () => disposed, raw: () => raw }
}

test('both delivery switches default off and are independently volatile', () => {
  const config = Config({})
  assert.equal(config[enabled].get(), false)
  assert.equal(config[injectIntoPrompt].get(), false)
  assert.deepEqual(config[entries].get(), [])
  const provided = Config({ [enabled]: true, [entries]: [note(A, 'review')] })
  assert.equal(provided[enabled].get(), true)
  assert.equal(provided[injectIntoPrompt].get(), false, 'existing tool-result opt-in does not opt into prompts')
  assert.deepEqual(provided[entries].get(), [note(A, 'review')])
  assert.equal(Config({ [injectIntoPrompt]: true })[injectIntoPrompt].get(), true)
})

test('GET separates native state, exact selected routes and plugin-only notes', async () => {
  const h = host({ nativeEnabled: false, descriptions: [note(B, 'same display route'), note(D, 'saved out of selection')] })
  const before = await h.read()
  assert.deepEqual(before, { instance: before.instance, revision: 5, nativeRevision: 11, writable: true,
    enabled: false, injectIntoPrompt: false, nativeAvailable: true, nativeEnabled: false,
    routes: [note(A, ''), note(B, 'same display route'), note(C, '')],
    retained: [note(D, 'saved out of selection')] })
  const saved = await h.save(before, { enabled: true, edits: [note(A, '  exact route  '), note(B, '')] })
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.value.routes, [note(A, 'exact route'), note(B, ''), note(C, '')])
  assert.equal(saved.value.enabled, true)
  assert.equal(saved.value.nativeEnabled, false)
  assert.equal(saved.value.nativeRevision, before.nativeRevision)
  assert.deepEqual(h.raw(), { [enabled]: true, [entries]: [note(D, 'saved out of selection'), note(A, 'exact route')],
    hidden: ['leave/alone'], probe: false })
  const redundant = await h.save(saved.value, { enabled: true, edits: [note(A, 'exact route')] })
  assert.deepEqual(redundant.value, saved.value)
  assert.equal(h.calls.length, 1)
  h.controls.native({ enabled: true, allowedModels: [D] })
  assert.deepEqual((await h.read()).routes, [note(D, 'saved out of selection')])
})

test('the Host saves prompt-only and tool-only settings without rewriting notes or native authorization', async () => {
  const h = host({ descriptions: [note(A, 'keep this')] })
  const before = await h.read()
  const promptOnly = await h.save(before, { injectIntoPrompt: true })
  assert.equal(promptOnly.status, 200)
  assert.equal(promptOnly.value.enabled, false)
  assert.equal(promptOnly.value.injectIntoPrompt, true)
  assert.equal(promptOnly.value.nativeRevision, before.nativeRevision)
  assert.equal((await h.save(before, { enabled: true })).error.code, 'subagent-descriptions/conflict')
  const both = await h.save(promptOnly.value, { enabled: true })
  assert.equal(both.value.injectIntoPrompt, true)
  const toolOnly = await h.save(both.value, { injectIntoPrompt: false })
  assert.equal(toolOnly.value.enabled, true)
  assert.equal(toolOnly.value.injectIntoPrompt, false)
  assert.deepEqual(h.raw()[entries], [note(A, 'keep this')])
  assert.equal((await h.save(toolOnly.value, { injectIntoPrompt: 'true' })).status, 400)
  h.controls.publish = false
  assert.equal((await h.save(toolOnly.value, { injectIntoPrompt: true })).error.code, 'subagent-descriptions/unconfirmed')
  assert.equal((await h.read()).injectIntoPrompt, false)
})

test('only an existing retained note can be removed from a deselected route', async () => {
  const h = host({ descriptions: [note(A, 'keep this'), note(D, 'remove this')] })
  const before = await h.read()
  assert.deepEqual(before.retained, [note(D, 'remove this')])
  assert.equal((await h.save(before, { edits: [note(D, 'cannot edit this')] })).status, 409)
  const removal = await h.save(before, { edits: [note(D, '')] })
  assert.equal(removal.status, 200)
  assert.deepEqual(removal.value.retained, [])
  assert.deepEqual(h.raw()[entries], [note(A, 'keep this')])
  assert.equal((await h.save(removal.value, { edits: [note(D, '')] })).status, 409)
})

test('unavailable and malformed native settings fail closed without losing the user switch', async () => {
  const h = host({ nativeAvailable: false, descriptions: [note(A, 'retained')], share: true })
  const before = await h.read()
  assert.equal(before.nativeAvailable, false)
  assert.equal(before.nativeRevision, null)
  assert.deepEqual(before.routes, [])
  assert.equal((await h.save(before, { edits: [note(A, 'not authorized')] })).error.code, 'subagent-descriptions/route')
  const off = await h.save(before, { enabled: false })
  assert.equal(off.value.enabled, false)
  assert.equal((await h.save(off.value, { enabled: true })).error.code, 'subagent-descriptions/native-unavailable')
  h.controls.native({ enabled: true, allowedModels: [A, A] })
  const invalid = await h.read()
  assert.equal(invalid.nativeAvailable, false)
  assert.equal(invalid.nativeRevision, 12)
  assert.deepEqual(h.raw()[entries], [note(A, 'retained')])
})

test('API fences instance and both revisions, including after the shared editor reconciles', async () => {
  const h = host()
  const baseline = await h.read()
  const patch = { edits: [note(A, 'draft')] }
  assert.equal((await host().save(baseline, patch)).error.code, 'subagent-descriptions/instance')
  h.controls.own({ hidden: ['other/edit'] })
  assert.equal((await h.save(baseline, patch)).error.code, 'subagent-descriptions/conflict')
  h.controls.inEdit = () => h.controls.native({ enabled: true, allowedModels: [B, C] })
  const current = await h.read()
  assert.equal((await h.save(current, patch)).error.code, 'subagent-descriptions/native-conflict')
  assert.equal((await h.save(current, patch)).error.code, 'subagent-descriptions/native-conflict')
  h.controls.inEdit = () => h.controls.own({ probe: true })
  const latest = await h.read()
  assert.equal((await h.save(latest, { edits: [note(B, 'draft B')] })).error.code, 'subagent-descriptions/conflict')
  assert.equal(h.calls.length, 0)
  assert.deepEqual(h.raw()[entries], [])
  h.dispose()
  assert.equal(h.disposed(), true)
  assert.equal((await h.request()).status, 409)
})

test('submissions are bounded, validate exact route edits, and do not claim a save without readback', async () => {
  const h = host()
  const before = await h.read()
  for (const patch of [{ edits: [note(A, 'two\nlines')] }, { edits: [note(A, 'bad\u202eorder')] },
    { edits: [note(A, 'x'.repeat(MAX_SUBAGENT_DESCRIPTION_LENGTH + 1))] }, { edits: [note(A, ''), note(A, 'duplicate')] },
    { routes: [], enabled: true }, { enabled: 'true' }]) {
    assert.equal((await h.save(before, patch)).status, 400)
  }
  assert.equal((await h.save(before, { edits: [note(D, 'not selected')] })).status, 409)
  assert.equal(h.calls.length, 0)
  h.controls.publish = false
  assert.equal((await h.save(before, { edits: [note(A, 'unconfirmed')] })).error.code, 'subagent-descriptions/unconfirmed')
  assert.deepEqual((await h.read()).routes, before.routes)
  const readOnly = host({ writable: false })
  assert.equal((await readOnly.read()).writable, false)
  assert.equal((await readOnly.save(await readOnly.read(), { enabled: true })).status, 403)
})

function discovery({ routes = [A, B, C, D], policy = [A, B, C], share = true, prompt, nativeEnabled = true, ver = 1,
  nativeVisible = true, delegationAvailable = true,
  descriptions = [note(A, 'read exact uppercase'), note(B, 'other provider'), note(C, 'lower case'), note(D, 'new route')],
} = {}) {
  const h = host({ routes, nativeEnabled, descriptions, share, prompt })
  let listener, section, checkpointCount = 0
  const agent = { session: { header: {} } }
  const toolSet = {}
  const register = name => {
    if (name === 'list_subagent_models' && nativeVisible) return {
      description: 'Inspect the routes available for explicit subagent model selection.', output: { schema: { type: 'string' } },
    }
    if (name === 'subagent' && delegationAvailable) return { parameters: { properties: { provider: { type: 'string' }, model: { type: 'string' } } } }
  }
  const services = {
    namespace, getSettings: () => h.settings,
    tools: { get(name, scope, step) { assert.equal(scope, agent); assert.equal(step, toolSet); return register(name) } },
    sessionProjections: { checkpoint(session) {
      assert.equal(session, agent.session)
      checkpointCount += 1
      return { subagentModelSelectionPolicy: { ver, val: policy } }
    } },
  }
  registerSubagentDescriptionHook({ on(event, handler) { assert.equal(event, 'tools/post-execute'); listener = handler } }, services)
  const dispose = registerSubagentDescriptionPrompt({ systemPrompt: {
    getSectionOrder(name) { assert.equal(name, 'TOOL_SUBAGENT'); return 2800 },
    section(value) { section = value; return () => { section = null } },
  } }, services)
  const call = (args, value, { decision = { kind: 'accept' }, execution = {}, isError = false } = {}) =>
    listener({ name: 'list_subagent_models', agent, toolSet, arguments: args, signal: new AbortController().signal, ...execution },
      Object.freeze({ isError, value }), async () => decision)
  const assemble = overrides => section?.text({ agent, scope: agent, toolSet, ...overrides }) ?? ''
  return { call, assemble, dispose, section, agent, checkpointCount: () => checkpointCount, controls: h.controls }
}

test('prompt notes appear before tool calls and each delivery switch controls only its own channel', async () => {
  for (const share of [false, true]) for (const prompt of [false, true]) {
    const d = discovery({ share, prompt })
    assert.equal(d.section.order, 2801)
    assert.equal(d.section.interpolate, false)
    const text = d.assemble()
    assert.equal(text.includes('read exact uppercase'), prompt)
    assert.equal(text.includes('new route'), false, 'not authorized in the current session')
    if (prompt) assert.deepEqual(text.split('\n').slice(1).map(JSON.parse), [
      note(A, 'read exact uppercase'), note(B, 'other provider'), note(C, 'lower case'),
    ])
    const result = await d.call({ provider: A.provider }, modelLine(A, 'Native'))
    assert.equal(result.value?.includes('read exact uppercase') ?? false, share)
    d.dispose()
    assert.equal(d.assemble(), '')
  }
})

test('prompt notes use exact current routes and captured authorization, without requiring the discovery tool', () => {
  const d = discovery({ prompt: true, share: false, nativeVisible: false, policy: [A, B] })
  assert.match(d.assemble(), /read exact uppercase/)
  d.controls.native({ enabled: true, allowedModels: [A, C, D] })
  d.controls.own({ [entries]: [note(A, '{{literal_notes}}'), note(B, 'deselected'), note(C, 'wrong case'), note(D, 'unauthorized')] })
  assert.deepEqual(d.assemble().split('\n').slice(1).map(JSON.parse), [note(A, '{{literal_notes}}')])
  assert.equal(d.checkpointCount(), 1)
  for (const options of [{ nativeEnabled: false }, { delegationAvailable: false }, { policy: null }, { ver: 2 }]) {
    assert.equal(discovery({ prompt: true, ...options }).assemble(), '')
  }
  const child = { session: { header: { origin: 'subagent' } } }
  for (const context of [{ agent: child, scope: child }, { scope: {} }, { toolSet: undefined }, { signal: AbortSignal.abort() }]) {
    assert.equal(d.assemble(context), '')
  }
  d.controls.own({ [injectIntoPrompt]: false })
  assert.equal(d.assemble(), '')
})

const install = process.env.TML_TEST_DSH_INSTALL

test('installed DSH assembles routing notes before a call without rewriting the tool schema', { skip: !install, timeout: 5000 }, async () => {
  const requireDsh = createRequire(resolve(install, 'package.json'))
  const load = name => import(pathToFileURL(requireDsh.resolve('@deepseek-ai/' + name)).href)
  const [{ Context }, { SystemPrompt, renderPrompt }, { ToolsService, defineTool }, executor, { assembleContextFor }] = await Promise.all([
    load('cordis'), load('dsh-system-prompt'), load('dsh-tools'), load('dsh-tool-executor-native'), load('dsh-agent'),
  ])
  const ctx = new Context()
  ctx.plugin(SystemPrompt)
  ctx.plugin(ToolsService)
  ctx.plugin(executor)
  await new Promise((done, reject) => {
    ctx.plugin({ inject: ['tools', 'systemPrompt'], async apply(scope) {
      let dispose, unregister, toolSet
      try {
        unregister = scope.tools.register(defineTool({
          name: 'subagent', description: 'Delegate work',
          parameters: { provider: { type: 'string' }, model: { type: 'string', description: 'Exact model ID' } },
          output: { schema: { type: 'string' }, render: () => [] },
          execute() { assert.fail('No tool call is needed to assemble the prompt') },
        }))
        const h = host({ routes: [A, B], prompt: true, share: false, descriptions: [note(A, '{{literal_notes}}'), note(B, 'not authorized')] })
        dispose = registerSubagentDescriptionPrompt(scope, {
          namespace, getSettings: () => h.settings, tools: scope.tools,
          sessionProjections: { checkpoint: () => ({ subagentModelSelectionPolicy: { ver: 1, val: [A] } }) },
        })
        const agent = { session: { header: {} } }
        const signal = new AbortController().signal
        const modelSelection = { provider: 'root', model: 'main' }
        toolSet = await scope.tools.resolve({ agent, modelSelection, signal })
        const context = { ...assembleContextFor(agent, signal), modelSelection, toolSet }
        const assembly = await scope.systemPrompt.assemble(context)
        const prompt = renderPrompt(assembly)
        assert.ok(prompt.includes(JSON.stringify(note(A, '{{literal_notes}}'))))
        assert.doesNotMatch(prompt, /not authorized/)
        assert.deepEqual(assembly.tools.map(tool => tool.name), ['subagent'])
        assert.equal(assembly.tools[0].parameters.properties.model.description, 'Exact model ID')
        h.controls.own({ [injectIntoPrompt]: false })
        assert.doesNotMatch(renderPrompt(await scope.systemPrompt.assemble(context)), /literal_notes/)
        done()
      } catch (error) { reject(error) }
      finally { toolSet?.dispose(); dispose?.(); unregister?.() }
    } })
  })
})

test('provider and detail queries retain native output and add only authorized exact route notes', async () => {
  const d = discovery()
  const list = [modelLine(A, 'Native: model text'), modelLine(C, 'Lower case'), modelLine(D, 'No authorization')].join('\n')
  const expected = await d.call({ provider: A.provider }, list)
  assert.ok(expected.value.startsWith(list + '\n\n'))
  const metadata = expected.value.split('\n').slice(-2).map(JSON.parse)
  assert.deepEqual(metadata, [note(A, 'read exact uppercase'), note(C, 'lower case')])
  const detail = `${modelLine(A, 'Native: always preserve')}\nReasoning efforts:\nmedium (default) \u2014 Medium`
  const inner = { kind: 'accept', value: detail.replace('always preserve', 'preserve downstream update'), additionalContexts: [{}] }
  const result = await d.call(A, detail, { decision: Object.freeze(inner) })
  assert.deepEqual(result.additionalContexts, inner.additionalContexts)
  assert.ok(result.value.startsWith(inner.value + '\n\n'))
  assert.deepEqual(JSON.parse(result.value.split('\n').at(-1)), note(A, 'read exact uppercase'))
  assert.ok(!result.value.includes('other provider'))
  assert.equal(d.checkpointCount(), 1)
})

test('discovery leaves errors, missing policy, stale routes, children and disabled sharing untouched', async () => {
  const unchanged = Object.freeze({ kind: 'accept' })
  const available = modelLine(A, 'text')
  for (const options of [{ share: false }, { nativeEnabled: false }, { routes: [C] }, { policy: null }, { policy: [C] },
    { policy: [A, A] }, { ver: 2 }, { nativeVisible: false }, { delegationAvailable: false }]) {
    const d = discovery(options)
    assert.equal(await d.call({ provider: A.provider }, available, { decision: unchanged }), unchanged)
  }
  const d = discovery()
  const detail = { provider: A.provider, model: A.model }
  const aborted = AbortSignal.abort()
  const blocked = Object.freeze({ kind: 'block', feedback: [] })
  const content = Object.freeze({ kind: 'accept', content: [] })
  for (const options of [{ isError: true }, { execution: { agent: { session: { header: { origin: 'subagent' } } } } },
    { execution: { agent: { session: { header: { delegationDepth: 1 } } } } }, { execution: { signal: aborted } }]) {
    assert.equal(await d.call(detail, available, { ...options, decision: unchanged }), unchanged)
  }
  assert.equal(await d.call({}, 'one/relay \u2014 Native provider', { decision: unchanged }), unchanged)
  assert.equal(await d.call(detail, available, { decision: blocked }), blocked)
  assert.equal(await d.call(detail, available, { decision: content }), content)
  assert.equal(d.checkpointCount(), 0)
  assert.equal(await d.call({ provider: A.provider }, '(no advertised models for one/relay)', { decision: unchanged }), unchanged)
  const removed = { kind: 'accept', value: '(removed)' }
  assert.equal(await d.call({ provider: A.provider }, available, { decision: removed }), removed)
  d.controls.native({ enabled: true, allowedModels: [C] })
  assert.equal(await d.call(A, `${available}\nReasoning efforts:\n(none)`, { decision: unchanged }), unchanged)
})

test('a provider list with ambiguous route text does not attach a different route note', async () => {
  const extension = { provider: A.provider, model: `${A.model} \u2014 suffix` }
  const d = discovery({ routes: [A, extension], policy: [A, extension] })
  const unchanged = { kind: 'accept' }
  assert.equal(await d.call({ provider: A.provider }, modelLine(extension, 'title'), { decision: unchanged }), unchanged)
})
