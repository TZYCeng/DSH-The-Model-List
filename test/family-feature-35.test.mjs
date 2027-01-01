import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { DEFAULT_FEATURE_IDS, FAMILY_PICKER_ID as id, createFeatureManifest } from '../lib/feature-catalog.js'
import { createFeatureManager } from '../lib/feature-manager.js'
import { FAMILY_PICKER_ID, featureEnabled, groupFeatures } from '../client-src/feature-groups.mjs'
import { FEATURE_EN, FEATURE_ZH } from '../client-src/feature-strings.mjs'
import { FeatureOverview } from '../client-src/feature-overview.mjs'

const row = manifest => manifest.features.find(item => item.id === id)
const enabled = manifest => featureEnabled(manifest, id)

async function isolatedFile(t) {
  const dir = await mkdtemp(join(tmpdir(), 'family-picker-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return join(dir, 'state.json')
}

test('family grouping is an optional local model feature, not a preference', () => {
  assert.equal(FAMILY_PICKER_ID, id)
  assert.equal(DEFAULT_FEATURE_IDS.includes(id), false)
  const manifest = createFeatureManifest()
  const item = row(manifest)
  assert.equal(item.source, 'pack')
  assert.equal(item.removable, true)
  assert.equal(item.defaultEnabled, false)
  assert.equal(item.installed, false)
  assert.equal(item.enabled, false)
  assert.ok(groupFeatures(manifest).get('models').some(entry => entry.id === id))
  assert.equal(enabled(createFeatureManifest([id])), false)
  for (const entry of [{}, { enabled: true }, { installed: true }, { installed: false, enabled: true }]) {
    assert.equal(enabled([{ id, ...entry }]), false)
  }
  assert.equal(enabled([{ id, installed: true, enabled: true }]), true)
})

test('old state needs explicit installation, including after unrelated feature changes', async t => {
  const file = await isolatedFile(t)
  await writeFile(file, JSON.stringify({ schema: 1, selected: [...DEFAULT_FEATURE_IDS, id], removed: [] }))
  const manager = createFeatureManager({ file })
  assert.equal(row(manager.status()).installed, false)
  await assert.rejects(manager.change({ id, enabled: true }), { code: 'feature-unavailable' })
  await manager.change({ id: 'official-auxiliary-model', enabled: false })
  assert.equal(row(createFeatureManager({ file }).status()).installed, false)
})

test('live family changes survive restart, without changing other feature selections', async t => {
  const file = await isolatedFile(t)
  const manager = createFeatureManager({ file })
  const live = manager.manifest()
  const others = () => manager.status().features.filter(item => item.id !== id)
  const before = others()
  const check = (installed, active) => {
    assert.equal(manager.status().pending, false)
    assert.deepEqual(others(), before)
    for (const source of [live, manager.status(), createFeatureManager({ file }).manifest()]) {
      assert.equal(row(source).installed, installed)
      assert.equal(enabled(source), active)
    }
  }
  check(false, false)
  await manager.install({ id })
  check(true, true)
  await manager.change({ id, enabled: false })
  check(true, false)
  await manager.change({ id, enabled: true })
  check(true, true)
  await manager.uninstall({ id })
  check(false, false)
  await assert.rejects(manager.change({ id, enabled: true }), { code: 'feature-unavailable' })
  await manager.install({ id })
  check(true, true)
})

test('family is live while ordinary host features remain pinned until reload', async t => {
  const manager = createFeatureManager({ file: await isolatedFile(t) })
  const other = 'official-auxiliary-model'
  await manager.change({ id: other, enabled: false })
  const state = await manager.install({ id })
  assert.equal(row(state).pending, false)
  assert.equal(state.pending, true)
  assert.equal(featureEnabled(manager.manifest(), other), true)
  assert.equal(featureEnabled(state, other), false)
  assert.equal(enabled(manager.manifest()), true)
})

test('both locales show a package install action and notify only after confirmation', async () => {
  for (const messages of [FEATURE_EN, FEATURE_ZH]) {
    const changes = []
    let dispose
    let conflict = false
    const buttons = []
    const features = [row(createFeatureManifest())]
    const next = row(createFeatureManifest([id], { installedPacks: [id] }))
    let first = true
    const React = {
      useState(initial) {
        const value = first ? { features, writable: true } : initial
        first = false
        return [value, () => {}]
      },
      useRef: current => ({ current }),
      useLayoutEffect(effect) { dispose = effect() },
      useEffect() {},
      useId: () => 'overview',
    }
    FeatureOverview({ React, features, t: key => messages[key],
      h(type, props, ...children) {
        if (type === 'button') buttons.push({ props, label: children[0] })
      },
      async request(path, signal, payload) {
        if (path === '/features/manage') return { features: [] }
        assert.equal(path, '/features/install')
        assert.deepEqual(payload, { id })
        if (conflict) throw Object.assign(new Error('feature unavailable'), { status: 409 })
        return { features: [next] }
      },
      onPacksChange: items => changes.push(items.find(row => row.id === id)),
    })
    assert.ok(messages['features.localFile'] && messages['features.name.family-picker'])
    const install = buttons.find(button => button.label === messages['features.install'])
    assert.ok(install.props['aria-label'].includes(messages['features.name.family-picker']))
    assert.equal(install.props.disabled, false)
    install.props.onClick()
    assert.equal(changes.length, 0)
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(changes, [next])
    conflict = true
    install.props.onClick()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(changes, [next, undefined])
    // A completed request can still deliver its result after the settings tree unmounts.
    conflict = false
    install.props.onClick()
    dispose()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(changes, [next, undefined])
  }
})
