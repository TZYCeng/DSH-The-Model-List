import test from 'node:test'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { catalogGuard, confirmedSaveKey, disclosure, editDraftRow, saveReceipt } from '../client-src/subagent-collapse.mjs'
import { SUBAGENT_CSS } from '../client-src/subagent-extras.mjs'
import { subagentStrings } from '../client-src/subagent-strings.mjs'

test('both locales name the list action and include the visible selection count', () => {
  for (const words of [subagentStrings.zh, subagentStrings.en]) {
    for (const expanded of [true, false]) {
      const { label } = disclosure(expanded, 'editor', () => {})
      assert.ok(words[label].includes(words['subagent.models']))
    }
    assert.notEqual(words['subagent.expand'], words['subagent.collapse'])
  }
})

test('disclosure is a native non-submit button with a stable target and matching state', () => {
  let expanded = true
  const update = fn => { expanded = fn(expanded) }
  for (const expected of [true, false, true]) {
    const { toggle, body, label } = disclosure(expanded, 'editor', update)
    assert.equal(toggle.type, 'button')
    assert.equal(toggle['aria-expanded'], expected)
    assert.equal(toggle['aria-controls'], body.id)
    assert.equal(body.id, 'editor')
    assert.equal(body.hidden, !expected)
    assert.equal(label, expected ? 'subagent.collapse' : 'subagent.expand')
    toggle.onClick()
  }
})

test('only the selected rows are controlled, not the card, add picker, retained notes or save controls', async () => {
  const view = await readFile(new URL('../client-src/subagent-view.mjs', import.meta.url), 'utf8')
  const lines = view.split('\n')
  const target = lines.filter(line => line.includes('...list.body'))
  assert.equal(target.length, 1)
  assert.ok(target[0].includes("className: 'mvp_sad_list' }, modelList()) : null"))
  assert.ok(view.includes("h('div', { className: 'mvp_sad_body' }"))
  assert.ok(view.includes("h('strong', { className: 'mvp_cardTitle', id: titleId }, t('subagent.title'))"))
  assert.ok(view.includes('picking ? picker() : null'))
  assert.ok(view.includes('edit(route, true); setExpanded(true); closeSearch()'))
  assert.doesNotMatch(view, /!?expanded\s*(?:\?|&&|\|\|)/)
  assert.ok(view.includes("retained.size ? h('details'"))
  assert.ok(view.includes('disabled: saveDisabled, onClick: save'))
  assert.ok(SUBAGENT_CSS.includes('.mvp_sad_list[hidden]{display:none'))
})

test('list count uses the provider group button and its direct chevron child, with no custom arrow', async () => {
  const view = await readFile(new URL('../client-src/subagent-view.mjs', import.meta.url), 'utf8')
  const header = view.slice(view.indexOf("className: 'mvp_sad_select'"), view.indexOf("ref: addButton"))
  assert.ok(header.includes("h('button', { ...list.toggle, className: 'mvp_groupTitle'"))
  assert.ok(header.includes("h('span', { className: 'mvp_chevron', 'aria-hidden': true })"))
  assert.ok(header.includes("t('subagent.models'"))
  assert.ok(!SUBAGENT_CSS.includes('::before') && !SUBAGENT_CSS.includes('mvp_chevron'))
})

const model = { provider: 'local', model: 'editor' }

test('stale catalog pauses new selections until refresh, without altering the draft', () => {
  const patch = Object.freeze({ add: Object.freeze([model]), enabled: true })
  assert.deepEqual(catalogGuard({ stale: true }, patch), { blockAdd: true, blockSave: true })
  assert.deepEqual(catalogGuard({ stale: false }, patch), { blockAdd: false, blockSave: false })
  assert.equal(patch.add[0], model)
})

test('stale catalog still allows changes that do not add models', () => {
  for (const patch of [{ remove: [model] }, { edits: [model] }, { enabled: false }, { add: [] }]) {
    assert.deepEqual(catalogGuard({ stale: true }, patch), { blockAdd: true, blockSave: false })
  }
})

test('a successful save excluding conflicts is distinct from a partial write', () => {
  const conflicts = new Set(['enabled'])
  const key = confirmedSaveKey(conflicts)
  assert.equal(key, 'subagent.savedWithConflicts')
  assert.equal(saveReceipt(false, key).role, 'alert')
  for (const words of [subagentStrings.zh, subagentStrings.en]) {
    assert.ok(words[key] && words['subagent.catalogStale'])
    assert.notEqual(words[key], words['subagent.partial'])
    assert.notEqual(words[key], words['subagent.saved'])
  }
  conflicts.clear()
  assert.equal(confirmedSaveKey(conflicts), 'subagent.saved')
})

for (const existing of [true, false]) {
  test(`remove and re-add retain the untrimmed note (initially selected: ${existing})`, () => {
    const rows = new Map()
    const edit = (selected, text) => editDraftRow(rows, 1, model, existing, 'before', 1, selected, text)
    edit(true, ' draft ')
    edit(false)
    assert.equal(rows.get(1).description, ' draft ')
    edit(true)
    assert.equal(rows.get(1).description, ' draft ')
    assert.equal(rows.get(1).selected, true)
    edit(false, '')
    edit(true)
    assert.equal(rows.get(1).description, '')
    edit(existing, 'before')
    assert.equal(rows.size, 0)
  })
}

test('partial saves and failures stay actionable and distinct from confirmed saves', () => {
  assert.equal(saveReceipt(false, null), null)
  for (const key of ['subagent.partial', 'subagent.nativeUnconfirmed', 'subagent.saveFailed']) {
    assert.deepEqual(saveReceipt(false, key), { key, role: 'alert' })
  }
  assert.deepEqual(saveReceipt(true, 'subagent.saved'), { key: 'subagent.saving', role: 'status' })
  assert.deepEqual(saveReceipt(false, 'subagent.saved'), { key: 'subagent.saved', role: 'status' })
})
