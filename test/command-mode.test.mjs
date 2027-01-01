import './setup.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { apply as applyHost, Config } from '../index.js'
import * as commandMode from '../lib/command-mode.js'

const { COMMAND_MODE_FIELD, registerCommandModePrompt, registerCommandModeRoute } = commandMode

const namespace = 'the-model-list'
const main = { session: { header: { origin: 'local' }, surface: { nodes: [], systemNodes: [] } } }
const contextOf = agent => ({ agent, scope: agent })
const child = { session: { header: { origin: 'subagent', delegationDepth: 1 }, surface: { nodes: [], systemNodes: [] } } }

function settingsFixture() {
  const values = { [COMMAND_MODE_FIELD]: false, hidden: ['keep/model'], subagentDescriptionsInPrompt: true }
  let revision = 4, route, registered = true
  const writes = []
  const settings = { writable: true, publish: true,
    describe(options) {
      assert.deepEqual(options, { redactSecrets: true })
      return [{ ns: namespace, revision, value: { ...values } }]
    },
    async mutate(ns, ops, expectedRevision) {
      assert.equal(ns, namespace)
      assert.equal(expectedRevision, revision)
      writes.push(ops)
      if (settings.publish) { values[ops[0].path[0]] = ops[0].value; revision++ }
    },
  }
  let dispose
  registerCommandModeRoute({ effect: register => { dispose = register() } }, {
    namespace, getSettings: () => settings,
    connection: { fetch: { register(registeredRoute) { route = registeredRoute; return () => { registered = false } } } },
  })
  assert.equal(route.path, '/api/dsh-the-model-list/command-mode')
  assert.equal(route.requestBody, 'buffered')
  const request = async body => {
    const response = await route.fetch(new Request('http://localhost' + route.path,
      body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }))
    assert.equal(response.headers.get('cache-control'), 'no-store')
    return { status: response.status, ...(await response.json()) }
  }
  const save = ({ instance, revision }, enabled) => request({ instance, expectedRevision: revision, enabled })
  return { request, save, settings, writes, values, dispose, registered: () => registered }
}

test('command mode settings default off and write only the revision-fenced preference', async () => {
  assert.equal(Config({})[COMMAND_MODE_FIELD].get(), false)
  assert.equal(Config({ [COMMAND_MODE_FIELD]: true })[COMMAND_MODE_FIELD].get(), true)
  const host = settingsFixture()
  const { value: initial } = await host.request()
  assert.deepEqual(initial, { instance: initial.instance, revision: 4, enabled: false, writable: true })
  assert.equal((await host.save(initial, 'yes')).status, 400)
  assert.equal((await host.save({ ...initial, instance: 'another-host' }, true)).error.code, 'command-mode/instance')
  host.settings.writable = false
  assert.equal((await host.save(initial, true)).status, 403)
  assert.deepEqual(host.writes, [])
  host.settings.writable = true
  const saved = await host.save(initial, true)
  assert.equal(saved.status, 200)
  assert.deepEqual(saved.value, { ...initial, enabled: true, revision: 5 })
  assert.deepEqual(host.writes, [[{ op: 'set', path: [COMMAND_MODE_FIELD], value: true }]])
  assert.deepEqual(host.values.hidden, ['keep/model'])
  assert.equal(host.values.subagentDescriptionsInPrompt, true)
  assert.equal((await host.save(initial, false)).error.code, 'command-mode/conflict')
  assert.deepEqual((await host.save(saved.value, true)).value, saved.value)
  host.settings.publish = false
  assert.equal((await host.save(saved.value, false)).error.code, 'command-mode/unconfirmed')
  host.dispose()
  assert.equal(host.registered(), false)
  assert.equal((await host.request()).error.code, 'command-mode/instance')
})

test('the Host registers command prompts only after installation and reads the live preference', async () => {
  const { createFeatureManager } = await import('../lib/feature-manager.js')
  const { profileDataFile } = await import('../lib/profile-store.js')
  const file = profileDataFile('features.json', { importLegacy: false })
  const sections = []
  const systemPrompt = { getSectionOrder: () => 2800, section: section => { sections.push(section) } }
  let enabled = false
  const start = () => applyHost({
    inject(services, mount) {
      if (services.length === 1 && services[0] === 'systemPrompt') mount({ systemPrompt })
    },
    effect() {},
  }, { [COMMAND_MODE_FIELD]: { get: () => enabled } })
  start()
  assert.equal(sections.length, 0)
  const manager = createFeatureManager({ file })
  assert.equal(manager.host('command-mode'), null)
  await manager.install({ id: 'command-mode' }, {
    content: readFileSync(new URL('../dist/feature-packs/command-mode-3.5.1.json', import.meta.url), 'utf8'),
  })
  start()
  assert.equal(sections.length, 1)
  const [section] = sections
  assert.equal(section.name, 'the-model-list:command-mode')
  assert.equal(section.order, 2802)
  assert.equal(section.interpolate, false)
  assert.equal(section.text(contextOf(main)), '')
  enabled = true
  const text = section.text(contextOf(main))
  assert.match(text, /own planning, task dispatch, review and acceptance, summaries, and all user communication/)
  assert.match(text, /delegate execution work/)
  assert.equal(section.text(contextOf({ session: { header: { origin: 'fork' } } })), text)
  assert.equal(section.text({}), '')
  assert.equal(section.text(contextOf(child)), '')
  assert.equal(section.text(contextOf({ session: { header: { delegationDepth: 1 } } })), '')
  assert.equal(section.text({ agent: main, scope: child }), '')
  assert.equal(section.text({ ...contextOf(main), signal: AbortSignal.abort() }), '')
  enabled = false
  assert.equal(section.text(contextOf(main)), '')
})

const install = process.env.TML_TEST_DSH_INSTALL
const fromDsh = install && createRequire(resolve(install, 'package.json'))
const load = name => import(pathToFileURL(fromDsh.resolve('@deepseek-ai/' + name)).href)
const manifest = new URL('../package.json', import.meta.url)

test('the former command-mode plugin is no longer exported', () => {
  const fromBundle = createRequire(manifest)
  assert.throws(() => fromBundle.resolve('dsh-the-model-list/command-mode'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
  assert.equal(Object.hasOwn(commandMode, 'apply'), false)
  assert.equal(Object.hasOwn(commandMode, 'inject'), false)
})

test('the installed DSH YAML parser finds only the three Host entries in the bundle patch', { skip: !install }, async () => {
  const include = fromDsh.resolve('@deepseek-ai/cordis-plugin-include')
  const { applyEntryPatches, entryListSchema, parseEntryYaml } = await import(pathToFileURL(include).href)
  const yaml = parseEntryYaml ?? (text => createRequire(include)('js-yaml').load(text, { schema: entryListSchema }))
  const bundle = JSON.parse(readFileSync(manifest, 'utf8'))
  const patchURL = new URL(bundle.dsh.bundle.patch, manifest)
  const patches = yaml(readFileSync(patchURL, 'utf8'))
  const result = applyEntryPatches([], patches, warning => assert.fail(warning))
  const rows = Array.isArray(result) ? result : result.data
  assert.deepEqual(rows, [
    { id: 'the-model-list', name: 'dsh-the-model-list', config: {} },
    { id: 'the-model-list-response', name: 'dsh-the-model-list/response', config: {} },
    { id: 'the-model-list-relay', name: 'dsh-the-model-list/relay', config: {} },
  ])
})

test('installed DSH adds one prompt section while preserving child prompts, complete prompts and tool schemas', { skip: !install, timeout: 5000 }, async t => {
  const [{ Context }, { SystemPrompt, renderPrompt }, { createScope, bindScopeParent }, { assembleContextFor }] = await Promise.all([
    load('cordis'), load('dsh-system-prompt'), load('dsh-scope'), load('dsh-agent'),
  ])
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  // No Session events are committed in this fixture. Use the projection's actual initial state.
  ctx.provide('sessionProjections', {
    register(definition) { return { stateOf: () => definition.init() } },
  })
  await ctx.plugin(SystemPrompt)
  let scope
  await ctx.plugin({ inject: ['systemPrompt'], apply(injected) { scope = injected } })

  const complete = { session: main.session }
  bindScopeParent(child, main)
  const completeScope = createScope(scope, complete)
  completeScope.ctx.systemPrompt.section({ name: 'test:complete', order: 0, text: 'Complete preset', complete: true })
  const schemas = [{ name: 'subagent', description: 'Existing delegation tool', parameters: {
    type: 'object', properties: { task: { type: 'string', description: 'Work assignment' } }, required: ['task'],
  } }]
  scope.systemPrompt.tools(() => ({ schemas }))
  let enabled = false
  registerCommandModePrompt(scope, () => enabled)

  const signal = new AbortController().signal
  const assemble = async agent => {
    const prompt = await scope.systemPrompt.assemble(assembleContextFor(agent, signal))
    if (typeof prompt.systemUpdates !== 'function') return prompt
    // Compare the actual writes, not per-assembly closures or freshly generated message IDs.
    const systemUpdates = prompt.systemUpdates(false).map(({ message: { id, ...message }, ...update }) => ({ ...update, message }))
    return { ...prompt, systemUpdates }
  }
  const baseline = await assemble(main)
  const childBaseline = await assemble(child)
  const completeBaseline = await assemble(complete)
  assert.doesNotMatch(renderPrompt(baseline), /## Command mode/)
  assert.equal(renderPrompt(completeBaseline), 'Complete preset')
  enabled = true
  const injected = await assemble(main)
  assert.equal(renderPrompt(injected).match(/## Command mode/g)?.length, 1)
  assert.deepEqual(injected.sections.filter(section => section.name !== 'the-model-list:command-mode'),
    baseline.sections.filter(section => section.name !== 'the-model-list:command-mode'))
  assert.deepEqual(injected.tools, schemas)
  assert.deepEqual(await assemble(child), childBaseline)
  assert.deepEqual(await assemble(complete), completeBaseline)
  enabled = false
  assert.deepEqual(await assemble(main), baseline)
})
