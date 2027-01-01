import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { Config } from '../index.js'
import { createSubagentDescriptionsApi } from '../client-src/optional/subagent-descriptions.mjs'
import { request, mirror, failureText } from '../client-src/catalog-resource.mjs'
import { overrideIdentity } from '../client-src/catalog-store.mjs'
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
  const calls = [], nativeCalls = [], lookups = []
  const entry = { id: 'real-loader-entry' }
  const settings = { writable, describe(options) {
    assert.deepEqual(options, { redactSecrets: true })
    return [{ ns: namespace, value: structuredClone(raw), revision }, ...(native ? [{ ns: nativeNamespace, value: structuredClone(native), revision: nativeRevision }] : [])]
  }, async mutate(ns, ops, expected) {
    assert.equal(ns, nativeNamespace)
    controls.inNativeEdit()
    if (nativeRevision !== expected) throw Object.assign(new Error('stale'), { code: 'SETTINGS_CONFLICT' })
    nativeCalls.push({ ops, expected })
    const next = structuredClone(native)
    for (const op of ops) {
      assert.equal(op.op, 'set')
      assert.equal(op.path.length, 1)
      next[op.path[0]] = op.value
    }
    if (controls.publishNative) controls.native(next)
  } }
  const controls = {
    inEdit: () => {}, inNativeEdit: () => {}, publish: true, publishNative: true,
    owner: '@deepseek-ai/dsh-tool-subagent/model-selection-settings',
    models: [A, B, C, D],
    native(value) { native = value; nativeRevision += 1 },
    own(value) { raw = { ...raw, ...value }; revision += 1 },
  }
  const llm = {
    listProviders: () => [...new Set(controls.models.map(route => route.provider))].map(id => ({ id })),
    async listModels(provider) {
      lookups.push(provider)
      controls.onLookup?.()
      return controls.models.filter(row => row.provider === provider).map(row => ({ provider, id: row.model }))
    },
  }
  const configEditor = { entries: () => [{ options: { id: nativeNamespace, name: controls.owner } }], async edit(target, change) {
    assert.equal(target, entry)
    controls.inEdit()
    const next = change(structuredClone(raw), {})
    calls.push(next)
    if (controls.publish && !isDeepStrictEqual(raw, next)) { raw = next; revision += 1 }
  } }
  registerSubagentDescriptionsRoute({ llm, effect: register => { hook = register() } }, {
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
  return { calls, nativeCalls, lookups, controls, settings, request, read, save, dispose: hook, disposed: () => disposed, raw: () => raw }
}

test('one action updates exact native routes and notes; removal retains history and adding never opts in', async () => {
  const h = host({ routes: [B, A], nativeEnabled: false, descriptions: [note(A, 'historical'), note(C, 'saved')] })
  const before = await h.read()
  const saved = await h.save(before, { add: [C, D], remove: [A], enabled: true, injectIntoPrompt: true, edits: [note(D, 'review')] })
  assert.equal(saved.status, 200)
  assert.deepEqual(h.lookups, [A.provider])
  assert.deepEqual(h.nativeCalls, [{ expected: 11, ops: [{ op: 'set', path: ['allowedModels'], value: [B, C, D] }] }])
  assert.equal(h.calls.length, 1)
  assert.equal(saved.value.nativeEnabled, false)
  assert.equal(saved.value.nativeRevision, 12)
  assert.equal(saved.value.enabled, true)
  assert.equal(saved.value.injectIntoPrompt, true)
  assert.deepEqual(saved.value.routes, [note(B, ''), note(C, 'saved'), note(D, 'review')])
  assert.deepEqual(saved.value.retained, [note(A, 'historical')])
  const restored = await h.save(saved.value, { add: [A] })
  assert.deepEqual(restored.value.routes.at(-1), note(A, 'historical'))
  assert.equal(restored.value.revision, saved.value.revision)
  assert.equal(h.calls.length, 1)
  assert.equal((await h.save(saved.value, { remove: [B] })).error.code, 'subagent-descriptions/native-conflict')
})

test('removing the last offline model disables selection in the same native mutation', async () => {
  const h = host({ routes: [A], descriptions: [note(A, 'keep')] })
  h.controls.models = []
  const saved = await h.save(await h.read(), { remove: [A] })
  assert.equal(saved.status, 200)
  assert.deepEqual(h.nativeCalls, [{ expected: 11, ops: [
    { op: 'set', path: ['allowedModels'], value: [] }, { op: 'set', path: ['enabled'], value: false },
  ] }])
  assert.equal(saved.value.nativeEnabled, false)
  assert.deepEqual(saved.value.retained, [note(A, 'keep')])
  assert.deepEqual(h.lookups, [])
  assert.deepEqual(h.calls, [])
})

test('unknown, stale and malformed routes or an unexpected native owner cannot change either namespace', async () => {
  const h = host()
  const before = await h.read()
  for (const patch of [{ add: [D, D] }, { remove: [A, A] }, { add: [D], remove: [D] }, { add: [note(D, 'note')] },
    { add: [{ ...D, model: 'bad\ncontrol' }] }, { nativeEnabled: true }, { allowedModels: [D] }, { add: null }]) {
    assert.equal((await h.save(before, { ...patch, enabled: true })).status, 400)
  }
  for (const patch of [{ add: [A] }, { remove: [D] }, { add: [{ ...D, model: 'Different' }] },
    { remove: [A], edits: [note(A, 'new')] }, { add: [{ provider: 'unknown', model: D.model }] }]) {
    assert.equal((await h.save(before, { ...patch, enabled: true })).status, 409)
  }
  h.controls.owner = 'different-plugin'
  assert.equal((await h.read()).nativeWritable, false)
  assert.equal((await h.save(before, { remove: [A], enabled: true })).status, 403)
  assert.deepEqual(h.nativeCalls, [])
  assert.deepEqual(h.calls, [])
})

test('conflicts during catalog lookup, native CAS or plugin reconciliation never overwrite a competing edit', async () => {
  const h = host()
  const patch = { add: [D], edits: [note(D, 'draft')] }
  h.controls.onLookup = () => h.controls.own({ hidden: ['other'] })
  assert.equal((await h.save(await h.read(), patch)).error.code, 'subagent-descriptions/conflict')
  h.controls.onLookup = null
  h.controls.inNativeEdit = () => h.controls.native({ enabled: true, allowedModels: [B] })
  assert.equal((await h.save(await h.read(), patch)).error.code, 'subagent-descriptions/native-conflict')
  assert.deepEqual(h.nativeCalls, [])
  h.controls.inNativeEdit = () => {}
  h.controls.inEdit = () => h.controls.own({ [entries]: [note(B, 'other user')] })
  assert.equal((await h.save(await h.read(), patch)).error.code, 'subagent-descriptions/partial')
  assert.deepEqual((await h.read()).routes, [note(B, 'other user'), note(D, '')])
  assert.equal(h.nativeCalls.length, 1)
  assert.deepEqual(h.calls, [])
})

test('neither an unconfirmed native mutation nor a failed second step can report success', async () => {
  const h = host()
  const patch = { add: [D], edits: [note(D, 'draft')] }
  h.controls.publishNative = false
  assert.equal((await h.save(await h.read(), patch)).error.code, 'subagent-descriptions/native-unconfirmed')
  assert.equal(h.calls.length, 0)
  h.controls.publishNative = true
  h.controls.publish = false
  assert.equal((await h.save(await h.read(), patch)).error.code, 'subagent-descriptions/partial')
  assert.deepEqual((await h.read()).routes.at(-1), note(D, ''))
  assert.equal(h.calls.length, 1)
})

// Render the actual source module, using only the hooks the notes card needs.
// Keep the real mirror, HTTP validation and two Host namespaces in this test.
async function panel(t, initial) {
  let target = initial
  const writes = [], hooks = [], elements = []
  let cursor, unsubscribe
  const react = {
    createElement(type, props, ...children) {
      const element = { type, ...props, children: children.flat() }
      elements.push(element)
      return element
    },
    useState(value) {
      const index = cursor++
      if (!(index in hooks)) hooks[index] = value
      return [hooks[index], update => { hooks[index] = typeof update === 'function' ? update(hooks[index]) : update }]
    },
    useCallback: fn => fn, useMemo: fn => fn(), useId: () => `field-${cursor++}`, useRef: () => ({ current: null }),
    useSyncExternalStore(subscribe, get) { unsubscribe ??= subscribe(() => {}); return get() },
  }
  const { SubagentDescriptions } = await import('../client-src/subagent-view.mjs')
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (init.method !== 'POST') return target.request()
    const payload = JSON.parse(init.body)
    writes.push(payload)
    return target.request(payload)
  })
  const api = createSubagentDescriptionsApi({ request, mirror, failureText, overrideIdentity })
  t.after(() => { unsubscribe?.(); api.dispose() })
  const catalog = { groups: [
    { id: A.provider, models: [{ id: A.model }, { id: C.model }, { id: D.model, name: 'Designer' }, { id: D.model }] },
    { id: B.provider, models: [{ id: B.model }] },
  ] }
  const render = () => {
    cursor = elements.length = 0
    return SubagentDescriptions({ React: react, api, catalog, t: (key, params) => params?.model ? `${key}:${JSON.stringify(params)}` : key })
  }
  const byText = label => elements.find(el => el.children.includes(label))
  const byLabel = (label, route) => elements.find(el => el['aria-label'] === (route ? `${label}:${JSON.stringify(route)}` : label))
  const toggle = () => elements.filter(el => el.role === 'switch')
  const type = (el, value) => { el.onChange({ currentTarget: { value } }); render() }
  const click = el => { assert.ok(!el.disabled); const pending = el.onClick(); render(); return pending }
  assert.equal(render().type, 'section')
  await api.load(); render()
  return { api, render, click, byLabel, byText, type, toggle, writes, elements,
    async reconnect(next) { target = next; await api.invalidate({ reset: true }); render() } }
}

test('the card stages the whole draft, retries only unconfirmed notes and scopes every edit to the Host', async t => {
  const h = host({ routes: [A, B], descriptions: [note(A, 'keep'), note(D, 'restore'), note(C, 'retired')] })
  const { api, render, click, byLabel, byText, type, toggle, writes, elements, reconnect } = await panel(t, h)
  assert.equal(byText('subagent.models').type, 'span')
  assert.equal(byText('subagent.models').onClick, undefined)
  assert.equal(byLabel('subagent.description', A).value, 'keep')
  click(byLabel('subagent.removeModel', A))
  click(byLabel('subagent.add'))
  type(byLabel('subagent.search'), 'ONE/relay designer')
  assert.equal(elements.filter(el => el['aria-label']?.startsWith('subagent.addNamed:')).length, 1)
  click(byLabel('subagent.addNamed', D))
  assert.equal(byLabel('subagent.description', D).value, 'restore')
  assert.ok(byLabel('subagent.description', B), 'similar looking provider/model keys are distinct')
  type(byLabel('subagent.description', D), ' ui layout ')
  click(byLabel('subagent.removeNamed', C))
  click(toggle()[0]); click(toggle()[1])
  assert.deepEqual(writes, [])
  assert.deepEqual(h.nativeCalls, [])
  assert.ok(byText('subagent.separate'))
  h.controls.publish = false
  await click(byText('subagent.save')); await api.load(); render()
  assert.ok(byText('subagent.partial'))
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0], { instance: writes[0].instance, expectedNativeRevision: 11, expectedRevision: 5,
    add: [D], remove: [A], enabled: true, injectIntoPrompt: true, edits: [note(D, 'ui layout'), note(C, '')] })
  h.controls.publish = true
  await click(byText('subagent.save')); render()
  assert.ok(byText('subagent.saved'))
  assert.equal(writes.length, 2)
  assert.equal(writes[1].add, undefined)
  assert.equal(writes[1].remove, undefined)
  assert.equal(writes[1].expectedNativeRevision, 12)
  assert.equal(h.nativeCalls.length, 1)
  assert.deepEqual((await h.read()).retained, [note(A, 'keep')])
  click(byLabel('subagent.removeModel', D)); click(toggle()[1]); click(byLabel('subagent.add'))
  type(byLabel('subagent.search'), 'hidden')
  await reconnect(host({ routes: [D] }))
  assert.equal(byLabel('subagent.search'), undefined)
  assert.equal(byLabel('subagent.description', D).value, '')
  assert.equal(byText('subagent.save').disabled, true)
  assert.deepEqual(toggle().map(el => el['aria-checked']), [false, false])
  assert.equal(writes.length, 2)
})

test('the mirror rejects an incomplete route receipt or missing historical notes instead of claiming a save', async t => {
  const h = host({ descriptions: [note(A, 'keep')] })
  const response = await h.read()
  let receipt
  t.mock.method(globalThis, 'fetch', async (_url, init) => Response.json({ ok: true, value: init.method ? receipt : response }))
  const api = createSubagentDescriptionsApi({ request, mirror, failureText, overrideIdentity })
  t.after(() => api.dispose())
  for (const changes of [{ routes: response.routes.slice(2) }, { retained: [] }, { nativeRevision: response.nativeRevision }]) {
    await api.load()
    receipt = { ...response, nativeRevision: response.nativeRevision + 1, routes: response.routes.slice(1), retained: [note(A, 'keep')], ...changes }
    await assert.rejects(api.save({ remove: [A] }, api.getSnapshot()), /Unconfirmed/)
  }
})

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
    enabled: false, injectIntoPrompt: false, nativeAvailable: true, nativeEnabled: false, nativeWritable: true,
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
  nativeVisible = true, delegationAvailable = true, live = false, ptc = false, createRouteFilter,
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
  const definitions = new Map([
    ['subagent', register('subagent')], ['list_subagent_models', register('list_subagent_models')], ['run_code', {}],
  ])
  const captured = new Set(ptc ? [definitions.get('run_code')] : [definitions.get('subagent'), definitions.get('list_subagent_models')])
  const step = live ? { toolStep: { agent, declares: definition => captured.has(definition) } } : { toolSet }
  h.controls.withdraw = name => definitions.delete(name)
  h.controls.selection = { allowedRoutes: () => [A] }
  const services = {
    namespace, getSettings: () => h.settings, createRouteFilter,
    getSubagentModelSelection: () => h.controls.selection,
    tools: { get(name, scope, current) {
      assert.equal(scope, agent); assert.equal(current, live ? undefined : toolSet)
      return ptc === (name === 'run_code') ? definitions.get(name) : undefined
    }, getRegistration(name, scope) { assert.equal(scope, agent); return definitions.get(name) } },
    sessionProjections: live ? {} : { checkpoint(session) {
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
    listener({ name: 'list_subagent_models', agent, ...step, arguments: args, signal: new AbortController().signal, ...execution },
      Object.freeze({ isError, value }), async () => decision)
  const assemble = overrides => section?.text({ agent, scope: agent, ...step, ...overrides }) ?? ''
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

test('hidden model notes disappear from both discovery and prompts without rewriting native availability', async () => {
  const allowed = Object.freeze([A, C])
  const native = [modelLine(A, 'A'), modelLine(C, 'C')].join('\n')
  const decision = Object.freeze({ kind: 'accept', value: native })
  let visible = () => false
  const d = discovery({ live: true, prompt: true, createRouteFilter: () => visible })
  d.controls.selection = { allowedRoutes: () => allowed }
  const query = () => d.call({ provider: A.provider }, native, { decision })
  assert.equal(d.assemble(), '')
  assert.equal(await query(), decision)
  visible = (provider, model) => provider === C.provider && model === C.model
  const result = await query()
  assert.ok(result.value.startsWith(native))
  for (const text of [d.assemble(), result.value]) {
    assert.ok(text.includes('lower case'))
    assert.ok(!text.includes('read exact uppercase'))
    assert.ok(!text.includes('other provider'))
  }
  visible = null
  for (const text of [d.assemble(), (await query()).value]) {
    assert.ok(text.includes('read exact uppercase'))
    assert.ok(text.includes('lower case'))
    assert.ok(!text.includes('new route'))
  }
  assert.equal(d.controls.selection.allowedRoutes(), allowed)
  assert.deepEqual(allowed, [A, C])
  d.dispose()
})

test('live policy rechecks each channel on the same step and never reuses stale or malformed grants', async () => {
  for (const ptc of [false, true]) {
    const d = discovery({ live: true, ptc, prompt: true })
    const list = [modelLine(A, 'A'), modelLine(C, 'C')].join('\n')
    const query = () => d.call({ provider: A.provider }, list)
    const a = note(A, 'read exact uppercase'), c = note(C, 'lower case')
    for (const [allowed, expected] of [[[A], a], [[C], c], [undefined], [null], [[]], [[A, A]], [[{ ...A, extra: true }]], [[A], a]]) {
      d.controls.selection = { allowedRoutes: () => allowed }
      const prompt = d.assemble(), result = (await query()).value ?? ''
      for (const text of [prompt, result]) {
        assert.equal(text.includes(a.description), expected === a)
        assert.equal(text.includes(c.description), expected === c)
      }
    }
    for (const selection of [undefined, { allowedRoutes() { throw new Error('invalid') } }]) {
      d.controls.selection = selection
      assert.equal(d.assemble(), '')
      assert.equal((await query()).value, undefined)
    }
    d.controls.selection = { allowedRoutes: () => [A] }
    d.controls.native({ enabled: true, allowedModels: [C] })
    assert.equal(d.assemble(), '')
    assert.equal((await query()).value, undefined)
    assert.equal(d.checkpointCount(), 0)
  }
})

test('current delivery requires the actual step and scoped definitions, including PTC bindings', async () => {
  for (const ptc of [false, true]) {
    const d = discovery({ live: true, ptc, prompt: true })
    const query = execution => d.call({ provider: A.provider }, modelLine(A, 'A'), { execution })
    for (const toolStep of [undefined, { agent: {}, declares: () => true }, { agent: d.agent, declares: () => false }]) {
      assert.equal(d.assemble({ toolStep }), '')
      assert.equal((await query({ toolStep })).value, undefined)
    }
    assert.equal((await query({ definition: {} })).value, undefined)
    d.controls.withdraw('subagent')
    assert.equal(d.assemble(), '')
    assert.equal((await query()).value, undefined)
  }
})

test('a missing legacy grant never falls back to the live setting or caches a denial', () => {
  const policy = []
  const d = discovery({ prompt: true, policy })
  assert.equal(d.assemble(), '')
  policy.push(A)
  assert.match(d.assemble(), /read exact uppercase/)
  assert.equal(d.checkpointCount(), 2)
})

const install = process.env.TML_TEST_DSH_INSTALL

test('installed DSH assembles routing notes and enriches discovery without rewriting schemas', { skip: !install, timeout: 5000 }, async t => {
  const requireDsh = createRequire(resolve(install, 'package.json'))
  const load = name => import(pathToFileURL(requireDsh.resolve('@deepseek-ai/' + name)).href)
  const [{ Context }, { SystemPrompt, renderPrompt }, { ToolsService, defineTool }, { ToolStep }, nativeRoot,
    { assembleContextFor }, { SessionDataService, ReadonlyArraySessionData }, { SessionProjectionRegistry },
    { SubagentModelSelectionConfig }] = await Promise.all([
    load('cordis'), load('dsh-system-prompt'), load('dsh-tools'), load('dsh-tools/pipeline'), load('dsh-tool-registry-native'),
    load('dsh-agent'), load('dsh-session-data'), load('dsh-session-projection'), load('dsh-tool-subagent/model-selection-settings'),
  ])
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  // In-memory log; exercise the actual projection and prompt admission services without persistence.
  await ctx.plugin(SessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolsService)
  await ctx.plugin(nativeRoot)
  await ctx.plugin(SubagentModelSelectionConfig, { enabled: true, allowedModels: [A] })
  let scope
  await ctx.plugin({ inject: ['tools', 'systemPrompt', 'sessionProjections', 'sessionData'], apply(child) { scope = child } })
  assert.ok(scope)
  const native = modelLine(A, 'Native')
  const register = config => scope.tools.register(defineTool({
    output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
    ...config,
  }))
  const unregister = register({
    name: 'subagent', description: 'Delegate work',
    parameters: { provider: { type: 'string' }, model: { type: 'string', description: 'Exact model ID' } },
    execute() { assert.fail('No delegation is needed to assemble the prompt') },
  })
  const h = host({ routes: [A, B], prompt: true, share: false,
    descriptions: [note(A, '{{literal_notes}}'), note(B, 'not authorized')] })
  const services = { namespace, getSettings: () => h.settings, tools: scope.tools, sessionProjections: scope.sessionProjections,
    getSubagentModelSelection: () => scope.get('subagentModelSelection') }
  const dispose = registerSubagentDescriptionPrompt(scope, services)
  registerSubagentDescriptionHook(scope, services)
  const agent = { session: new ReadonlyArraySessionData({ header: { id: 'test' }, inheritedEventCount: 0, events: [] }, scope.sessionData) }
  const signal = new AbortController().signal
  const context = { ...assembleContextFor(agent, signal), modelSelection: { provider: 'root', model: 'main' },
    toolStep: ToolStep.capture(scope.tools, agent) }
  const assembly = await scope.systemPrompt.assemble(context)
  const prompt = renderPrompt(assembly)
  assert.ok(prompt.includes(JSON.stringify(note(A, '{{literal_notes}}'))))
  assert.doesNotMatch(prompt, /not authorized/)
  assert.deepEqual(assembly.tools.map(tool => tool.name), ['subagent'])
  assert.equal(assembly.tools[0].parameters.properties.model.description, 'Exact model ID')
  const removeDiscovery = register({
    name: 'list_subagent_models', description: 'Inspect the routes available for explicit subagent model selection.',
    parameters: { provider: { type: 'string' } }, execute: () => native,
  })
  const toolStep = ToolStep.capture(scope.tools, agent)
  const query = async () => {
    const { results: [{ result }] } = await scope.tools.execute({ agent, signal, toolStep,
      calls: [{ id: 'call', name: 'list_subagent_models', arguments: JSON.stringify({ provider: A.provider }) }],
    })
    assert.equal(result.isError, false, result.message)
    assert.equal(result.content[0].text, result.value)
    return result.value
  }
  assert.equal(await query(), native)
  h.controls.own({ [injectIntoPrompt]: false, [enabled]: true })
  assert.doesNotMatch(renderPrompt(await scope.systemPrompt.assemble(context)), /literal_notes/)
  assert.match(await query(), /literal_notes/)
  unregister()
  assert.equal(await query(), native)
  removeDiscovery()
  dispose()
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
