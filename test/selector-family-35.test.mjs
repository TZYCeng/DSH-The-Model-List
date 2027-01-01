import assert from 'node:assert/strict'
import test from 'node:test'
import { createFamilyStore, familyEnabled, familyChoices, familyOptions } from '../client-src/selector-family.mjs'
import { familySearch, familySubmitKey } from '../client-src/selector-picker.mjs'
import { patchModelCommand } from '../client-src/optional/family-picker.mjs'

const row = { id: 'family-picker', installed: true, enabled: true }

test('legacy preferences and incomplete manifests cannot activate either entry', () => {
  const preferences = { byFamily: true }
  const options = []
  for (const features of [undefined, [], [{ ...row, installed: false }], [{ ...row, enabled: false }], [{ ...row, id: 'other' }]]) {
    assert.equal(familyEnabled(preferences, features), false)
    assert.equal(familyOptions(options, null, preferences, features), options)
  }
  assert.equal(familyEnabled({ byFamily: false }, [row]), true)
  assert.equal(familyEnabled({ takeover: false }, [row]), false)
})

test('Tab accepts a selectable search/list result but leaves controls and empty states alone', () => {
  const search = {}, list = {}, back = {}, clear = {}, active = {}
  const submit = (target, rest = {}, choice = active, disabled = false) => familySubmitKey({ key: 'Tab', target, ...rest }, search, list, choice, disabled)
  for (const target of [search, list]) {
    assert.equal(submit(target), true)
    assert.equal(submit(target, {}, null), false)
    assert.equal(submit(target, {}, active, true), false)
    for (const modifier of ['shiftKey', 'altKey', 'ctrlKey', 'metaKey']) assert.equal(submit(target, { [modifier]: true }), false)
  }
  for (const target of [back, clear]) {
    assert.equal(submit(target), false)
    assert.equal(submit(target, { key: 'Enter' }), false)
  }
})

test('search preserves ranked exact routes and disambiguates duplicate labels', () => {
  const groups = ['left', 'right'].map(id => ({ id, name: 'Local', models: [{ id: 'gpt-4' }] }))
  const families = familyChoices({ groups }, { pins: [JSON.stringify(['right', 'gpt-4'])] })
  const { rows } = familySearch(families, 'GPT')
  assert.deepEqual(rows.map(item => item.provider), ['right', 'left'])
  assert.notEqual(rows[0].label, rows[1].label)
  assert.deepEqual(familySearch(families, 'left gpt').rows, [rows[1]])
  assert.equal(familySearch(families, 'absent').rows.length, 0)
})

test('late popup results stay native across a disable and re-enable cycle', async () => {
  const store = createFamilyStore()
  const form = { getSnapshot: () => ({}), subscribe: () => () => {} }
  let finish
  const ui = { kind: 'popupSelect', searchMode: 'fuzzy-label', onSelect() {}, options: () => new Promise(resolve => { finish = resolve }) }
  const contributions = new Map([['model', { name: 'model', ui }]])
  const scope = { commandUi: { live: { contributions } }, modelDirectories: { directoryFor: () => ({ store: { getSnapshot: () => ({ groups: [] }) } }) } }
  const stop = patchModelCommand(scope, form, store)
  try {
    store.update(row)
    const request = ui.options({ sessionId: 'local' })
    store.update(undefined)
    store.update(row)
    const options = []
    finish(options)
    assert.equal(await request, options)
  } finally {
    stop()
    store.dispose()
  }
})

test('menu subscriptions share in-memory flags and never request a management manifest', () => {
  const store = createFamilyStore(row)
  const initial = store.getSnapshot()
  for (let i = 0; i < 10; i++) {
    const stop = store.subscribe(() => assert.fail('unexpected change'))
    assert.equal(store.getSnapshot(), initial)
    stop()
  }
  assert.deepEqual(initial.features, [row])
  store.update(undefined)
  assert.deepEqual(store.getSnapshot().features, [])
  store.dispose()
})
