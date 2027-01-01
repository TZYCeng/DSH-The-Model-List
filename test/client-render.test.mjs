import { editHiddenRoutes } from '../client-src/visibility-codec.mjs'
import * as commandClient from '../client-src/optional/command-mode.mjs'
import * as notesClient from '../client-src/optional/subagent-descriptions.mjs'
import { createFeatureManifest } from '../lib/feature-catalog.js'
/**
 * Rendering smoke test for the shipped bundle.
 *
 * The unit suite passed 115/115 while every model switch on the settings page
 * threw `ReferenceError: FIELD is not defined`: the hygiene test only scans
 * `identifier(` call sites, and the bundle test only checks that the factory
 * returns `{ inject, apply }`. Neither ever RENDERS the section.
 *
 * This test evaluates the real `client.js` against a minimal React and a fake
 * `ctx`, renders the settings section with a loaded catalog, and clicks every
 * interactive control. A thrown handler fails the test.
 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const code = readFileSync(path.join(root, 'client.js'), 'utf8')

/** Catalog the render uses; shapes mirror lib/model-info.js output. */
const CATALOG = {
  ok: true,
  value: {
    groups: [
      {
        id: 'relay',
        name: 'Relay',
        models: [
          {
            id: 'grok-4.7',
            name: 'grok-4.7',
            kind: 'chat',
            inputModalities: ['text', 'image'],
            contextWindow: 500000,
            reasoningSupported: true,
            reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' },
            sources: { kind: 'config', modalities: 'config', context: 'config', reasoning: 'config' },
          },
          {
            id: 'plain-model',
            name: 'plain-model',
            kind: 'chat',
            inputModalities: ['text'],
            contextWindow: 128000,
            sources: { kind: 'snapshot', modalities: 'snapshot', context: 'snapshot', reasoning: 'unknown' },
          },
          {
            id: 'gpt-image-2',
            name: 'gpt-image-2',
            kind: 'image',
            inputModalities: ['text', 'image'],
            outputModalities: ['image'],
            sources: { kind: 'provider', modalities: 'provider', context: 'unknown', reasoning: 'unknown' },
          },
          {
            id: 'glm-5.3',
            name: 'glm-5.3',
            kind: 'chat',
            inputModalities: ['text'],
            sources: { kind: 'snapshot', modalities: 'official', context: 'unknown', reasoning: 'unknown' },
            correction: { id: 'glm-5.3', code: 'glm-5.3-text-only', note: 'text only', source: 'https://x' },
          },
        ],
      },
      { id: 'empty-route', name: 'Empty', models: [] },
    ],
    failures: [],
    providers: [
      { id: 'relay', host: 'relay.example', status: 'ok', models: 4, capabilities: 2, pricing: 'ok' },
    ],
    learned: {
      models: 3,
      updatedAt: Date.now(),
      features: ['applyInput', 'reload', 'overrides', 'verify', 'checkerBudget', 'verifyWeb'],
    },
    generatedAt: 1,
  },
}

/**
 * Build one render pass against the real bundle.
 * @returns the harness: render(), elements collected in the last pass, and every
 *   handler that threw (which the test asserts is empty).
 */
function createHarness({ catalog = CATALOG, formValue = { hidden: ['relay/plain-model'], applyInput: true }, writable = true, revision = 7,
  overrideRead, overrideWrite, subagentRequest, commandModeRequest, catalogRead, providerSync, featureRequest, packs = [], collapsed = [] } = {}) {
  const postedOverrides = []
  const editorState = []
  let slots
  let sectionEpoch
  const elements = []
  const effects = []
  const state = []
  let cursor = 0

  const makeElement = (type, props, ...children) => {
    const element = { type, props: { ...(props ?? {}), children: children.flat() } }
    elements.push(element)
    return element
  }

  const react = {
    createElement: makeElement,
    Fragment: 'Fragment',
    useState: (initial) => {
      // Re-seed per render pass is not how React works; this harness keeps one
      // component instance alive across renders, which is what a click needs.
      const slot = cursor++
      const target = slots
      if (target[slot] === undefined) target[slot] = typeof initial === 'function' ? initial() : initial
      const setter = (next) => {
        target[slot] = typeof next === 'function' ? next(target[slot]) : next
      }
      return [target[slot], setter]
    },
    useEffect: (fn) => { effects.push(fn) },
    useLayoutEffect: (fn) => { effects.push(fn) },
    useMemo: (factory) => factory(),
    useCallback: (fn) => fn,
    useRef: (value) => {
      const slot = cursor++
      return slots[slot] ??= { current: value }
    },
    useId: () => 'test-id-' + cursor++,
    useSyncExternalStore: (subscribe, getSnapshot) => {
      const slot = cursor++
      if (!(slot in slots)) slots[slot] = subscribe(() => {})
      return getSnapshot()
    },
  }

  const formState = { value: { ...formValue }, writable, status: 'ready', revision }
  const writes = []
  const registrations = { section: null }
  const remoteEvents = new Map()
  const lifecycleEvents = new Map()
  const fetches = []
  const effectScope = {
    effect: (fn) => {
      const dispose = fn()
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    },
  }
  const ctx = {
    effect: (fn) => {
      const dispose = fn()
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    },
    on: (name, handler) => { lifecycleEvents.set(name, handler); return () => lifecycleEvents.delete(name) },
    inject: (_deps, callback) =>
      callback({ modelDirectories: { directoryFor: (id) => id }, effect: effectScope.effect }),
    locale: { register: () => () => {}, bind: () => (key) => key },
    remote: {
      $on: (name, handler) => { remoteEvents.set(name, handler); return () => remoteEvents.delete(name) },
      session: { modelCatalog: async () => ({ ok: true, value: { groups: [] } }) },
    },
    slots: {
      inject: (_name, callback) => callback(),
      register: (_options, component) => {
        registrations.section = component
        return () => {}
      },
    },
  }

  const digest = 'a'.repeat(64)
  const sandbox = {
    importPack(url) {
      for (const [id, module] of [['command-mode', commandClient], ['subagent-descriptions', notesClient]]) {
        if (packs.includes(id) && url === `/api/dsh-the-model-list/features/client/${id}.mjs?v=${digest}`) return module
      }
      throw new Error('Unexpected optional client')
    },
    window: {
      __ModuleLoader__: {
        load(definition) {
          sandbox.__exported = definition.factory((name) => {
            if (name === 'react') return react
            throw new Error('unexpected require: ' + name)
          })
        },
      },
      localStorage: { getItem: (key) => key.includes('collapsed-groups') ? JSON.stringify(collapsed) : null, setItem: () => {} },
    },
    document: {
      baseURI: 'http://127.0.0.1:1/',
      createElement: () => ({ dataset: {}, remove() {}, click() {}, textContent: '' }),
      head: { appendChild() {} },
      body: { appendChild() {}, removeChild() {} },
      querySelector: () => null,
    },
    URL, AbortController, AbortSignal, DOMException, TextEncoder,
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => ({ unref() {} }),
    clearInterval: () => {},
    fetch: async (url, init) => {
      fetches.push(String(url))
      if (String(url).endsWith('/features')) return Response.json({ ok: true, value: {
        features: packs.map(id => ({ id, digest, enabled: true, installed: true })),
      } })
      if (featureRequest && String(url).includes('/features/')) return featureRequest(String(url).split('/').at(-1), init)
      if (String(url).endsWith('/sync-provider')) return providerSync(init)
      if (String(url).endsWith('/visibility')) {
        if (init?.method === 'POST') {
          const { instance, expectedRevision, visible, routes, preferences } = JSON.parse(init.body)
          assert.equal(instance, 'host-a')
          assert.ok(formState.writable && expectedRevision === formState.revision)
          const field = preferences ? 'preferences' : 'hidden'
          const value = preferences ?? editHiddenRoutes(formState.value.hidden, routes, visible)
          writes.push({ field, value, expectedRevision })
          formState.value = { ...formState.value, [field]: value }; formState.revision++
        }
        return Response.json({ ok: true, value: { instance: 'host-a', revision: formState.revision, writable: formState.writable, hidden: formState.value.hidden, preferences: formState.value.preferences } })
      }
      if (String(url).endsWith('/subagent-descriptions')) return subagentRequest(init)
      if (String(url).endsWith('/command-mode')) return commandModeRequest(init)
      if (String(url).endsWith('/overrides') && init?.method === 'POST') {
        const body = JSON.parse(init.body)
        postedOverrides.push(body)
        return overrideWrite ? overrideWrite(body) : Response.json({ ok: true, value: { overrides: [], revisions: [] } })
      }
      if (String(url).endsWith('/overrides')) return overrideRead?.() ?? Response.json({ ok: true, value: { overrides: [], revisions: [] } })
      if (String(url).endsWith('/verify')) return Response.json({ ok: true, value: { state: { running: false, done: 0, total: 0 }, learned: { models: 0 } } })
      if (catalogRead && String(url).includes('/models')) return catalogRead()
      return Response.json(catalog)
    },
  }

  // Node's vm.Script has no browser module loader. Redirect only the native
  // import expression to an exact, allowlisted local ESM for this fixture.
  vm.runInNewContext(code.replace('import(url)', 'importPack(url)'), sandbox, { filename: 'client.js' })
  const exported = sandbox.__exported
  exported.apply(ctx)
  const Section = registrations.section
  if (typeof Section !== 'function') throw new Error('the settings section did not register')

  const t = (key, params) => /^(sync\.(done|progress|failed|every)|group\.(count|matchCount|show|hide)|row\.visibilityNamed|page\.(show|confirm|doEnable|doDisable|matchCount)|override\.(providerWritten|providerSkipped|localOnly|localRetained|unresolvedEfforts|reusedEfforts|referencePreservedEfforts))/.test(key) && params
    ? key + ':' + JSON.stringify(params) : key
  const editorT = (key, values) => values ? `${key}: ${JSON.stringify(values)}`
    : key.startsWith('effort.') ? key.slice('effort.'.length) : key
  const render = () => {
    elements.length = 0
    slots = state
    cursor = 0
    const section = Section({ t })
    if (section.props.key !== sectionEpoch) {
      sectionEpoch = section.props.key
      state.splice(1).forEach(slot => { if (typeof slot === 'function') slot() })
      editorState.length = 0
    }
    const tree = section.type(section.props)
    const directory = elements.find(node => node.type?.name === 'ModelDirectory')
    if (directory) directory.type(directory.props)
    return tree
  }
  const featureFrame = []
  const renderFeatures = () => {
    render()
    const panel = elements.find(node => node.type?.name === 'FeatureOverview')
    assert.ok(panel)
    slots = featureFrame; cursor = 0; elements.length = 0
    return panel.type(panel.props)
  }
  const notesFrame = []
  const providerFrame = []
  const renderProviders = () => {
    render()
    const panel = elements.find(node => node.type?.name === 'ProviderToolbar')
    assert.ok(panel)
    slots = providerFrame; cursor = 0; elements.length = 0
    return panel.type(panel.props)
  }
  const commandModeFrame = []
  const renderCommandMode = () => {
    render()
    const panel = elements.find(node => node.type?.name === 'CommandModeSettings')
    assert.ok(panel)
    slots = commandModeFrame; cursor = 0; elements.length = 0
    return panel.type(panel.props)
  }
  const renderNotes = () => {
    render()
    const panel = elements.find(node => node.type?.name === 'SubagentDescriptions')
    assert.ok(panel)
    slots = notesFrame; cursor = 0; elements.length = 0
    return panel.type(panel.props)
  }
  const renderEditor = () => {
    render()
    const editor = elements.find((node) => node.type.name === 'ModelOverrideEditor')
    assert.ok(editor, 'settings row must open the editor')
    elements.length = 0
    slots = editorState
    cursor = 0
    return editor.type({ ...editor.props, t: editorT })
  }

  /** Every clickable control in the last render pass. */
  const controls = () =>
    elements.filter(
      (element) =>
        element.type === 'button' &&
        typeof element.props.onClick === 'function' &&
        element.props.disabled !== true,
    )

  return { render, renderEditor, renderNotes, renderFeatures, renderCommandMode, renderProviders, effects, elements, controls, writes, postedOverrides, exported, formState, t, remoteEvents, lifecycleEvents, fetches }
}

/** Run data effects so the section sees a loaded catalog. */
async function settle(harness) {
  for (const fn of harness.effects.splice(0)) await fn()
  await new Promise((resolve) => setTimeout(resolve, 20))
}

/** Values from the vm sandbox are a different realm; compare as plain JSON. */
function plain(value) {
  return JSON.parse(JSON.stringify(value))
}

test('the settings section renders a loaded catalog without throwing', async () => {
  const harness = createHarness()
  openPage(harness, 'page.title')
  await settle(harness)
  const tree = harness.render()
  assert.ok(tree !== null && tree !== undefined)
  const titles = harness.elements
    .filter((element) => String(element.props.className).includes('mvp_rowTitle'))
    .map((element) => [].concat(element.props.children).flat().join(''))
  assert.deepEqual(plain(titles), ['grok-4.7', 'plain-model', 'gpt-image-2', 'glm-5.3'])
})

test('every enabled control in the header and filters is safe to click', async () => {
  const harness = createHarness()
  openPage(harness, 'page.title')
  await settle(harness)
  harness.render()
  const baseline = harness.controls().length
  assert.ok(baseline >= 8, `expected the header and filter controls, got ${baseline}`)
  const thrown = []
  for (const control of harness.controls()) {
    try {
      control.props.onClick()
    } catch (error) {
      thrown.push(`${control.props.className}: ${error.message}`)
    }
  }
  assert.deepEqual(thrown, [])
})

const pause = () => new Promise(setImmediate)
const byClass = (harness, name) => harness.elements.find(node => node.props.className?.split(' ').includes(name))
const hasKey = (child, key) => typeof child === 'string' && (child === key || child.startsWith(key + ':'))
const byText = (harness, key) => harness.elements.find(node => node.props.children.some(child => hasKey(child, key)))
const globalBulkButtons = (ui, key) => ui.elements.filter(n => n.type === 'button' && n.props.children.includes(key) && !n.props['aria-label'])
const globalBulk = (ui, key) => globalBulkButtons(ui, key)[0]
const byRole = (harness, name) => harness.elements.find(node => node.type?.name === name)
const settingField = (harness, key) => harness.elements.find(node => node.props['aria-label'] === key)
const titles = (harness) => harness.elements.filter(node => node.props.className === 'mvp_rowTitle').map(node => node.props.children[0])
function openPage(harness, label) {
  harness.render()
  byClass(harness, 'mvp_modelNav').props.children.find(node => node.props.children.includes(label)).props.onClick()
  return harness.render()
}
async function loaded(config, label = 'page.title') {
  const harness = createHarness(config)
  openPage(harness, label); await settle(harness); harness.render(); return harness
}
const toggleFor = (harness, name) => harness.elements.find(node => node.props.role === 'switch' && node.props['aria-label']?.includes('"name":"' + name + '"'))
const search = (harness, value) => { harness.render(); settingField(harness, 'page.searchPlaceholder').props.onInput({ target: { value } }); harness.render() }

test('the per-model switch commits an explicit, revisioned visibility edit (the FIELD regression)', async () => {
  const ui = await loaded()
  const toggle = toggleFor(ui, 'grok-4.7')
  assert.ok(toggle); toggle.props.onClick(); await pause()
  assert.deepEqual(plain(ui.writes), [{ field: 'hidden', expectedRevision: 7, value: ['relay/plain-model', 'relay/grok-4.7'] }])
})

test('one pair of count-free toolbar actions confirms exact routes and cancels without writing', async () => {
  const ui = await loaded({ formValue: { hidden: ['relay/plain-model', 'missing-provider/keep-this'] } })
  const expected = [
    { provider: 'relay', model: 'plain-model', kind: 'chat', name: 'plain-model' },
    { provider: 'relay', model: 'gpt-image-2', kind: 'image', name: 'gpt-image-2' },
  ]
  assert.deepEqual(JSON.parse(byText(ui, 'group.count').props.children[0].slice('group.count:'.length)), { total: 4 })
  assert.equal(byText(ui, 'group.showAll'), undefined)
  assert.equal(byText(ui, 'group.hideAll'), undefined)
  for (const key of ['page.hideAll', 'page.showAll']) {
    const buttons = globalBulkButtons(ui, key)
    assert.equal(buttons.length, 1)
    assert.ok(buttons[0].props['aria-describedby'])
    assert.ok(ui.elements.some(n => n.props.id === buttons[0].props['aria-describedby']))
  }
  globalBulk(ui, 'page.hideAll').props.onClick(); ui.render()
  const hide = byRole(ui, 'SettingsConfirm')
  assert.deepEqual(plain(hide.props.targets).map(route => route.model), ['grok-4.7', 'glm-5.3'])
  hide.props.onCancel(); ui.render()
  globalBulk(ui, 'page.showAll').props.onClick(); ui.render()
  const dialog = byRole(ui, 'SettingsConfirm'); assert.ok(dialog)
  assert.deepEqual(plain(dialog.props.targets), expected); assert.match(dialog.props.title, /"count":2/)
  assert.match(dialog.props.description, /page.scopeCatalog/)
  assert.deepEqual(ui.writes, []); dialog.props.onCancel(); ui.render(); assert.equal(byRole(ui, 'SettingsConfirm'), undefined)
  globalBulk(ui, 'page.showAll').props.onClick(); ui.render(); byRole(ui, 'SettingsConfirm').props.onConfirm(); await pause()
  assert.equal(ui.writes.length, 1)
  assert.deepEqual(plain(ui.writes[0].value), editHiddenRoutes(['missing-provider/keep-this'], expected, true))
  ui.render(); assert.equal(toggleFor(ui, 'gpt-image-2').props['aria-checked'], true)
})

test('oversized visibility selection explains the limit before confirming or writing', async () => {
  const catalog = structuredClone(CATALOG)
  const models = Array.from({ length: 1800 }, (_, i) => ({ id: String(i), name: '模'.repeat(210), kind: 'chat' }))
  catalog.value.groups = [{ id: 'large', name: 'Large', models }]
  const ui = await loaded({ catalog, formValue: { hidden: [] }, collapsed: ['large'] })
  const hide = globalBulk(ui, 'page.hideAll')
  assert.equal(hide.props.disabled, false)
  hide.props.onClick(); ui.render()
  assert.equal(byRole(ui, 'SettingsConfirm'), undefined)
  assert.ok(byText(ui, 'page.batchTooLarge'))
  await pause(); ui.render()
  assert.equal(byRole(ui, 'SettingsConfirm'), undefined)
  assert.deepEqual(ui.writes, [])
})

test('filtering to two of 239 hidden routes never presents a global reset or writes a nonmatch', async () => {
  const catalog = structuredClone(CATALOG)
  const models = Array.from({ length: 239 }, (_, i) => ({ id: i < 2 ? `match-${i}` : `other-${i}`, name: i < 2 ? `match-${i}` : `other-${i}`, kind: 'chat' }))
  catalog.value.groups = [{ id: 'relay', name: 'Relay', models }]
  const ui = await loaded({ catalog, formValue: {hidden: models.map(m => 'relay/' + m.id)}, collapsed:['relay'] })
  assert.deepEqual(titles(ui), []); search(ui, 'match-')
  assert.deepEqual(titles(ui), [], 'filtering must not expand the persisted fold')
  byText(ui, 'page.expandMatches').props.onClick(); ui.render()
  assert.deepEqual(titles(ui), ['match-0', 'match-1'], 'the user can expand just the filtered results')
  assert.deepEqual(JSON.parse(byText(ui, 'group.matchCount').props.children[0].slice('group.matchCount:'.length)), { matches: 2, total: 239 })
  const local = byClass(ui, 'mvp_providerVisibility')
  assert.equal(local.props.role, 'group')
  const [show, hide] = local.props.children
  assert.match(show.props['aria-label'], /^page[.]showProvider/)
  assert.match(hide.props['aria-label'], /^page[.]hideProvider/)
  show.props.onClick(); ui.render()
  const providerDialog = byRole(ui, 'SettingsConfirm')
  assert.equal(providerDialog.props.targets.length, models.length)
  assert.match(providerDialog.props.description, /page[.]scopeProvider/)
  providerDialog.props.onCancel(); ui.render()
  assert.deepEqual(ui.writes, [])
  assert.equal(globalBulk(ui, 'page.hideAll').props.disabled, true)
  assert.equal(globalBulk(ui, 'page.showAll').props.children[0], 'page.showAll')
  globalBulk(ui, 'page.showAll').props.onClick(); ui.render(); const dialog = byRole(ui, 'SettingsConfirm')
  assert.match(dialog.props.description, /page.scopeFiltered/); assert.match(dialog.props.title, /"count":2/)
  assert.deepEqual(plain(dialog.props.targets).map(x => x.model), ['match-0', 'match-1']); assert.deepEqual(ui.writes, [])
  dialog.props.onConfirm(); await pause(); assert.deepEqual(plain(ui.writes[0].value), models.slice(2).map(m => 'relay/' + m.id))
  search(ui, ''); assert.deepEqual(titles(ui), [], 'clearing the search restores the unfiltered fold preference')
})

test('when the confirmed targets change identity but not count, confirmation is invalidated', async () => {
  const ui = await loaded()
  globalBulk(ui, 'page.showAll').props.onClick(); ui.render()
  ui.formState.value = { hidden: ['relay/glm-5.3'] }; ui.formState.revision++
  ui.remoteEvents.get('settings/document-updated')(); await pause()
  ui.render(); const { props } = byRole(ui, 'SettingsConfirm'); assert.ok(props.changed)
  props.onConfirm(); await pause(); assert.deepEqual(ui.writes, [])
})

test('a new filter or a newer revision invalidates a bulk action even if it would still target the same routes', async () => {
  for (const reason of ['filter', 'revision']) {
    const ui = await loaded()
    search(ui, 'plain')
    globalBulk(ui, 'page.showAll').props.onClick(); ui.render()
    assert.equal(byRole(ui, 'SettingsConfirm').props.targets.length, 1)
    if (reason === 'filter') search(ui, 'plain-model')
    else {
      ui.formState.revision++
      ui.remoteEvents.get('settings/document-updated')(); await pause(); ui.render()
    }
    assert.deepEqual(titles(ui), ['plain-model'])
    const { props } = byRole(ui, 'SettingsConfirm')
    assert.equal(props.changed, 'page.confirmChanged')
    props.onConfirm(); await pause()
    assert.deepEqual(ui.writes, [])
  }
})

test('visibility, keyword and capability filters scope the toolbar action; read-only forms cannot write', async () => {
  const ui = await loaded()
  settingField(ui, 'page.visibility.label').props.onChange({ target: { value: 'disabled' } }); ui.render()
  assert.deepEqual(titles(ui), ['plain-model', 'gpt-image-2']); search(ui, 'grok'); assert.deepEqual(titles(ui), []); assert.ok(byText(ui, 'page.filterEmpty'))
  settingField(ui, 'page.visibility.label').props.onChange({ target: { value: 'enabled' } }); ui.render()
  assert.deepEqual(titles(ui), ['grok-4.7']); assert.equal(byText(ui, 'group.hideAll'), undefined)
  globalBulk(ui, 'page.hideAll').props.onClick(); ui.render(); byRole(ui, 'SettingsConfirm').props.onConfirm(); await pause()
  assert.deepEqual(plain(ui.writes[0].value).sort(), ['relay/grok-4.7', 'relay/plain-model'])
  const oldForm = await loaded({ revision: null }); const oldToggle = toggleFor(oldForm, 'grok-4.7'); assert.equal(oldToggle.props.disabled, true)
  oldToggle.props.onClick(); await pause(); assert.deepEqual(oldForm.writes, [])
})

test('family mode compares routes without conflating provider folds, actions or editor identities', async () => {
  const catalog = structuredClone(CATALOG)
  const common = { id: 'gpt-5', kind: 'chat', name: 'GPT 5', contextWindow: 128000, inputModalities: ['image'], reasoningSupported: true }
  catalog.value.groups = [
    { id: 'a', name: 'Relay', models: [common, { id: 'gpt-5-mini', kind: 'chat', contextWindow: 256000 }] },
    { id: 'b', name: 'Relay', models: [{ ...common, id: 'openai/gpt-5' }] },
    { id: 'claude', name: 'Claude', models: [{ id: 'other-id', name: 'Kimi K2', kind: 'chat' }] },
  ]
  const ui = await loaded({ catalog, formValue: { hidden: ['b/openai/gpt-5'] }, collapsed: ['b'] })
  assert.deepEqual(ui.elements.filter(node => node.props.className === 'mvp_groupName').map(node => node.props.children[0]), ['Relay (a)', 'Relay (b)', 'Claude'])
  globalBulk(ui, 'page.showAll').props.onClick(); ui.render()
  const confirmation = byRole(ui, 'SettingsConfirm')
  assert.deepEqual(plain(confirmation.props.targets).map(row => [row.provider, row.model]), [['b', 'openai/gpt-5']])
  confirmation.props.onCancel(); ui.render()
  const select = (label, value) => { settingField(ui, label).props.onChange({ target: { value } }); ui.render() }
  assert.equal(ui.elements.some(node => node.props.children.includes('page.filter.other 0')), false)
  assert.deepEqual(settingField(ui, 'directory.family').props.children.map(node => node.props.value), ['', 'GPT', 'Kimi'])
  select('directory.context', '128k'); assert.deepEqual(titles(ui), ['GPT 5'])
  byText(ui, 'page.capability.multimodal').props.onClick(); ui.render()
  byText(ui, 'page.capability.reasoning').props.onClick(); ui.render()
  assert.deepEqual(titles(ui), ['GPT 5'])
  select('directory.family', 'GPT')
  assert.deepEqual(titles(ui), ['Relay (a)'])
  assert.equal(byClass(ui, 'mvp_groupName').props.children[0], 'gpt-5')
  const providerFolds = () => ui.elements.filter(node => node.props.className === 'mvp_foldedRoute')
  assert.deepEqual(providerFolds().map(node => node.props['aria-expanded']), [true, false])
  assert.equal(globalBulk(ui, 'page.showAll').props.disabled, false)
  assert.equal(globalBulk(ui, 'page.hideAll').props.disabled, false)
  globalBulk(ui, 'page.hideAll').props.onClick(); ui.render()
  const hide = byRole(ui, 'SettingsConfirm')
  assert.deepEqual(plain(hide.props.targets).map(item => item.provider), ['a'])
  hide.props.onCancel(); ui.render()
  providerFolds()[1].props.onClick(); ui.render()
  assert.deepEqual(titles(ui), ['Relay (a)', 'Relay (b)'])
  const preciseEdit = () => settingField(ui, 'row.edit: Relay (b) / openai/gpt-5')
  preciseEdit().props.onClick(); ui.render()
  assert.deepEqual(plain(byRole(ui, 'ModelOverrideEditor').props.entry), { provider: 'b', model: 'openai/gpt-5' })
  globalBulk(ui, 'page.showAll').props.onClick(); ui.render()
  const dialog = byRole(ui, 'SettingsConfirm')
  assert.deepEqual(plain(dialog.props.targets), [{ provider: 'b', model: 'openai/gpt-5', kind: 'chat', name: 'GPT 5' }])
  dialog.props.onConfirm(); await pause(); ui.render()
  assert.equal(toggleFor(ui, 'openai/gpt-5').props['aria-checked'], true)
  toggleFor(ui, 'gpt-5').props.onClick(); await pause(); ui.render()
  assert.equal(toggleFor(ui, 'openai/gpt-5').props['aria-checked'], true)
  assert.equal(toggleFor(ui, 'gpt-5').props['aria-checked'], false)
  byText(ui, 'page.clearFilters').props.onClick(); ui.render()
  assert.equal(byRole(ui, 'ModelOverrideEditor').props.folded, true)
  assert.deepEqual(titles(ui), ['GPT 5', 'gpt-5-mini', 'Kimi K2'])
})

test('provider sync is scoped by the Host, not directory filters; one click starts one batch', async () => {
  const catalog = structuredClone(CATALOG)
  catalog.value.syncProviders = [{ id: 'relay', name: 'Relay' }, { id: 'empty-route', name: 'Empty' }]
  const pending = Promise.withResolvers()
  const calls = []
  const ui = await loaded({ catalog, providerSync: init => {
    assert.equal(init.method, 'POST')
    calls.push(JSON.parse(init.body))
    if (calls.length === 1) return pending.promise
    return calls.length === 2 ? new Response(null, { status: 503 })
      : Response.json({ ok: true, value: { added: 1, removed: 0, kept: 2 } })
  } })
  assert.ok(byClass(ui, 'mvp_directoryUpdates').props.children.includes(byRole(ui, 'ProviderToolbar')))
  assert.ok(!byClass(ui, 'mvp_filters').props.children.includes(byRole(ui, 'ProviderToolbar')))
  assert.ok(byClass(ui, 'mvp_headActions').props.children.includes(byRole(ui, 'ModelCsvExport')))
  assert.ok(byClass(ui, 'mvp_headActions').props.children.includes(byText(ui, 'page.refresh')))
  search(ui, 'does-not-match-anything')
  ui.renderProviders()
  const select = () => settingField(ui, 'sync.scope')
  assert.deepEqual(plain(select().props.children.filter(Boolean).map(node => node.props.value)), ['', 'relay', 'empty-route'])
  select().props.onChange({ target: { value: 'empty-route' } }); ui.renderProviders()
  const first = byText(ui, 'sync.one')
  assert.equal(first.props.disabled, false)
  const complete = first.props.onClick()
  await first.props.onClick(); await pause(); ui.renderProviders()
  assert.deepEqual(calls, [{ provider: 'empty-route' }])
  assert.equal(select().props.disabled, true)
  assert.equal(byText(ui, 'sync.busy').props.disabled, true)
  ui.render(); assert.equal(byText(ui, 'page.refresh').props.disabled, true)
  pending.resolve(Response.json({ ok: true, value: { added: 3, removed: 0, kept: 0 } }))
  await complete; ui.renderProviders()
  assert.match(byText(ui, 'sync.done').props.children[0], /"added":3,"removed":0/)
  select().props.onChange({ target: { value: '' } }); ui.renderProviders()
  byText(ui, 'sync.all').props.onClick(); ui.renderProviders()
  const confirmation = byRole(ui, 'SettingsConfirm')
  assert.deepEqual(plain(confirmation.props.children[0].props.children.map(node => node.props.children[0])), ['Relay', 'Empty'])
  assert.equal(calls.length, 1)
  confirmation.props.onCancel(); ui.renderProviders()
  assert.equal(byRole(ui, 'SettingsConfirm'), undefined)
  assert.equal(calls.length, 1)
  byText(ui, 'sync.all').props.onClick(); ui.renderProviders()
  await byRole(ui, 'SettingsConfirm').props.onConfirm(); ui.renderProviders()
  assert.deepEqual(calls, [{ provider: 'empty-route' }, { provider: 'relay' }, { provider: 'empty-route' }])
  const report = byClass(ui, 'mvp_syncFeedback')
  assert.equal(report.props.role, 'alert')
  assert.match(report.props.children[0], /"success":1,"total":2,"added":1/)
  assert.ok(report.props.children.some(text => typeof text === 'string' && text.includes('Relay')))
  ui.render(); assert.equal(settingField(ui, 'page.searchPlaceholder').props.value, 'does-not-match-anything')
  assert.deepEqual(ui.writes, [])
})

test('the batch confirmation cannot be applied to a replaced provider, even at the same count', async () => {
  const catalog = structuredClone(CATALOG)
  catalog.value.syncProviders = [{ id: 'a', name: 'One' }]
  const ui = await loaded({ catalog })
  ui.renderProviders()
  byText(ui, 'sync.all').props.onClick(); ui.renderProviders()
  assert.equal(byRole(ui, 'SettingsConfirm').props.changed, null)
  catalog.value.syncProviders = [{ id: 'b', name: 'One' }]
  ui.remoteEvents.get('llm/models-updated')(); await pause(); ui.renderProviders()
  const dialog = byRole(ui, 'SettingsConfirm')
  assert.equal(dialog.props.changed, 'sync.changed')
  await dialog.props.onConfirm()
  assert.ok(!ui.fetches.some(url => url.endsWith('/sync-provider')))
})

test('a pending local model draft explains why provider sync is disabled', async () => {
  const catalog = structuredClone(CATALOG)
  catalog.value.syncProviders = [{ id: 'relay', name: 'Relay' }]
  const ui = await loaded({ catalog })
  settingField(ui, 'row.edit: plain-model').props.onClick(); ui.renderEditor()
  settingField(ui, 'override.context').props.onInput({ target: { value: '54321' } })
  ui.renderProviders()
  assert.equal(byText(ui, 'sync.all').props.disabled, true)
  assert.ok(byText(ui, 'sync.draft'))
})

test('old Host or no eligible providers: sync is disabled, never inferred from directory rows', async () => {
  const ui = await loaded()
  ui.renderProviders()
  const button = byText(ui, 'sync.all')
  assert.equal(button.props.disabled, true)
  await button.props.onClick()
  assert.ok(!ui.fetches.some(url => url.endsWith('/sync-provider')))
})

test('the single refresh action pulls the latest visibility revision in both directions', async () => {
  const ui = await loaded()
  const reads = () => ui.fetches.filter(url => url.endsWith('/visibility')).length
  assert.equal(byText(ui, 'page.reload'), undefined)
  const help = byRole(ui, 'DirectoryHelp')
  assert.ok(byClass(ui, 'mvp_head').props.children.includes(help))
  const details = help.type(help.props)
  assert.equal(details.type, 'details')
  assert.equal(details.props.children[0].props.children[0], 'page.listHelp')
  for (const hint of ['directory.refreshHint', 'directory.syncHint', 'directory.exportHint', 'directory.visibilityHint']) {
    assert.equal(byText(ui, hint).type, 'dd')
  }
  for (const hidden of [true, false]) {
    const before = reads()
    ui.formState.value.hidden = hidden ? ['relay/grok-4.7'] : []; ui.formState.revision++
    byText(ui, 'page.refresh').props.onClick(); await pause(); ui.render()
    assert.equal(reads(), before + 1)
    assert.equal(toggleFor(ui, 'grok-4.7').props['aria-checked'], !hidden)
  }
  assert.deepEqual(ui.writes, [])
})

test('tools open before catalog details and preserve a notes draft during same-Host fallback', async () => {
  const catalog = structuredClone(CATALOG)
  const details = Promise.withResolvers()
  const ui = createHarness({ catalog, packs: ['command-mode', 'subagent-descriptions'], catalogRead: () => details.promise, subagentRequest: () => Response.json({ ok: true, value: {
    instance: 'notes', revision: 2, nativeRevision: 3, nativeEnabled: true, nativeAvailable: true, enabled: true, writable: true,
    routes: [{ provider: 'a', model: 'gpt-5', description: '' }],
  } }) })
  openPage(ui, 'page.tools'); await pause(); ui.render()
  assert.equal(byClass(ui, 'mvp_directory'), undefined)
  assert.ok(byRole(ui, 'CommandModeSettings')); assert.ok(byRole(ui, 'SubagentDescriptions'))
  assert.equal(byRole(ui, 'VerifyPanel').props.canUse, false)
  assert.equal(ui.fetches.some(url => url.endsWith('/overrides')), false)
  ui.renderNotes(); await pause(); ui.renderNotes()
  byClass(ui, 'mvp_sad_input').props.onChange({ currentTarget: { value: 'unsaved local draft' } })
  ui.render()
  openPage(ui, 'features.title')
  assert.equal(byClass(ui, 'mvp_modelTools').props.hidden, true)
  assert.ok(byRole(ui, 'SubagentDescriptions'))
  assert.ok(byRole(ui, 'CommandModeSettings'))
  openPage(ui, 'page.tools')
  details.resolve(new Response(null, { status: 503 })); await pause(); ui.render()
  assert.equal(byRole(ui, 'VerifyPanel').props.catalog.source, 'catalog')
  assert.ok(byRole(ui, 'SubagentDescriptions'))
  ui.renderNotes(); assert.equal(byClass(ui, 'mvp_sad_input').props.value, 'unsaved local draft')
})

test('the catalog retains model CSV in its header and ignores an older Host usage feature', async () => {
  const catalog = structuredClone(CATALOG)
  catalog.value.learned.features.push('usage')
  const ui = await loaded({ catalog })
  assert.ok(byClass(ui, 'mvp_headActions').props.children.includes(byRole(ui, 'ModelCsvExport')))
  assert.equal(byClass(ui, 'mvp_usageCard'), undefined)
  assert.equal(byRole(ui, 'UsageToolbar'), undefined)
  byClass(ui, 'mvp_modelNav').props.children.find(node => node.props.children.includes('page.tools')).props.onClick()
  ui.render(); await pause()
  assert.equal(byClass(ui, 'mvp_modelTools').props.hidden, false)
  assert.ok(ui.fetches.every(url => !url.includes('/usage')))
})

test('the catalog has no image-admission switch even when an older Host advertises one', async () => {
  const ui = await loaded()
  assert.equal(settingField(ui, 'page.applyInput'), undefined)
  assert.deepEqual(ui.writes, [])
})

test('a verified (snapshot) source renders a dashed tag, not a declaration', async () => {
  const harness = createHarness()
  openPage(harness, 'page.title')
  await settle(harness)
  harness.render()
  const tags = harness.elements.filter(
    (element) => typeof element.props.className === 'string' && element.props.className.startsWith('mvp_tag'),
  )
  // plain-model and glm-5.3 both carry snapshot-sourced facts.
  const inferred = tags.filter((element) => element.props.className.includes('mvp_tag--inferred'))
  assert.ok(
    inferred.length > 0,
    'a snapshot-sourced tag must carry mvp_tag--inferred (dashed), otherwise an LLM answer looks like a declaration',
  )
  // A config-sourced tag on grok-4.7 must stay solid.
  const solid = tags.filter(
    (element) => !element.props.className.includes('mvp_tag--inferred') && element.props.title === 'tag.contextTitle',
  )
  assert.ok(solid.length > 0, 'a config-sourced tag must stay solid')
})

test('every referenced mvp_ class has a CSS rule and every rule is used', async () => {
  const dir = path.join(root, 'client-src')
  const files = readdirSync(dir, { recursive: true }).filter(name => name.endsWith('.mjs'))
  const styleFiles = files.filter(name => name === 'css.mjs' || name.endsWith('-style.mjs') || name.endsWith('-styles.mjs') || name.endsWith('-css.mjs'))
  const moduleSources = files.filter(name => !styleFiles.includes(name)).map(name => readFileSync(path.join(dir, name), 'utf8'))
  const localStyles = moduleSources.flatMap(source => [...source.matchAll(/const (?:css|\w+Css|\w+_CSS|CSS)\s*=\s*`([^`]+)`/g)].map(match => match[1]))
  const CSS = [...styleFiles.map(name => readFileSync(path.join(dir, name), 'utf8')), ...localStyles].join('\n')
  const used = new Set()
  for (const source of moduleSources) {
    for (const match of source.matchAll(/mvp_[A-Za-z]+/g)) used.add(match[0])
  }
  const defined = new Set()
  for (const match of CSS.matchAll(/\.(mvp_[A-Za-z]+)/g)) defined.add(match[1])
  const missing = [...used].filter((name) => !defined.has(name))
  assert.deepEqual(missing, [], 'these classes are referenced but have no CSS rule')
})

/* ------------------------------------------------------- verify panel */

/**
 * Render the verify panel itself, including its nested components.
 *
 * The section-level harness above records `h(VerifyPanel, …)` without calling
 * it, so the whole panel was invisible to the tests. This helper renders
 * nested function components with a per-instance hook frame, which is enough
 * to assert on real markup.
 */
async function renderVerifyPanel(verifyValue, { pick, extraFeatures = [] } = {}) {
  const { readFileSync: read } = await import('node:fs')
  const code = read('client.js', 'utf8')
  const elements = []
  const effects = []
  const frames = new Map()
  let currentFrame

  const React = {
    Fragment: 'Fragment',
    useCallback: (fn) => fn,
    useMemo: (factory) => factory(),
    useId: () => `test-id-${currentFrame.cursor++}`,
    useRef: (value) => ({ current: value }),
    useEffect: (fn) => {
      effects.push(fn)
    },
    useLayoutEffect: (fn) => {
      effects.push(fn)
    },
    useSyncExternalStore: (subscribe, getSnapshot) => {
      const index = currentFrame.cursor++
      if (!(index in currentFrame.slots)) currentFrame.slots[index] = subscribe(() => {})
      return getSnapshot()
    },
    useState(initial) {
      const frame = currentFrame
      if (frame === undefined) throw new Error('useState outside a component')
      const slot = frame.cursor
      frame.cursor += 1
      if (frame.slots[slot] === undefined) {
        frame.slots[slot] = typeof initial === 'function' ? initial() : initial
      }
      return [
        frame.slots[slot],
        (next) => {
          frame.slots[slot] = typeof next === 'function' ? next(frame.slots[slot]) : next
        },
      ]
    },
    createElement(type, props, ...children) {
      const element = { type, props: { ...(props ?? {}), children: children.flat(Infinity) } }
      elements.push(element)
      if (typeof type === 'function') {
        let frame = frames.get(type)
        if (frame === undefined) {
          frame = { slots: [], cursor: 0 }
          frames.set(type, frame)
        }
        frame.cursor = 0
        const previous = currentFrame
        currentFrame = frame
        try {
          return type({ ...element.props })
        } finally {
          currentFrame = previous
        }
      }
      return element
    },
  }

  const catalog = {
    ok: true,
    value: {
      groups: [{ id: 'relay', name: 'Relay', models: [{ id: 'grok-4.7', name: 'grok-4.7', kind: 'chat', sources: {} }] }],
      failures: [],
      providers: [],
      learned: { models: 1, features: ['applyInput', 'reload', 'overrides', 'verify', 'checkerBudget', 'verifyWeb', ...extraFeatures] },
      generatedAt: 1,
    },
  }
  const formState = { value: { hidden: [], applyInput: true }, writable: true }
  const form = { getSnapshot: () => formState, subscribe: () => () => {}, set: () => Promise.resolve(true) }
  let Section
  const effect = (fn) => {
    const dispose = fn()
    return () => {
      if (typeof dispose === 'function') dispose()
    }
  }
  const ctx = {
    effect,
    on: () => () => {},
    inject: (_deps, callback) => callback({ modelDirectories: { directoryFor: (id) => id }, effect }),
    locale: { register: () => () => {}, bind: () => (key) => key },
    remote: { $on: () => () => {}, session: { modelCatalog: async () => ({ ok: true, value: { groups: [] } }) } },
    slots: { inject: (_n, cb) => cb(), register: (_o, component) => { Section = component; return () => {} } },
  }
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(definition) {
          sandbox.__exported = definition.factory((name) => {
            if (name === 'react') return React
            throw new Error('unexpected require: ' + name)
          })
        },
      },
      localStorage: {
        getItem: () => JSON.stringify({ provider: 'relay', model: 'grok-4.7', writeBack: true, concurrency: 4, ...(pick ?? {}) }),
        setItem: () => {},
      },
    },
    document: {
      baseURI: 'http://127.0.0.1:1/',
      createElement: () => ({ dataset: {}, remove() {}, click() {}, textContent: '' }),
      head: { appendChild() {} },
      body: { appendChild() {}, removeChild() {} },
      querySelector: () => null,
    },
    URL, AbortController, AbortSignal, DOMException, TextEncoder,
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => ({ unref() {} }),
    clearInterval: () => {},
    fetch: async (url) => ({
      ok: true,
      status: 200,
      json: async () =>
        String(url).includes('/verify') ? verifyValue
          : String(url).includes('/overrides') ? { ok: true, value: { overrides: [] } }
            : catalog,
    }),
  }
  vm.runInNewContext(code, sandbox, { filename: 'client.js' })
  sandbox.__exported.apply(ctx)
  const t = (key, params) => (params ? `${key}(${Object.values(params).join(',')})` : key)
  const render = () => React.createElement(Section, { t })

  let tree = render()
  elements.find(node => node.type === 'button' && node.props.children.includes('page.tools')).props.onClick()
  tree = render()
  await Promise.all(effects.splice(0).map((fn) => fn()))
  await new Promise((resolve) => setTimeout(resolve, 30))
  tree = render()

  const find = (node, needle, out = []) => {
    if (node === null || node === undefined || node === false) return out
    if (Array.isArray(node)) {
      for (const child of node) find(child, needle, out)
      return out
    }
    if (typeof node === 'object' && node.props !== undefined) {
      if (typeof node.props.className === 'string' && node.props.className.includes(needle)) out.push(node)
      find(node.props.children, needle, out)
    }
    return out
  }
  const open = () => {
    const head = find(tree, 'mvp_checkerHead')[0]
    if (head === undefined) throw new Error('the verify panel head did not render')
    head.props.onClick()
    tree = render()
  }
  const text = (needle) => {
    const out = []
    const visit = (node, depth) => {
      if (node === null || node === undefined || node === false) return
      if (Array.isArray(node)) {
        for (const child of node) visit(child, depth)
        return
      }
      if (typeof node === 'string') {
        if (node.trim() !== '') out.push(node)
        return
      }
      if (typeof node === 'object' && node.props !== undefined) visit(node.props.children, depth + 1)
    }
    visit(find(tree, needle)[0], 0)
    return out
  }
  return { find: (needle) => find(tree, needle), open, text }
}

const FINISHED_SWEEP = {
  ok: true,
  value: {
    state: {
      phase: 'done',
      running: false,
      total: 3,
      done: 2,
      concurrency: 4,
      tokenUsage: [1200, 300, 0, 0],
      batches: [{ ids: ['a', 'b'], status: 'ok' }],
      publicOnly: 2,
      sources: [
        { name: 'models.dev/models.json', status: 'ok', models: 1244 },
        { name: 'openrouter', status: 'ok', models: 767 },
        { name: 'huggingface huggingface.co', status: 'failed', models: 0, message: '连接超时' },
        { name: 'models.dev/api.json', status: 'ok', models: 4384 },
        { name: 'huggingface hf-mirror.com', status: 'ok', models: 1930, message: '已回退（huggingface.co 不可用）' },
      ],
      errors: ['batch 2: the checker reply contained no JSON'],
    },
    learned: { models: 12 },
  },
}

test('the verify panel reports every public catalog source', async () => {
  const panel = await renderVerifyPanel(FINISHED_SWEEP)
  panel.open()
  const lines = panel.text('mvp_sourceList')
  assert.ok(lines.some((line) => line.includes('models.dev/models.json')), 'a source name must render')
  assert.ok(lines.some((line) => line.includes('hf-mirror.com')), 'the fallback host must render')
  assert.ok(
    lines.some((line) => line.includes('连接超时')),
    'a failed source must show its reason, not just its name',
  )
  assert.ok(
    lines.some((line) => line.includes('已回退')),
    'the panel must explain why a mirror was used',
  )
})

test('the verify panel keeps the chosen thread count under advanced options', async () => {
  const panel = await renderVerifyPanel(FINISHED_SWEEP)
  panel.open()
  const concurrency = panel.find('mvp_select').find((element) => element.props['aria-label'] === 'checker.concurrency')
  assert.ok(concurrency, 'a concurrency control must exist')
  assert.equal(concurrency.props.value, '4')
  assert.ok(panel.text('mvp_checkerDetails').includes('checker.advanced'))
})

test('the verify panel lists failed batch reasons instead of a bare count', async () => {
  const panel = await renderVerifyPanel(FINISHED_SWEEP)
  panel.open()
  assert.ok(panel.find('mvp_errorList').length > 0)
  const reasons = panel.text('mvp_errorList')
  assert.ok(reasons.some((line) => line.includes('contained no JSON')))
})

test('a sweep resolved only from public catalogs is announced', async () => {
  const panel = await renderVerifyPanel(FINISHED_SWEEP)
  panel.open()
  assert.ok(panel.find('mvp_checkerProgressText').some((hint) => hint.props.children.includes('checker.catalogResults(2)')))
})

test('Settings exposes source modes only when the Host advertises verifySourceModes', async () => {
  const oldHost = await renderVerifyPanel(FINISHED_SWEEP, { extraFeatures: ['verifyModes'] })
  oldHost.open()
  assert.equal(oldHost.find('mvp_checkerModes').length, 0)
  const newHost = await renderVerifyPanel(FINISHED_SWEEP, { extraFeatures: ['verifyModes', 'verifySourceModes'] })
  newHost.open()
  assert.deepEqual(newHost.text('mvp_checkerModes'), ['checker.sourceMode', 'checker.mode.public', 'checker.mode.supplement', 'checker.mode.checker'])
})



test('only adapter levels are shown as selectable; unmatched evidence is reference-only', async () => {
  const catalog = structuredClone(CATALOG)
  const [active, estimated] = catalog.value.groups[0].models
  active.requestReasoning = active.reasoning
  active.reasoningWireDisabled = true
  active.reasoning = { efforts: [{ id: 'max', name: 'Max' }] }
  active.sources.reasoning = 'manual'
  estimated.reasoningSupported = true
  estimated.reasoning = { efforts: [{ id: 'medium', name: 'Medium' }] }
  estimated.requestReasoning = null
  estimated.sources.reasoning = 'snapshot'
  const harness = createHarness({ catalog })
  openPage(harness, 'page.title')
  await settle(harness)
  harness.render()
  const tags = harness.elements.filter(element => String(element.props.className).split(' ').includes('mvp_tag'))
    .map(element => ({ label: element.props.children.join(''), className: element.props.className }))
  assert.deepEqual(tags.filter(tag => tag.label.startsWith('tag.effort ')).map(tag => tag.label), ['tag.effort Low/High'])
  const references = tags.filter(tag => tag.label.startsWith('tag.effortReference '))
  assert.deepEqual(references.map(tag => tag.label), ['tag.effortReference Max', 'tag.effortReference Medium'])
  assert.ok(references.every(tag => tag.className.includes('mvp_tag--inferred')))
  assert.ok(tags.some(tag => tag.label === 'tag.effortWireOff'))
})


test('override editor stays closed until a revisioned list arrives', async () => {
  const initial = Promise.withResolvers()
  const row = { provider: 'relay', model: 'grok-4.7', contextWindow: 1234 }
  const harness = createHarness({ overrideRead: () => initial.promise })
  const edit = () => harness.elements.find((node) => node.props['aria-label'] === 'row.edit: grok-4.7')
  const editor = () => harness.elements.find((node) => node.type.name === 'ModelOverrideEditor')
  openPage(harness, 'page.title')
  await settle(harness)
  harness.render()
  assert.equal(edit().props.disabled, true)
  edit().props.onClick()
  harness.render()
  assert.equal(editor(), undefined)
  initial.resolve(Response.json({ ok: true, value: { overrides: [row], revisions: [{ provider: row.provider, model: row.model, revision: 'r1' }] } }))
  await new Promise(setImmediate)
  harness.render()
  assert.equal(edit().props.disabled, false)
  edit().props.onClick()
  harness.render()
  assert.equal(editor().props.entry.contextWindow, 1234)
  assert.equal(editor().props.revision, 'r1')
})

async function referenceEditor({ eligible = true, currentHost = true, nonChat = false, allSelected = false, blank = false, provenance = false, overrideWrite } = {}) {
  const catalog = structuredClone(CATALOG)
  const [model] = catalog.value.groups[0].models
  if (nonChat) model.kind = 'embedding'
  model.standardEffort = eligible
  model.referenceReasoningSource = 'OpenRouter'
  model.referenceReasoning = { efforts: ['high', 'medium', 'off', 'none', 'opaque'].map((id) => ({ id, name: id })) }
  catalog.value.learned.features.push('standardEffort', 'reasoningMappings')
  if (currentHost) catalog.value.learned.features.push('referencePrefill', 'effortDirect')
  const override = { provider: 'relay', model: model.id, contextWindow: 2048, input: ['text'], defaultEffort: 'high',
    ...(provenance ? { referencePrefill: true } : {}), efforts: (allSelected ? ['high', 'medium', 'off', 'none', 'opaque'] : ['high']).map((id) => ({ id })) }
  const harness = await loaded({ catalog, overrideWrite, overrideRead: () => Response.json({ ok: true, value: {
    overrides: blank ? [] : [override], revisions: blank ? [] : [{ provider: override.provider, model: override.model, revision: 'r1' }],
  } }) })
  const focused = []
  settingField(harness, 'row.edit: grok-4.7').props.onClick({ currentTarget: { focus: () => focused.push('edit') } })
  const element = (match) => harness.elements.find(match)
  const text = (key) => element((node) => node.props.children.some((child) => typeof child === 'string' && (child === key || child.startsWith(key + ': '))))
  const button = (key) => element((node) => node.type === 'button' && node.props.children.some((child) => typeof child === 'string' && (child === key || child.startsWith(key + ' · '))))
  const field = (key) => element((node) => node.props['aria-label'] === key || node.props['aria-label']?.startsWith(key + ': '))
  const wire = (level) => field(`override.wireValue: {"level":"${level}"}`)
  const render = () => harness.renderEditor()
  const click = (key) => { const node = button(key); assert.ok(node && node.props.disabled !== true, key); node.props.onClick(); render() }
  render()
  return { harness, render, element, text, field, wire, button, click, focused }
}

test('reference preview is reversible; only confirmed levels enter a local draft with preserved provenance and revision', async () => {
  const ui = await referenceEditor()
  assert.equal(ui.wire('high'), undefined); assert.equal(ui.element(n => n.type === 'input' && n.props.type === 'checkbox'), undefined)
  ui.click('override.useReference'); assert.equal(ui.button('override.useReference').props['aria-expanded'], true)
  assert.match(ui.text('override.referenceSource').props.children[0], /OpenRouter/); assert.match(ui.text('override.referenceDraft').props.children[0], /opaque/)
  assert.equal(ui.button('medium').props['aria-pressed'], false); assert.equal(ui.button('override.saveLocal').props.disabled, true)
  ui.element((node) => node.props.className === 'mvp_editor').props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} }); ui.render()
  assert.equal(ui.button('override.useReference').props['aria-expanded'], false); assert.equal(ui.button('medium').props['aria-pressed'], false)
  assert.deepEqual(ui.harness.postedOverrides, []); ui.click('override.useReference'); ui.click('override.confirmReference')
  assert.equal(ui.button('medium').props['aria-pressed'], true); assert.equal(ui.field('override.defaultEffort').props.value, 'high')
  ui.button('override.saveLocal').props.onClick(); await pause()
  assert.deepEqual(ui.harness.postedOverrides, [{ provider: 'relay', model: 'grok-4.7', contextWindow: 2048, input: ['text'],
    efforts: ['high', 'medium', 'off', 'none', 'opaque'].map((id) => ({ id })), defaultEffort: 'high', applyToProvider: false, referencePrefill: true, expectedRevision: 'r1' }])
})

test('one direct click uses Host intent and optional explicit mapping; prefill does not replace a custom value', async () => {
  const ui = await referenceEditor({ allSelected: true })
  assert.equal(ui.button('override.saveProvider').props.disabled, false)
  assert.equal(ui.element(n => n.props.children.includes('override.standardWire') || n.props.children.includes('override.provider')), undefined)
  ui.click('override.writeDetails'); ui.wire('high').props.onChange({ target: { value: 'typed-value' } }); ui.render()
  ui.click('override.useReference'); ui.click('override.confirmReference'); assert.equal(ui.wire('high').props.value, 'typed-value')
  assert.equal(ui.wire('off').props.value, ''); assert.equal(ui.wire('opaque'), undefined)
  const write = ui.button('override.saveProvider'); write.props.onClick(); write.props.onClick(); await pause()
  assert.equal(ui.harness.postedOverrides.length, 1); const [payload] = ui.harness.postedOverrides
  assert.deepEqual(payload.reasoningEffortMappings, { high: 'typed-value' }); assert.equal(payload.applyToProvider, true); assert.equal(payload.directEffort, true)
  assert.equal(payload.referencePrefill, true); assert.equal(payload.standardEffort, undefined); assert.equal(payload.expectedRevision, 'r1')
})

test('model kind can be chosen independently and saved without a provider write', async () => {
  const ui = await referenceEditor({ blank: true })
  const kind = ui.field('override.kind')
  const options = kind.props.children.filter(node => node?.type === 'option')
  assert.deepEqual(options.map(node => node.props.value), ['', 'chat', 'image', 'video', 'embedding', 'rerank', 'audio', 'classifier', 'translation', 'decision'])
  assert.match(options[0].props.children[0], /override\.kindAutoCurrent.*page\.filter\.chat/)
  assert.equal(ui.text('override.kindScope').props.id, kind.props['aria-describedby'])
  kind.props.onChange({ target: { value: 'embedding' } }); ui.render()
  assert.equal(ui.field('override.kind').props.value, 'embedding')
  assert.equal(ui.button('override.saveProvider').props.disabled, true)
  ui.button('override.saveProvider').props.onClick()
  ui.click('override.saveLocal'); await pause()
  assert.deepEqual(ui.harness.postedOverrides, [{ provider: 'relay', model: 'grok-4.7', kind: 'embedding', applyToProvider: false, expectedRevision: null }])
})

test('changing only the kind keeps previously saved fields local', async () => {
  const ui = await referenceEditor()
  ui.field('override.kind').props.onChange({ target: { value: 'image' } }); ui.render()
  assert.ok(ui.button('override.saveLocal').props.className.includes('mvp_button--accent'))
  assert.equal(ui.button('override.saveProvider').props.disabled, true)
  ui.button('override.saveProvider').props.onClick()
  ui.click('override.saveLocal'); await pause()
  assert.deepEqual(ui.harness.postedOverrides, [{ provider: 'relay', model: 'grok-4.7', kind: 'image', contextWindow: 2048,
    input: ['text'], efforts: [{ id: 'high' }], defaultEffort: 'high', applyToProvider: false, expectedRevision: 'r1' }])

  const combined = await referenceEditor()
  combined.field('override.kind').props.onChange({ target: { value: 'image' } }); combined.render()
  combined.field('override.context').props.onInput({ target: { value: '4096' } }); combined.render()
  assert.equal(combined.button('override.saveProvider').props.disabled, false)
  combined.click('override.saveProvider'); await pause()
  assert.equal(combined.harness.postedOverrides[0].applyToProvider, true)
  assert.equal(combined.harness.postedOverrides[0].contextWindow, 4096)
})

test('vector, audio and decision filters each display their own labeled models', async () => {
  for (const kind of ['embedding', 'audio', 'decision']) {
    const catalog = structuredClone(CATALOG)
    const row = catalog.value.groups[0].models[1]
    row.kind = kind
    row.sources = { ...row.sources, kind: 'inferred' }
    const ui = await loaded({ catalog })
    const filter = ui.elements.find(node => node.type === 'button' && node.props.children.includes(`page.filter.${kind} 1`))
    assert.ok(filter); filter.props.onClick(); ui.render()
    assert.deepEqual(titles(ui), ['plain-model'])
    const tag = ui.elements.find(node => node.props.className?.includes(`mvp_tag--kind-${kind}`))
    assert.ok(tag?.props.className.includes('mvp_tag--inferred'))
    assert.ok(ui.elements.some(node => node.props.className?.includes(`mvp_row--kind-${kind}`)))
  }
})

test('an untouched model with advisory levels can write them with a single explicit click; editing context never auto-adds levels', async () => {
  const ui = await referenceEditor({ blank: true })
  assert.match(ui.text('override.directReference').props.children[0], /medium/); assert.equal(ui.button('override.saveLocal').props.disabled, true)
  ui.button('override.saveProvider').props.onClick(); await pause(); const [p] = ui.harness.postedOverrides
  assert.equal(p.expectedRevision, null); assert.equal(p.referencePrefill, true); assert.equal(p.directEffort, true)
  assert.deepEqual(p.efforts.map(e => e.id), ['high', 'medium', 'off', 'none', 'opaque']); assert.equal(p.reasoningEffortMappings, undefined)
  const edited = await referenceEditor({ blank: true }); edited.field('override.context').props.onInput({ target: { value: '12345' } }); edited.render()
  assert.equal(edited.text('override.directReference'), undefined); edited.button('override.saveProvider').props.onClick(); await pause()
  assert.deepEqual(edited.harness.postedOverrides[0], { provider: 'relay', model: 'grok-4.7', contextWindow: 12345, applyToProvider: true, directEffort: true, expectedRevision: null })
})

test('opaque, old and non-chat routes retain conservative behavior, and reopening retains protected reference provenance', async () => {
  const opaque = await referenceEditor({ eligible: false, provenance: true })
  assert.ok(opaque.text('override.referenceApplied')); assert.equal(opaque.wire('opaque'), undefined)
  opaque.button('override.saveProvider').props.onClick(); await pause(); const [p] = opaque.harness.postedOverrides
  assert.equal(p.directEffort, true); assert.equal(p.referencePrefill, true); assert.equal(p.standardEffort, undefined); assert.equal(p.reasoningEffortMappings, undefined)
  const old = await referenceEditor({ currentHost: false }); assert.equal(old.button('override.saveProvider').props.disabled, true)
  old.button('override.saveProvider').props.onClick(); old.click('override.useReference'); old.click('override.confirmReference')
  assert.equal(old.button('override.saveProvider').props.disabled, true); assert.ok(old.text('override.directOldHost')); assert.deepEqual(old.harness.postedOverrides, [])
  old.button('override.saveLocal').props.onClick(); await pause(); assert.equal(old.harness.postedOverrides[0].applyToProvider, false); assert.equal(old.harness.postedOverrides[0].referencePrefill, true)
  const nonChat = await referenceEditor({ nonChat: true }); assert.equal(nonChat.button('override.useReference'), undefined); assert.ok(nonChat.field('override.kind'))
})

test('a partial provider receipt names confirmed fields, local fields and unresolved/protected levels, not full success', async () => {
  const provider = { written: true, fields: ['contextWindow'], localOnly: ['reasoningEfforts'], unresolvedEfforts: ['opaque'], protectedEfforts: ['high'] }
  const ui = await referenceEditor({ overrideWrite: () => Response.json({ ok: true, value: { overrides: [], revisions: [], provider } }) })
  ui.button('override.saveProvider').props.onClick(); await pause(); ui.harness.render(); search(ui.harness, 'no-such-model')
  const note = byClass(ui.harness, 'mvp_receipt'); assert.equal(note.props.role, 'status'); const message = note.props.children.filter(x => typeof x === 'string').join(' ')
  assert.match(message, /providerWritten.*contextWindow/); assert.match(message, /localOnly.*reasoningEfforts/); assert.match(message, /unresolvedEfforts.*opaque/); assert.match(message, /referencePreservedEfforts.*high/)
  const missing = await referenceEditor(); missing.button('override.saveProvider').props.onClick(); await pause(); missing.harness.render()
  assert.match(byClass(missing.harness, 'mvp_receipt').props.children.join(' '), /providerUnconfirmed/)
})

test('the editor preserves the provider receipt when the local list cannot be read', async () => {
  const provider = { written: true, fields: ['contextWindow'] }
  const ui = await referenceEditor({ overrideWrite: () => Response.json({ ok: true, value: { localReadUnavailable: true, provider } }) })
  ui.button('override.saveProvider').props.onClick(); await pause(); ui.harness.render()
  const note = byClass(ui.harness, 'mvp_receipt')
  assert.ok(note)
  const message = note.props.children.filter(x => typeof x === 'string').join(' ')
  assert.match(message, /providerWritten.*contextWindow/)
  assert.match(message, /override\.localReadUnavailable/)
  assert.doesNotMatch(message, /providerUnconfirmed|localOnly/)
  assert.ok(byText(ui.harness, 'override.retryList'))
})

test('confirmed reuse is not called a new write, a skip or an entirely local ladder', async () => {
  const receipt = async (provider) => {
    const ui = await referenceEditor({ overrideWrite: () => Response.json({ ok: true, value: { overrides: [], revisions: [], provider } }) })
    ui.button('override.saveProvider').props.onClick(); await pause(); ui.harness.render()
    return byClass(ui.harness, 'mvp_receipt').props.children.filter(x => typeof x === 'string').join(' ')
  }
  const same = await receipt({ written: false, fields: [], reason: 'already-mapped', reusedEfforts: ['high'] })
  assert.match(same, /reason\.already-mapped/); assert.match(same, /reusedEfforts.*high/)
  assert.doesNotMatch(same, /providerSkipped|providerWritten|"fields":"[^"]*reasoningEfforts/)
  const mixed = await receipt({ written: true, fields: ['contextWindow'], localOnly: ['reasoningEfforts'], unresolvedEfforts: ['opaque'], reusedEfforts: ['high'] })
  assert.match(mixed, /providerWritten:.*contextWindow/); assert.match(mixed, /reusedEfforts.*high/); assert.match(mixed, /unresolvedEfforts.*opaque/)
  assert.match(mixed, /ladderRetained/); assert.doesNotMatch(mixed, /partialEfforts|"fields":"[^"]*reasoningEfforts/)
})

test('an overlapping written/local reasoning map reports partial coverage only, with exact omitted and protected levels', async () => {
  const provider = { written: true, fields: ['contextWindow', 'reasoningEfforts'], localOnly: ['reasoningEfforts'], unresolvedEfforts: ['opaque'], protectedEfforts: ['high'] }
  const ui = await referenceEditor({ overrideWrite: () => Response.json({ ok: true, value: { overrides: [], revisions: [], provider } }) })
  ui.button('override.saveProvider').props.onClick(); await pause(); ui.harness.render()
  const msg = byClass(ui.harness, 'mvp_receipt').props.children.filter(x => typeof x === 'string').join(' ')
  assert.match(msg, /override\.partialEfforts/); assert.match(msg, /providerWritten:\{"fields":"contextWindow"\}/)
  assert.doesNotMatch(msg, /"fields":"[^"]*reasoningEfforts/); assert.match(msg, /unresolvedEfforts.*opaque/); assert.match(msg, /referencePreservedEfforts.*high/)
})

test('group and page folds hide just the owning editor and preserve the keyed draft', async () => {
  const catalog = structuredClone(CATALOG)
  catalog.value.groups.unshift({ id: 'first', name: 'First', models: [{ id: 'first-chat', kind: 'chat' }] })
  const ui = await loaded({ catalog })
  const edit = () => settingField(ui, 'row.edit: plain-model')
  const relayTitle = () => ui.elements.find(node => node.props.key === 'head:relay').props.children[0]
  assert.equal(edit().props.disabled, false)
  assert.equal(toggleFor(ui, 'plain-model').props['aria-checked'], false)
  edit().props.onClick(); ui.renderEditor()
  settingField(ui, 'override.context').props.onInput({ target: { value: '54321' } })
  ui.render()
  const key = byRole(ui, 'ModelOverrideEditor').props.key
  const check = ({ folded = false, detached = false, after = 'row:["relay","plain-model"]' } = {}) => {
    ui.render()
    const rows = byClass(ui, 'mvp_groups').props.children
    const drafts = rows.filter(node => node?.type?.name === 'ModelOverrideEditor')
    assert.equal(drafts.length, 1, 'draft remains under the same keyed list parent')
    assert.equal(drafts[0].props.key, key)
    assert.equal(drafts[0].props.folded, folded)
    assert.equal(drafts[0].props.detached, detached)
    assert.equal(rows[rows.indexOf(drafts[0]) - 1]?.props.key, after ?? undefined)
    if (folded) {
      assert.equal(relayTitle().props['aria-expanded'], false)
      assert.ok(relayTitle().props.children.find(node => node?.props.children.includes('group.draftPending')))
    }
    assert.equal(ui.renderEditor().props.hidden, folded)
    assert.equal(settingField(ui, 'override.context').props.value, '54321')
  }
  const fold = label => { ui.render(); byText(ui, label).props.onClick() }
  check()
  ui.render(); relayTitle().props.onClick()
  check({ folded: true, after: 'head:relay' })
  assert.equal(byText(ui, 'override.detached'), undefined)
  ui.render(); relayTitle().props.onClick(); check()
  fold('page.collapseGroups'); check({ folded: true, after: 'head:relay' })
  search(ui, 'grok'); check({ folded: true, after: 'head:relay' })
  fold('page.expandMatches'); check({ detached: true, after: 'head:relay' })
  fold('page.collapseMatches'); check({ folded: true, after: 'head:relay' })
  search(ui, 'plain'); check({ folded: true, after: 'head:relay' })
  fold('page.expandMatches'); check()
  search(ui, 'first'); check({ detached: true, after: null })
  ui.render(); byText(ui, 'page.clearFilters').props.onClick(); check({ folded: true, after: 'head:relay' })
  fold('page.expandGroups'); check()
  ui.render(); settingField(ui, 'page.visibility.label').props.onChange({ target: { value: 'enabled' } })
  check({ detached: true, after: 'head:relay' })
  ui.render(); byText(ui, 'page.clearFilters').props.onClick(); check()
  ui.render(); settingField(ui, 'row.edit: grok-4.7').props.onClick(); ui.render()
  assert.ok(byRole(ui, 'SettingsConfirm'), 'switching away from a dirty draft requires consent')
  byRole(ui, 'SettingsConfirm').props.onCancel(); check()
  assert.deepEqual(ui.writes, []); assert.deepEqual(ui.postedOverrides, [])
})

test('a reconnect discards the draft and fences its old handler even when model and revision match', async () => {
  const ui = await referenceEditor({ blank: true }); ui.field('override.context').props.onInput({ target: { value: '54321' } })
  const oldSave = ui.button('override.saveProvider').props.onClick
  ui.harness.lifecycleEvents.get('connection/reset')(); oldSave(); await pause(); ui.harness.render()
  assert.equal(byRole(ui.harness, 'ModelOverrideEditor'), undefined)
  assert.deepEqual(ui.harness.postedOverrides, [])
})

test('field-level aliases remain advisory and do not contaminate an adapter ladder', async () => {
  const catalog = structuredClone(CATALOG); const row = catalog.value.groups[0].models[0]
  row.requestReasoning = row.reasoning; row.learned = { publicAlias: true }; row.fieldEvidence = { context: { source: 'public', alias: true, lookupId: 'vendor/candidate' } }; row.sources.context = 'public'
  const ui = await loaded({ catalog }); const tagged = ui.elements.filter(x => x.props.className?.split(' ').includes('mvp_tag'))
  const alias = tagged.filter(x => String(x.props.children[0]).includes('tag.aliasReference'))
  assert.equal(alias.length, 1); assert.ok(alias[0].props.children[0].startsWith('tag.context')); assert.ok(alias[0].props.className.includes('mvp_tag--inferred'))
  assert.ok(tagged.some(x => String(x.props.children[0]).startsWith('tag.effort Low/High') && !x.props.className.includes('mvp_tag--inferred')))
})

test('the published ladder and the reasoning support flag cite their own fields', async () => {
  const catalog = structuredClone(CATALOG); const row = catalog.value.groups[0].models[1]
  row.requestReasoning = null; row.reasoningSupported = true; row.reasoning = { efforts: [{ id: 'high', name: 'HIGH' }] }
  row.fieldEvidence = { reasoning: { source: 'config' }, reasoningEfforts: { source: 'public', alias: true, catalog: 'Example catalog' } }
  const ui = await loaded({ catalog }); const tags = ui.elements.filter(n => n.props.className?.split(' ').includes('mvp_tag'))
  const ladder = tags.find(n => n.props.children[0].startsWith('tag.effortPublicReference HIGH'))
  assert.ok(ladder); assert.match(ladder.props.children[0], /tag.aliasReference/); assert.match(ladder.props.title, /Example catalog/)
  assert.ok(!tags.find(n => n.props.children[0] === 'tag.reasoningReference')?.props.title.includes('tag.aliasReferenceTitle'))
  settingField(ui, 'row.edit: plain-model').props.onClick(); ui.render(); assert.equal(byRole(ui, 'ModelOverrideEditor').props.referenceAlias, true)
  assert.equal(byRole(ui, 'ModelOverrideEditor').props.referenceSource, 'Example catalog')
})

test('shipped module controls cancel, uninstall and reinstall while relay detection is advisory', async () => {
  const requests = []
  const removed = new Set()
  const ui = await loaded({ featureRequest(action, init) {
    const body = init.body && JSON.parse(init.body)
    requests.push([action, body?.id])
    if (action === 'uninstall') removed.add(body.id)
    if (action === 'install') removed.delete(body.id)
    return Response.json({ ok: true, value: { writable: true,
      ...createFeatureManifest(undefined, { removed, responseWarning: 'dsh-cc-relay', responseEnabled: false }) } })
  } }, 'features.title')
  ui.renderFeatures(); await settle(ui); ui.renderFeatures()
  const find = name => ui.elements.find(el => el.type === 'button' && el.props['aria-label'] === name)
  const click = async name => {
    const control = find(name)
    assert.ok(control && !control.props.disabled, name)
    await control.props.onClick()
    // Install/uninstall run asynchronously after the focus-restoration request.
    await pause(); ui.renderFeatures()
  }
  const auxiliary = 'features.name.official-auxiliary-model'
  const response = 'features.name.response-compat'
  assert.equal(find(response).props.disabled, false)
  assert.equal(find(response).props['aria-checked'], false)
  assert.ok(byText(ui, 'features.relayConflict'))
  assert.equal(find('features.uninstall · ' + response), undefined)
  assert.equal(find('features.name.model-catalog'), undefined)
  assert.equal(find('features.uninstall · features.name.model-catalog'), undefined)
  await click('features.uninstall · ' + auxiliary)
  assert.equal(find(auxiliary).props.disabled, true)
  await click('features.cancel · ' + auxiliary)
  assert.deepEqual(requests, [['manage', undefined]])
  await click('features.uninstall · ' + auxiliary)
  await click('features.confirmRemove · ' + auxiliary)
  assert.equal(find(auxiliary), undefined)
  await click('features.reinstall · ' + auxiliary)
  assert.equal(find(auxiliary).props['aria-checked'], true)
  assert.equal(find(response).props.disabled, false)
  assert.deepEqual(requests, [['manage', undefined], ['uninstall', 'official-auxiliary-model'], ['install', 'official-auxiliary-model']])
})

test('one navigation row opens modules directly and retains visited tools without running hidden panels', async () => {
  const ui = await loaded({}, 'page.providers')
  const nav = () => byClass(ui, 'mvp_modelNav')
  const tools = () => byClass(ui, 'mvp_modelTools')
  const modules = () => byClass(ui, 'mvp_modules')
  assert.equal(byClass(ui, 'mvp_toolsNav'), undefined)
  assert.deepEqual(Array.from(nav().props.children, item => item.props.children[0]), ['page.providers', 'page.title', 'page.tools', 'features.title'])
  assert.deepEqual(Array.from(nav().props.children.slice(2), item => item.props['aria-controls']), [tools().props.id, modules().props.id])
  assert.equal(byRole(ui, 'FeatureOverview'), undefined)
  openPage(ui, 'features.title')
  assert.equal(nav().props['data-mvp-model-view'], 'modules')
  assert.deepEqual(Array.from(nav().props.children, item => item.props['aria-pressed']), [false, false, false, true])
  assert.equal(tools().props.hidden, true)
  assert.equal(modules().props.hidden, false)
  assert.ok(modules().props.children.includes(byRole(ui, 'FeatureOverview')))
  assert.equal(byRole(ui, 'VerifyPanel'), undefined)
  openPage(ui, 'page.tools')
  assert.equal(tools().props.hidden, false)
  assert.equal(modules().props.hidden, true)
  assert.ok(byRole(ui, 'FeatureOverview'))
  assert.equal(byRole(ui, 'VerifyPanel').props.active, true)
  openPage(ui, 'features.title')
  assert.equal(byRole(ui, 'VerifyPanel').props.active, false)
  assert.equal(byRole(ui, 'ProviderFooter'), undefined)
  openPage(ui, 'page.title')
  assert.equal(modules().props.hidden, true)
  assert.equal(tools().props.hidden, true)
})

test('Models switches among providers, directory and tools while keeping a draft mounted', async () => {
  const catalog = structuredClone(CATALOG)
  catalog.value.learned.features.push('diagnostics', 'commandMode')
  const ui = await loaded({ catalog, packs: ['command-mode'] }, 'page.providers')
  const nav = () => byClass(ui, 'mvp_modelNav')
  const button = label => nav().props.children.find(node => node.props.children.includes(label))
  const page = () => byClass(ui, 'mvp_page')
  const directory = () => byClass(ui, 'mvp_directory')
  const tools = () => byClass(ui, 'mvp_modelTools')
  const choose = label => { button(label).props.onClick(); ui.render() }

  assert.equal(nav().props['data-mvp-model-view'], 'providers')
  assert.equal(button('page.providers').props['aria-pressed'], true)
  assert.equal(page().props.hidden, true)
  assert.equal(directory(), undefined)
  assert.equal(byRole(ui, 'VerifyPanel'), undefined)
  assert.equal(byRole(ui, 'AboutPanel'), undefined)
  assert.equal(ui.fetches.some(url => url.endsWith('/overrides')), false)
  choose('page.title'); await settle(ui); ui.render()
  assert.equal(page().props.hidden, false)
  assert.equal(directory().props.hidden, false)
  assert.equal(tools().props.hidden, true)
  assert.equal(button('page.title').props['aria-controls'], directory().props.id)
  assert.ok(directory().props.children.includes(byClass(ui, 'mvp_groups')))
  assert.equal(byRole(ui, 'VerifyPanel'), undefined)
  assert.equal(byRole(ui, 'AboutPanel'), undefined)

  settingField(ui, 'row.edit: plain-model').props.onClick()
  ui.renderEditor()
  settingField(ui, 'override.context').props.onInput({ target: { value: '54321' } })
  ui.render()
  const kind = byRole(ui, 'ModelOverrideEditor').props.key
  choose('page.tools')
  assert.equal(directory().props.hidden, true)
  assert.deepEqual(titles(ui), [], 'a hidden catalog does not render model rows')
  assert.equal(tools().props.hidden, false)
  assert.equal(button('page.tools').props['aria-pressed'], true)
  assert.equal(byRole(ui, 'ModelOverrideEditor').props.key, kind)
  const toolGroups = tools().props.children.filter(node => node?.props?.className === 'mvp_toolGroup')
  assert.deepEqual(plain(toolGroups.map(group => group.props.children[0].props.children[0])), ['features.group.models', 'features.group.agent-tools'])
  assert.ok(toolGroups[0].props.children.includes(byRole(ui, 'SelectionOptions')))
  assert.ok(toolGroups[0].props.children.includes(byRole(ui, 'VerifyPanel')))
  assert.ok(toolGroups[1].props.children.includes(byRole(ui, 'CommandModeSettings')))
  assert.equal(byRole(ui, 'VerifyPanel').props.active, true)
  assert.equal(byRole(ui, 'ProviderFooter'), undefined)
  assert.equal(byClass(ui, 'mvp_diagnosticsCard'), undefined)
  assert.equal(byRole(ui, 'AboutPanel'), undefined)
  assert.equal(byRole(ui, 'DebugPanel'), undefined)
  choose('page.providers')
  assert.ok(byRole(ui, 'ProviderFooter'))
  assert.equal(page().props.hidden, true)
  assert.equal(byRole(ui, 'VerifyPanel').props.active, false)
  choose('page.title')
  ui.renderEditor()
  assert.equal(settingField(ui, 'override.context').props.value, '54321')
})

test('the command instructions switch loads on Model tools, waits for confirmation, and retains the last confirmed state on error', async () => {
  const catalog = structuredClone(CATALOG)
  catalog.value.learned.features.push('commandMode')
  let saved = { instance: 'command-host', revision: 1, writable: true, enabled: false }
  const writes = []
  let receipt = Promise.withResolvers()
  const ui = await loaded({ catalog, packs: ['command-mode'], commandModeRequest: init => {
    if (init.method === 'POST') {
      writes.push(JSON.parse(init.body))
      return receipt.promise
    }
    return Response.json({ ok: true, value: saved })
  } })
  assert.equal(byRole(ui, 'CommandModeSettings'), undefined)
  assert.equal(ui.fetches.some(url => url.endsWith('/command-mode')), false)
  byText(ui, 'page.tools').props.onClick()
  ui.renderCommandMode(); await pause(); ui.renderCommandMode()
  const toggle = () => ui.elements.find(node => node.props.role === 'switch')
  assert.equal(toggle().props['aria-checked'], false)
  assert.equal(toggle().props.disabled, false)
  assert.ok(byText(ui, 'commandMode.disabled'))
  assert.equal(byText(ui, 'commandMode.description').props.id, toggle().props['aria-describedby'])
  const click = toggle().props.onClick
  const saving = click()
  void click()
  ui.renderCommandMode()
  assert.equal(toggle().props.disabled, true)
  assert.equal(toggle().props['aria-checked'], false)
  assert.ok(byText(ui, 'commandMode.saving'))
  assert.deepEqual(writes, [{ instance: 'command-host', expectedRevision: 1, enabled: true }])
  saved = { ...saved, revision: 2, enabled: true }
  receipt.resolve(Response.json({ ok: true, value: saved }))
  await saving; ui.renderCommandMode()
  assert.equal(toggle().props['aria-checked'], true)
  assert.ok(byText(ui, 'commandMode.enabled'))

  receipt = Promise.withResolvers()
  const failed = toggle().props.onClick()
  receipt.resolve(Response.json({ ok: false, error: { code: 'command-mode/unconfirmed' } }, { status: 503 }))
  await failed; ui.renderCommandMode()
  assert.equal(toggle().props['aria-checked'], true)
  assert.ok(byText(ui, 'commandMode.saveFailed'))
  assert.equal(writes.length, 2)
  assert.ok(ui.fetches.every(url => !url.endsWith('/subagent-descriptions')))
})

test('the subagent picker filters only new choices and preserves existing notes when projection is disabled or enabled', async () => {
  const catalog = structuredClone(CATALOG)
  catalog.value.learned.features.push('subagentDescriptions')
  for (const takeover of [true, false]) {
    const formValue = { hidden: ['relay/plain-model', 'relay/glm-5.3'], preferences: { takeover } }
    const ui = await loaded({ catalog, packs: ['subagent-descriptions'], formValue, subagentRequest: () => Response.json({ ok: true, value: {
      instance: 'notes', revision: 2, nativeRevision: 3, nativeEnabled: true, nativeAvailable: true, enabled: true,
      writable: true, nativeWritable: true, routes: [{ provider: 'relay', model: 'plain-model', description: 'existing note' }], retained: [],
    } }) }, 'page.tools')
    ui.renderNotes(); await pause(); ui.renderNotes()
    assert.equal(byClass(ui, 'mvp_sad_input').props.value, 'existing note')
    assert.equal(byText(ui, 'subagent.models').type, 'span')
    byClass(ui, 'mvp_sad_select').props.children[0].props.onClick(); ui.renderNotes()
    assert.equal(byClass(ui, 'mvp_sad_list').props.hidden, true)
    const add = settingField(ui, 'subagent.add')
    assert.equal(add.props.disabled, false)
    add.props.onClick(); ui.renderNotes()
    assert.equal(byClass(ui, 'mvp_sad_list').props.hidden, true)
    const choices = byClass(ui, 'mvp_sad_candidates').props.children.map(n => n.props.children[0].props.children[0])
    assert.deepEqual(plain(choices), takeover ? ['grok-4.7'] : ['grok-4.7', 'gpt-image-2', 'glm-5.3'])
    assert.deepEqual(ui.writes, [])
  }
})

test('the notes card reads the native allowlist, preserves safe drafts and separates notes from sharing', async () => {
  const catalog = structuredClone(CATALOG)
  catalog.value.learned.features.push('subagentDescriptions')
  const a = { provider: 'one', model: 'vendor/model', description: '' }
  const b = { provider: 'two', model: 'vendor/model', description: '' }
  let saved = { instance: 'note-host', revision: 1, nativeRevision: 4, writable: true, enabled: false,
    injectIntoPrompt: false, nativeAvailable: true, nativeEnabled: false, routes: [a, b], retained: [] }
  const writes = []
  const ui = await loaded({ catalog, packs: ['subagent-descriptions'], subagentRequest: init => {
    if (init.method === 'POST') {
      const patch = JSON.parse(init.body)
      writes.push(patch)
      saved = { ...saved, revision: saved.revision + 1, enabled: patch.enabled ?? saved.enabled,
        injectIntoPrompt: patch.injectIntoPrompt ?? saved.injectIntoPrompt,
        routes: saved.routes.map(row => patch.edits?.find(edit => edit.provider === row.provider && edit.model === row.model) ?? row) }
    }
    return Response.json({ ok: true, value: saved })
  } }, 'page.tools')
  const card = ui.renderNotes()
  assert.equal(card.type, 'section')
  assert.equal(card.props.onToggle, undefined)
  assert.equal(byClass(ui, 'mvp_sad_head').type, 'div')
  await pause(); ui.renderNotes()
  const inputs = () => ui.elements.filter(node => node.props.className === 'mvp_sad_input')
  const switches = () => ui.elements.filter(node => node.props.role === 'switch')
  const [results, injection] = switches()
  assert.ok(byText(ui, 'subagent.nativeSetup'))
  assert.equal(switches().length, 2)
  assert.notEqual(results.props['aria-describedby'], injection.props['aria-describedby'])
  assert.equal(results.props['aria-checked'], false)
  assert.equal(injection.props['aria-checked'], false)
  assert.equal(injection.props.disabled, false)
  assert.equal(inputs().length, 2)
  const modelToggle = () => byClass(ui, 'mvp_sad_select').props.children[0]
  assert.equal(modelToggle().props.className, 'mvp_groupTitle')
  assert.equal(modelToggle().props.children[0].props.className, 'mvp_chevron')
  assert.equal(modelToggle().props['aria-controls'], byClass(ui, 'mvp_sad_list').props.id)
  modelToggle().props.onClick(); ui.renderNotes()
  assert.equal(modelToggle().props['aria-expanded'], false)
  assert.equal(byClass(ui, 'mvp_sad_list').props.hidden, true)
  assert.equal(switches().length, 2)
  assert.ok(byClass(ui, 'mvp_sad_actions'))
  assert.equal(byClass(ui, 'mvp_sad_select').props.children.filter(Boolean).length, 1)
  modelToggle().props.onClick(); ui.renderNotes()
  assert.equal(byClass(ui, 'mvp_sad_list').props.hidden, false)
  assert.deepEqual(writes, [])
  inputs()[0].props.onChange({ currentTarget: { value: 'implementation' } }); ui.renderNotes()
  inputs()[1].props.onChange({ currentTarget: { value: 'layout review' } }); ui.renderNotes()
  assert.deepEqual(writes, [])

  saved = { ...saved, revision: 2, routes: [{ ...a, description: 'changed elsewhere' }, b] }
  ui.remoteEvents.get('settings/document-updated')('the-model-list'); await pause(); ui.renderNotes()
  assert.equal(inputs()[0].props['aria-invalid'], true)
  assert.equal(inputs()[1].props.disabled, false)
  byText(ui, 'subagent.save').props.onClick(); await pause(); ui.renderNotes()
  assert.deepEqual(writes, [{ edits: [{ ...b, description: 'layout review' }], instance: 'note-host', expectedRevision: 2, expectedNativeRevision: 4 }])
  assert.equal(inputs()[1].props.value, 'layout review')
  byText(ui, 'subagent.discardStale').props.onClick(); ui.renderNotes()
  assert.equal(inputs()[0].props.value, 'changed elsewhere')
  const checkSwitches = (toolResults, prompt) => {
    assert.deepEqual(switches().map(node => node.props['aria-checked']), [toolResults, prompt])
  }
  const toggle = async (index, field, value, revision) => {
    const button = switches()[index]
    const before = writes.length
    assert.equal(button.props.disabled, false)
    button.props.onClick()
    ui.renderNotes()
    assert.equal(writes.length, before, 'switch edits are local until Save')
    const submit = byText(ui, 'subagent.save').props.onClick
    submit(); submit()
    ui.renderNotes()
    assert.equal(writes.length, before + 1, 'a repeated click cannot start a second save')
    assert.ok(switches().every(node => node.props.disabled))
    await pause(); ui.renderNotes()
    assert.deepEqual(writes.at(-1), { [field]: value, instance: 'note-host', expectedRevision: revision, expectedNativeRevision: 4 })
  }
  checkSwitches(false, false)
  await toggle(1, 'injectIntoPrompt', true, 3); checkSwitches(false, true)
  await toggle(0, 'enabled', true, 4); checkSwitches(true, true)
  await toggle(1, 'injectIntoPrompt', false, 5); checkSwitches(true, false)
  await toggle(0, 'enabled', false, 6); checkSwitches(false, false)
})

test('Providers alone shows the local version, Star and Issues; legacy Host flags never start checks or tracing', async () => {
  const catalog = structuredClone(CATALOG)
  catalog.value.learned.features.push('versionInfo', 'versionCheck', 'diagnostics')
  const ui = await loaded({ catalog }, 'page.providers')
  const footer = byRole(ui, 'ProviderFooter')
  const panel = footer.type(footer.props)
  assert.equal(panel.type, 'footer')
  assert.equal(panel.props.className, 'mvp_providerFooter')
  const [version, ...links] = panel.props.children
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
  assert.equal(version.props.children[0], 'support.current: ' + pkg.version)
  const repo = 'https://github.com/TZYCeng/DSH-The-Model-List'
  assert.deepEqual(plain(links.map(node => [node.type, node.props.children[0], node.props.href])), [
    ['a', 'support.star', repo], ['a', 'support.issues', repo + '/issues'],
  ])
  for (const { props } of links) {
    assert.equal(props.target, '_blank')
    assert.equal(props.rel, 'noopener noreferrer')
    assert.equal(props.onClick, undefined)
  }
  for (const tab of ['page.tools', 'page.title', 'features.title']) {
    openPage(ui, tab); await settle(ui); ui.render()
    for (const component of ['ProviderFooter', 'AboutPanel', 'DebugPanel']) assert.equal(byRole(ui, component), undefined)
    for (const label of ['support.check', 'support.debug']) assert.equal(byText(ui, label), undefined)
  }
  assert.equal(ui.fetches.some(url => url.includes('/version') || url.includes('/diagnostics')), false)
})

test('model updates are observed lazily and refresh only an active settings catalog', async () => {
  const ui = createHarness(); const notify = ui.remoteEvents.get('llm/models-updated'); assert.equal(typeof notify, 'function')
  notify(); await pause(); assert.deepEqual(ui.fetches.map(url => url.slice(url.lastIndexOf('/'))), ['/features', '/visibility'], 'only the running manifest and composer mirror are read before opening settings')
  ui.render(); await settle(ui); const urls = () => ui.fetches.map((url) => url.slice(url.lastIndexOf('/')))
  assert.equal(urls().filter(x => x === '/models?fresh=1').length, 1)
  notify(); await pause(); assert.equal(urls().filter(x => x === '/models?fresh=1').length, 2)
})


test('expanded directory rows expose favorite, pin, and keyboard reorder controls; hidden panel does not', async () => {
  const ui = await loaded()
  const icons = () => ui.elements.filter(n=>n.props.className==='mvp_orderIcon')
  const marked = () => icons().filter(n=>n.props.title==='order.favorite')
  assert.ok(marked().length >= 2)
  assert.equal(icons().filter(n=>n.props.title==='order.pin').length,marked().length)
  assert.ok(icons().some(n=>n.props.draggable === true && typeof n.props.onKeyDown === 'function'))
  assert.ok(marked().every(n=>n.props['aria-label'].includes(' / ')))
  byText(ui,'order.only').props.onClick();ui.render();assert.equal(titles(ui).length,0)
  byText(ui,'page.clearFilters').props.onClick();ui.render();assert.ok(marked().length>=2)
  openPage(ui,'page.tools');assert.equal(icons().length,0);assert.ok(byRole(ui,'SelectionOptions'))
})

test('the first keyboard reorder after a search swaps only the matching directory positions', async () => {
  const catalog = structuredClone(CATALOG)
  const ids = ['claude-3', 'gpt-4', 'kimi-k2', 'gpt-5']
  catalog.value.groups[0].models = ids.map(id => ({ id, name: id, kind: 'chat' }))
  const ui = await loaded({ catalog })
  search(ui, 'gpt')
  assert.deepEqual(titles(ui), ['gpt-4', 'gpt-5'])
  const handle = ui.elements.find(el => el.props.draggable && el.props['aria-label'].endsWith(' / gpt-5'))
  handle.props.onKeyDown({ altKey: true, key: 'ArrowUp', preventDefault() {} })
  await pause()
  search(ui, '')
  assert.deepEqual(titles(ui), ['claude-3', 'gpt-5', 'kimi-k2', 'gpt-4'])
  assert.equal(ui.writes.length, 1)
  assert.equal(ui.writes[0].field, 'preferences')
})

test('drag uses the whole rendered model row and clears the source and drop cue when cancelled or dropped', async () => {
  const ui = await loaded()
  const handle = ui.elements.find(el => el.props.draggable && el.props['aria-label'].endsWith(' / grok-4.7'))
  const blocks = ui.elements.filter(el => el.props.className === 'mvp_modelBlock')
  const row = blocks[0].props.children[0], second = blocks[1].props.children[0]
  assert.ok(row.props.children.some(e=>e?.props.className === 'mvp_rowText'))
  assert.ok(row.props.children.some(e=>e?.props.className === 'mvp_rowActions'))
  const attr = new Map()
  const target = { setAttribute:(k,v)=>attr.set(k,v),removeAttribute:k=>attr.delete(k) }
  const element = { getBoundingClientRect:()=>({left:10,top:20}),removeAttribute(){} }
  const preview = []
  const transfer = { setData(){},setDragImage:(...args)=>preview.push(args) }
  const start = () => handle.props.onDragStart({currentTarget:{closest:selector=>selector==='.mvp_row'?element:null},dataTransfer:transfer,clientX:130,clientY:40})
  const over = () => second.props.onDragOver({currentTarget:target,preventDefault(){},dataTransfer:transfer})
  start(); over(); assert.deepEqual(preview[0],[element,120,20]); assert.equal(transfer.dropEffect,'move')
  assert.equal(attr.get('data-drop'),'after'); handle.props.onDragEnd();assert.equal(attr.size,0);assert.equal(ui.writes.length,0)
  start();over();second.props.onDrop({currentTarget:target,preventDefault(){}});handle.props.onDragEnd()
  await pause();ui.render()
  assert.equal(attr.size,0);assert.equal(ui.writes.length,1);assert.equal(ui.writes[0].field,'preferences')
  assert.deepEqual(titles(ui).slice(0,2),['plain-model','grok-4.7'])
})

test('the capped arrow toggles pin rather than moving a single step, and only the shared selector switch remains', async () => {
  const ui=await loaded()
  const pin=ui.elements.find(n=>n.props.title==='order.pin' && n.props['aria-label'].endsWith(' / gpt-image-2'))
  const glyph=pin.props.children[0]
  assert.equal(glyph.type,'svg'); assert.match(glyph.props.children[0].props.d,/^M3 3h18 M12 21V8/)
  pin.props.onClick();await pause();ui.render()
  assert.equal(titles(ui)[0],'gpt-image-2');assert.equal(ui.writes.length,1)
  assert.deepEqual(ui.writes[0].value.pins,['["relay","gpt-image-2"]'])
  const tools=await loaded({},'page.tools');const options=byRole(tools,'SelectionOptions')
  tools.elements.length=0;options.type(options.props)
  const switches = tools.elements.filter(n => n.props.role === 'switch')
  assert.equal(switches.length, 1)
  const [toggle] = switches
  assert.equal(toggle.type, 'button')
  assert.equal(toggle.props.className, 'mvp_switch')
  assert.equal(toggle.props['aria-labelledby'], byText(tools, 'order.takeover').props.id)
  assert.equal(toggle.props['aria-describedby'], byText(tools, 'order.takeoverHint').props.id)
  assert.equal(toggle.props['aria-checked'], true)
  assert.equal(byText(tools, 'order.byFamily'), undefined)
  await toggle.props.onClick(); await pause()
  assert.equal(tools.writes.length, 1)
  assert.equal(tools.writes[0].value.takeover, false)
})

test('management hides a disabled tool immediately and rejects receipts from an old connection', async () => {
  const catalog = structuredClone(CATALOG)
  catalog.value.learned.features.push('commandMode')
  const ui = await loaded({ catalog, packs: ['command-mode'] }, 'page.tools')
  assert.ok(byRole(ui, 'CommandModeSettings'))
  openPage(ui, 'features.title')
  const previous = byRole(ui, 'FeatureOverview').props.onPacksChange
  previous([{ id: 'command-mode', installed: true, enabled: false, pending: true }])
  ui.render()
  assert.equal(byRole(ui, 'CommandModeSettings'), undefined)
  ui.lifecycleEvents.get('connection/reset')(); await pause()
  previous([])
  openPage(ui, 'page.tools')
  assert.ok(byRole(ui, 'CommandModeSettings'))
  assert.equal(ui.fetches.filter(url => url.endsWith('/features')).length, 2)
})

test('failed client imports are visible without displaying underlying errors', async () => {
  const ui = await loaded({ packs: ['advisor-mode'] }, 'features.title')
  const alert = byText(ui, 'features.clientError')
  assert.equal(alert.props.role, 'alert')
  assert.ok(alert.props.children.includes('features.name.advisor-mode · '))
  assert.equal(alert.props.children.includes('Unexpected optional client'), false)
})

test('learned capabilities cannot start uninstalled clients or their tools', async () => {
  const catalog = structuredClone(CATALOG)
  catalog.value.learned.features.push('commandMode', 'subagentDescriptions')
  const ui = await loaded({ catalog }, 'page.tools')
  for (const page of ['page.title', 'page.tools', 'page.providers', 'page.tools']) {
    openPage(ui, page)
    assert.equal(byRole(ui, 'CommandModeSettings'), undefined)
    assert.equal(byRole(ui, 'SubagentDescriptions'), undefined)
  }
  assert.equal(ui.fetches.filter(url => url.endsWith('/features')).length, 1)
  assert.ok(!ui.fetches.some(url => /\/(command-mode|subagent-descriptions|features\/manage)$/.test(url)))
})
