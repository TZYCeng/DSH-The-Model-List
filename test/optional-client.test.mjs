import assert from 'node:assert/strict'
import test from 'node:test'
import { createOptionalClients } from '../client-src/optional-loader.mjs'
import * as family from '../client-src/optional/family-picker.mjs'
import * as command from '../client-src/optional/command-mode.mjs'
import * as notes from '../client-src/optional/subagent-descriptions.mjs'

const tick = () => new Promise(setImmediate)
const row = (id, props) => ({ id, installed: true, enabled: true, digest: 'a'.repeat(64), ...props })
const clientUrl = id => `/api/dsh-the-model-list/features/client/${id}.mjs?v=${'a'.repeat(64)}`

function harness(t, { load = () => ({ features: [] }), importer } = {}) {
  const requests = [], imports = [], locales = new Set(), slots = new Set(), styles = new Set()
  const previous = globalThis.document
  globalThis.document = {
    createElement: () => ({ dataset: {}, remove() { styles.delete(this) } }),
    head: { appendChild(style) { styles.add(style) } },
  }
  const original = () => []
  const ui = { kind: 'popupSelect', searchMode: 'fuzzy-label', options: original, onSelect() {} }
  const directory = {}
  let binding
  const ctx = {
    locale: {
      register(ns, dict) {
        assert.deepEqual(Object.keys(dict.zh).sort(), Object.keys(dict.en).sort())
        assert.ok(!locales.has(ns))
        locales.add(ns)
        return () => locales.delete(ns)
      },
      bind: ns => key => `${ns}:${key}`,
    },
    modelDirectories: { directoryFor: () => directory },
    sessions: { binding: () => binding },
    commandUi: { live: { contributions: new Map([['model', { name: 'model', ui }]]) } },
    slots: {
      inject: (key, mount) => mount(),
      register({ name, inject }) { slots.add(name); this.resolve = inject('one').resolvePicker; return () => slots.delete(name) },
    },
    inject(names, mount) {
      const effects = []
      assert.ok(names.every(name => ctx[name]))
      mount({ ...ctx, effect: setup => effects.push(setup()) })
      return { dispose() { for (const dispose of effects.splice(0).reverse()) dispose?.() } }
    },
  }
  const React = { createElement() {} }
  const visibility = { getSnapshot: () => ({ value: {} }), subscribe: () => () => {} }
  const runtime = createOptionalClients({ ctx, React, visibility,
    load(path, signal, payload) { requests.push(path); return load(path, signal, payload) },
    importer(url) {
      imports.push(url)
      if (importer) return importer(url)
      return new Map([[clientUrl('family-picker'), family], [clientUrl('command-mode'), command],
        [clientUrl('subagent-descriptions'), notes]]).get(url)
    },
  })
  t.after(() => {
    runtime.dispose()
    if (previous === undefined) delete globalThis.document
    else globalThis.document = previous
  })
  return { runtime, requests, imports, locales, slots, styles, ui, original, React, sessions: ctx.sessions,
    bind(session) { binding = session && { session } }, resolve: () => ctx.slots.resolve() }
}

test('fresh, old and disabled Hosts cannot import optional JavaScript', async t => {
  const f = harness(t, { load: () => ({}) })
  await f.runtime.reset()
  f.runtime.update([row('family-picker', { enabled: false }), row('command-mode', { installed: false }),
    row('subagent-descriptions', { pending: true }), row('advisor-mode', { enabled: 'true' }),
    row('native-media'), row('../unexpected')])
  f.runtime.onModels()
  f.runtime.onSettings()
  await tick()
  assert.deepEqual(f.requests, ['/features'])
  assert.deepEqual(f.imports, [])
  assert.deepEqual(f.runtime.getSnapshot(), { tools: [], errors: [] })
  assert.equal(f.locales.size + f.slots.size + f.styles.size, 0)
})

test('an invalid digest or failing import reports the feature without leaking error details', async t => {
  const f = harness(t, { importer() { throw new Error('unavailable') } })
  f.runtime.update([row('family-picker', { digest: '../unexpected' }), row('command-mode')])
  await tick()
  assert.deepEqual(f.imports, [clientUrl('command-mode')])
  assert.deepEqual(f.runtime.getSnapshot(), { tools: [], errors: ['command-mode', 'family-picker'] })
  f.runtime.update([])
  assert.deepEqual(f.runtime.getSnapshot().errors, [])
})

test('the native picker and /model mount and unmount once per family installation', async t => {
  const selected = row('family-picker')
  const f = harness(t, { load: () => ({ features: [selected] }) })
  await f.runtime.reset(); await tick()
  assert.deepEqual(f.runtime.getSnapshot().errors, [])
  assert.notEqual(f.ui.options, f.original)
  assert.equal(f.locales.size, 1)
  assert.deepEqual([...f.slots], ['conversation.input.model.options'])
  f.runtime.update([selected]); f.runtime.onSettings(); f.runtime.onModels()
  assert.deepEqual(f.imports, [clientUrl('family-picker')])
  assert.deepEqual(f.requests, ['/features'])
  f.runtime.update([{ ...selected, enabled: false }])
  assert.equal(f.ui.options, f.original)
  assert.equal(f.locales.size + f.slots.size, 0)
  f.runtime.update([selected]); await tick()
  assert.notEqual(f.ui.options, f.original)
  f.runtime.dispose()
  assert.equal(f.ui.options, f.original)
  assert.equal(f.locales.size + f.slots.size, 0)
})

test('family picker requires a current main-session binding and rechecks it at selection', async t => {
  const f = harness(t)
  f.runtime.update([row('family-picker')]); await tick()
  f.sessions.subagentAddress = () => undefined
  assert.equal(f.resolve(), null)
  let subagent = {}
  f.bind({ getSnapshot: () => ({ subagent }) })
  assert.equal(f.resolve(), null)
  subagent = null
  const main = f.resolve()
  assert.ok(main.available())
  subagent = {}
  assert.equal(main.available(), false)
  subagent = null
  f.bind({ getSnapshot: () => ({ subagent }) })
  assert.equal(main.available(), false)
  assert.ok(f.resolve().available())
  delete f.sessions.binding
  const legacy = f.resolve()
  assert.ok(legacy.available())
  f.sessions.subagentAddress = () => 'child'
  assert.equal(legacy.available(), false)
  assert.equal(f.resolve(), null)
  delete f.sessions.subagentAddress
  assert.equal(f.resolve(), null)
})

test('settings contributions are lazy, namespaced and removed immediately on pending or disable', async t => {
  const f = harness(t)
  const selected = [row('command-mode'), row('subagent-descriptions')]
  f.runtime.update(selected); await tick()
  const { tools, errors } = f.runtime.getSnapshot()
  assert.deepEqual(errors, [])
  assert.deepEqual(tools.map(tool => tool.View.name), ['CommandModeSettings', 'SubagentDescriptions'])
  assert.equal(f.locales.size, 2)
  assert.equal(f.styles.size, 2)
  assert.deepEqual(f.requests, [])
  assert.equal(tools[0].translate('commandMode.title'), 'the-model-list.command-mode:commandMode.title')
  f.runtime.update([row('command-mode', { pending: true }), row('subagent-descriptions', { installed: false })])
  assert.equal(f.runtime.getSnapshot().tools.length, 0)
  assert.equal(f.locales.size + f.styles.size, 0)
  await tools[0].api.load()
  assert.deepEqual(f.requests, [])
})

test('management supersedes a manifest in flight; connection reset discards late imports', async t => {
  const stale = Promise.withResolvers(), pending = Promise.withResolvers()
  let first = true, signal
  const f = harness(t, {
    load(path, current) { if (!first) return { features: [] }; first = false; signal = current; return stale.promise },
    importer: () => pending.promise,
  })
  const oldRead = f.runtime.reset()
  f.runtime.update([row('family-picker')])
  assert.equal(signal.aborted, true)
  stale.resolve({ features: [row('command-mode')] })
  await oldRead
  await f.runtime.reset()
  pending.resolve(family); await tick()
  assert.deepEqual(f.requests, ['/features', '/features'])
  assert.deepEqual(f.imports, [clientUrl('family-picker')])
  assert.equal(f.locales.size + f.slots.size, 0)
  assert.equal(f.ui.options, f.original)
  assert.deepEqual(f.runtime.getSnapshot(), { tools: [], errors: [] })
})

test('advisor picker receives host-owned React and services and is detached before reconnect', async t => {
  let current = 0
  const f = harness(t, { importer: () => ({ installAdvisorPicker({ scope, React, request }) {
    assert.equal(React, f.React)
    assert.ok(scope.modelDirectories && scope.sessions)
    assert.equal(typeof request, 'function')
    current++
    return () => current--
  } }) })
  f.runtime.update([row('advisor-mode', { pending: true })])
  assert.equal(f.imports.length, 0)
  f.runtime.update([row('advisor-mode')]); await tick()
  assert.deepEqual(f.imports, [clientUrl('advisor-mode')])
  assert.equal(current, 1)
  const read = f.runtime.reset()
  assert.equal(current, 0)
  await read
})
