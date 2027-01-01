import assert from 'node:assert/strict'
import test from 'node:test'
import { installComposerFilter, patchDirectoryStore, rankModels } from '../client-src/composer-filter.mjs'
import { createSelectorView } from '../client-src/selector-models.mjs'
import { familyChoices, familyOptions } from '../client-src/selector-family.mjs'
import { patchModelCommand } from '../client-src/optional/family-picker.mjs'
import { selectFamilyRoute, familySearch, familyCursor } from '../client-src/selector-picker.mjs'
import { modelFamily } from '../client-src/model-family.mjs'

const key = (...pair) => JSON.stringify(pair)
const source = initial => {
  let state = initial
  const listeners = new Set()
  return {
    getSnapshot: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    set(next) { state = next; for (const listener of listeners) listener() },
    listeners,
  }
}
const prefs = { byFamily: true, pins: [key('b', 'gpt-4o')], favorites: [key('a', 'claude-3-opus')] }
const groups = [
  { id: 'a', name: 'Relay A', models: [{ id: 'gpt-4o', name: 'GPT-4o' }, { id: 'claude-3-opus', name: 'Claude 3 Opus' }] },
  { id: 'b', name: 'Relay B', models: [{ id: 'gpt-4o', name: 'GPT-4o', badge: { tone: 'brand' }, reasoning: { defaultEffort: 'high' } }] },
]
const current = { provider: 'a', model: 'gpt-4o', reasoningEffort: 'low' }
const catalog = { groups, current, pending: null, status: 'ready', failures: [{ id: 'bad' }], routable: true }

test('rankModels keeps row objects and uses tier, exact order, then source order', () => {
  const models = Object.freeze(['x', 'y', 'f1', 'p1', 'p2', 'f2', 'o', 'p3', 'b/c'].map(id => Object.freeze({ id })))
  const keys = (...ids) => ids.map(id => key('a', id))
  const result = rankModels(models, 'a', {
    pins: [...keys('p2', 'p3', 'p1'), key('a/b', 'c')], favorites: keys('p1', 'f1', 'f2'),
    order: keys('o', 'f2', 'p3', 'p2', 'p3'),
  })
  assert.deepEqual(result.map(m => m.id), ['p3', 'p2', 'p1', 'f2', 'f1', 'o', 'x', 'y', 'b/c'])
  assert.ok(result.every(m => models.includes(m)))
  assert.equal(rankModels(models, 'a', {}), models)
  assert.equal(rankModels(models, 'a', undefined), models)
})

test('shared view preserves current, pending, reasoning and failure state; disabling restores originals', () => {
  const form = source({ value: { hidden: ['a/gpt-4o', 'b/gpt-4o', 'a/claude-3-opus'], preferences: prefs } })
  const pending = { provider: 'b', model: 'gpt-4o' }
  const base = { ...catalog, pending }
  const store = source(base)
  const record = patchDirectoryStore(store, form)
  const shown = store.getSnapshot()
  assert.equal(shown, store.getSnapshot())
  assert.equal(shown.current, current)
  assert.equal(shown.pending, pending)
  assert.equal(shown.failures, catalog.failures)
  assert.equal(shown.routable, true)
  assert.deepEqual(shown.groups, [], 'hidden current and pending routes are metadata, not candidates')
  form.set({ value: { hidden: ['a/gpt-4o', 'a/claude-3-opus'], preferences: prefs } })
  const restored = store.getSnapshot()
  assert.deepEqual(restored.groups.map(g => g.id), ['b'])
  assert.equal(restored.groups[0].models[0].reasoning, groups[1].models[0].reasoning)
  assert.equal(restored.groups[0].models[0].badge, groups[1].models[0].badge)
  assert.match(restored.groups[0].models[0].name, /📌/)
  assert.equal(groups[1].models[0].name, 'GPT-4o')
  form.set({ value: { hidden: form.getSnapshot().value.hidden, preferences: { ...prefs, takeover: false } } })
  assert.equal(store.getSnapshot(), base)
  record.restore()
})

test('raw RPC catalog projection is opt-in, retaining default, current and unmodified management data', () => {
  const form = source({ value: { hidden: ['a/gpt-4o', 'b/gpt-4o', 'a/claude-3-opus'] } })
  const view = createSelectorView(form)
  const full = { groups, default: { provider: 'b', model: 'gpt-4o' }, routableProviders: ['a', 'b'] }
  const filtered = view.project(full, current)
  assert.deepEqual(filtered.groups, [])
  assert.deepEqual(view.project(full).groups, [], 'hidden defaults cannot leak into model menus')
  assert.equal(full.groups[0].models.length, 2)
  assert.equal(filtered.routableProviders, full.routableProviders)
  assert.equal(filtered.default, full.default)
  form.set({ value: { hidden: [], preferences: { takeover: false } } })
  assert.equal(view.project(full), full)
})

test('family picker ranks duplicate model IDs by exact route and dispatches only live original pairs', async () => {
  const form = source({ value: { hidden: [], preferences: prefs } })
  const store = source(catalog)
  const record = patchDirectoryStore(store, form)
  const seen = []
  const directory = { store, select: async route => { seen.push(route); return { ok: true } } }
  const [gpt, claude] = familyChoices(store.getSnapshot(), prefs)
  assert.equal(gpt.family, modelFamily('gpt-4o', 'GPT-4o'))
  assert.equal(claude.family, modelFamily('claude-3-opus', 'Claude 3 Opus'))
  assert.deepEqual(gpt.rows.map(row => row.provider), ['b', 'a'])
  assert.match(gpt.rows[0].label, /^Relay B · GPT-4o.*📌/)
  assert.match(claude.rows[0].label, /^Relay A · Claude.*★/)
  assert.equal(gpt.rows[1].selected, true)
  await selectFamilyRoute(directory, gpt.rows[0])
  await selectFamilyRoute(directory, gpt.rows[1])
  assert.equal(current.reasoningEffort, 'low')
  form.set({ value: { hidden: ['b/gpt-4o'], preferences: prefs } })
  assert.equal(selectFamilyRoute(directory, gpt.rows[0]), undefined)
  store.set({ ...catalog, pending: current })
  assert.equal(selectFamilyRoute(directory, claude.rows[0]), undefined)
  assert.deepEqual(seen, [{ provider: 'b', model: 'gpt-4o' }])
  record.restore()
})

const installedFamily = { features: [{ id: 'family-picker', installed: true, enabled: true }] }

test('native /model changes only popup groups and labels, retaining onSelect, active, errors, and teardown', async () => {
  const failure = { id: 'failure/bad', label: 'Bad', detail: 'Failed to load' }
  const options = groups.flatMap(group => group.models.map(model => ({
    id: `${group.id}/${model.id}`, label: model.name, group: { name: group.id, label: group.name },
    active: group.id === current.provider && model.id === current.model,
  }))).concat(failure)
  const original = async () => options
  const onSelect = option => option.id
  const ui = { kind: 'popupSelect', searchMode: 'fuzzy-label', options: original, onSelect }
  const form = source({ value: { hidden: [] } })
  const contributions = new Map([['model', { name: 'model', ui }]])
  const scope = { commandUi: { live: { contributions } }, modelDirectories: { directoryFor: () => ({ store: source(catalog) }) } }
  const modules = source({ features: [] })
  const dispose = patchModelCommand(scope, form, modules)
  const session = { sessionId: 's' }
  assert.equal(ui.options, original)
  assert.equal(await ui.options(session), options)
  modules.set(installedFamily)
  const defaults = await ui.options(session)
  assert.equal(defaults.find(row=>row.id==='a/gpt-4o').group.name, defaults.find(row=>row.id==='b/gpt-4o').group.name)
  assert.equal(defaults.find(row=>row.id==='a/gpt-4o').label,'Relay A · GPT-4o')
  form.set({ value: { preferences: prefs } })
  const rows = await ui.options(session)
  assert.deepEqual(rows.map(row => row.id), ['b/gpt-4o', 'a/gpt-4o', 'a/claude-3-opus', 'failure/bad'])
  assert.equal(rows[0].group.name, rows[1].group.name)
  assert.equal(rows[1].active, true)
  assert.equal(rows[0].label, 'Relay B · GPT-4o')
  assert.equal(rows.at(-1), failure)
  assert.equal(ui.onSelect, onSelect)
  assert.equal(ui.onSelect(rows[0]), 'b/gpt-4o')
  assert.equal(await ui.options(session, { aborted: true }), options)
  assert.equal(familyOptions(options, { groups: [...groups, groups[0]] }, prefs, installedFamily.features), options)
  modules.set({ features: [{ id: 'family-picker', installed: true, enabled: false }] })
  assert.equal(ui.options, original)
  modules.set(installedFamily)
  assert.deepEqual(await ui.options(session), rows)
  modules.set({ features: [] })
  assert.equal(ui.options, original)
  modules.set(installedFamily)
  form.set({ value: { preferences: { ...prefs, takeover: false } } })
  assert.equal(await ui.options(session), options)
  dispose()
  assert.equal(modules.listeners.size, 0)
  assert.equal(ui.options, original)
  assert.equal(form.listeners.size, 0)
})

test('unloading during native options load bypasses late projection, leaves later decorators intact', async () => {
  const form = source({ value: { preferences: prefs } })
  let finish
  const ui = { kind: 'popupSelect', searchMode: 'fuzzy-label', options: () => new Promise(resolve => { finish = resolve }), onSelect() {} }
  const contributions = new Map([['model', { name: 'model', ui }]])
  const dispose = patchModelCommand({ commandUi: { live: { contributions } } }, form, source(installedFamily))
  const result = ui.options({ sessionId: 's' })
  const other = () => []
  ui.options = other
  dispose()
  const rows = []
  finish(rows)
  assert.equal(await result, rows)
  assert.equal(ui.options, other)
})

test('optional services absent or frozen do not change remote methods or disable directory filtering', () => {
  const form = source({ value: { hidden: ['b/gpt-4o'] } })
  const modelCatalog = () => catalog
  const remote = { session: Object.freeze({ modelCatalog }) }
  const directory = { store: source(catalog), dispose() {} }
  const models = { directoryFor: () => directory }
  let dispose, view
  installComposerFilter({ modelDirectories: models, remote, effect: run => { dispose = run() },
    provide: (name, service) => { assert.equal(name, 'modelListSelectors'); view = service }, inject: () => {} }, form)
  assert.equal(models.directoryFor('s').store.getSnapshot().groups.length, 1)
  assert.equal(remote.session.modelCatalog, modelCatalog)
  assert.equal(remote.session.modelCatalog().groups.length, 2)
  assert.equal(view.project(catalog).groups.length, 1)
  dispose()
  assert.equal(directory.store.getSnapshot().groups.length, 2)
  assert.equal(form.listeners.size, 0)
})

test('family search matches provider and model together and keeps selection bound to route, not display text', () => {
  const families = familyChoices(catalog, prefs)
  const all = familySearch(families, '')
  assert.equal(all.rows.length,3)
  assert.equal(all.rows[familyCursor(all.rows,null,'')].provider,current.provider)
  assert.equal(familyCursor(all.rows,all.rows[2].key,''),2)
  const subset=familySearch(families,'relay B GPT-4o')
  assert.deepEqual(subset.rows.map(row=>row.key),[key('b','gpt-4o')])
  assert.equal(familyCursor(subset.rows,'nonexistent','GPT'),0)
  assert.equal(familySearch(families,'no-such-model').rows.length,0)
  assert.equal(familyCursor([],null,''),-1)
  assert.deepEqual(all.groups.map(group=>group.start),[0,2])
})

test('family list preserves MenuSurface material and backing, hiding only the native menu cells', async () => {
  const { readFileSync } = await import('node:fs')
  const source = readFileSync(new URL('../client-src/selector-picker.mjs', import.meta.url), 'utf8')
  const css = source.split('const CSS = `')[1].split('`')[0]
  const menu = '[role=menu]:has(> [data-slot="conversation.input.model.options"] .mvp_family[data-pane=list])'
  const folded = css.split('}').filter(rule => /display:\s*none/.test(rule))
  assert.equal(folded.length, 1)
  assert.deepEqual(folded[0].split('{')[0].trim().split(',').map(s => s.trim()), [
    menu + ' > button[role=menuitem]',
    '[data-slot="conversation.input.model.options"]:has(.mvp_family[data-pane=list]) > :not(.mvp_family):not(:has(.mvp_family))',
  ])
  assert.ok(!css.includes(menu + ' > :not('), 'material and platform backing are not menu buttons')
  const pane = css.split('}').find(rule => rule.includes('--mvp-family-fill:'))
  assert.ok(pane.includes(menu + ',') && pane.includes('.mvp_family[data-pane=list]{'))
  assert.ok(pane.includes('var(--dsw-menu-surface-fill,var(--dsw-alias-bg-overlay,'))
  assert.ok(pane.includes('background-color:rgb(from var(--mvp-family-fill) r g b / 1)'))
  assert.ok(!pane.includes('[data-pane=root]'))
})
