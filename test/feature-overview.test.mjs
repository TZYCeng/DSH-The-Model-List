import test from 'node:test'
import assert from 'node:assert/strict'
import { changeFeatureSelection, createFeatureManifest, normalizeFeatureSelection } from '../lib/feature-catalog.js'
import { createFeatureRegistry } from '../lib/feature-registry.js'
import { groupFeatures, normalizeFeatureManifest } from '../client-src/feature-groups.mjs'

test('module changes include prerequisites, cascade on removal, and keep core', () => {
  const core = ['model-catalog']
  const all = changeFeatureSelection(core, 'bulk-efforts', true)
  assert.deepEqual(all, [...core, 'capability-verifier', 'bulk-efforts'])
  assert.deepEqual(changeFeatureSelection(all, 'capability-verifier', false), core)
  assert.deepEqual(changeFeatureSelection(all, 'bulk-efforts', false), [...core, 'capability-verifier'])
  assert.throws(() => changeFeatureSelection(all, 'model-catalog', false))
  assert.throws(() => changeFeatureSelection(core, 'unknown-feature', true))
  assert.throws(() => changeFeatureSelection(all, 'backup', null))
  assert.deepEqual(normalizeFeatureSelection(['bulk-efforts', 'bulk-efforts', 'unknown-feature']), all)
})

test('manifest keeps sources distinct and ignores invalid and duplicate entries', () => {
  const { features } = createFeatureManifest()
  const groups = groupFeatures([...features, null, { id: '   ' }, features[0]])
  assert.equal([...groups.values()].flat().length, features.length)
  assert.ok(groups.get('models').some(item => item.id === 'official-auxiliary-model' && item.source === 'official' && item.enabled))
  assert.ok(groups.get('verification').some(item => item.id === 'capability-verifier' && item.source === 'bundled'))
  assert.deepEqual(normalizeFeatureManifest({}), [])
})

test('registry resolves dependencies, rejects cycles, and protects active registrations', async () => {
  const registry = createFeatureRegistry()
  const unregister = registry.register({ id: 'source', defaultEnabled: false })
  registry.register({ id: 'consumer', requires: ['source'] })
  assert.ok(registry.manifest().every(item => item.enabled))
  await registry.activate('consumer')
  assert.equal(unregister(), false)
  await registry.dispose()
  const cyclic = createFeatureRegistry()
  cyclic.register({ id: 'first', requires: ['second'] })
  cyclic.register({ id: 'second', requires: ['first'] })
  assert.throws(() => cyclic.manifest(), /cycle/)
})

test('feature panel loads lazily, distinguishes pending changes and prevents false success on error', async () => {
  const { renderFeatureOverview } = await import('../client-src/feature-overview.mjs')
  const { FEATURE_ZH, FEATURE_EN } = await import('../client-src/feature-strings.mjs')
  assert.deepEqual(Object.keys(FEATURE_EN), Object.keys(FEATURE_ZH))
  const h = (type, props, ...children) => ({ type, props, children })
  const values = []
  let cursor = 0
  const React = {
    useId: () => 'overview', useEffect() {}, useRef: () => ({ current: null }),
    useState(initial) {
      const i = cursor++
      if (values.length <= i) values.push(initial)
      return [values[i], value => { values[i] = value }]
    },
  }
  const calls = []
  const features = createFeatureManifest().features
  const request = async (path, signal, body) => {
    calls.push(path)
    if (body?.id === 'backup') throw new Error('storage unavailable')
    return { features, writable: true, pending: !!body, guide: null }
  }
  const t = key => { assert.ok(FEATURE_ZH[key], key); return FEATURE_ZH[key] }
  assert.equal(renderFeatureOverview({ h, t }), null)
  const view = renderFeatureOverview({ h, t, features, React, request })
  const render = () => {
    cursor = 0
    const rows = []
    function visit(node) {
      if (Array.isArray(node)) return node.forEach(visit)
      if (!node || typeof node !== 'object') return
      rows.push(node)
      node.children.forEach(visit)
    }
    visit(view.type(view.props))
    return rows
  }
  const button = name => render().find(n => n.type === 'button' && n.props['aria-label'] === name)
  assert.equal(button('下载并安装 · 能力校验指南'), undefined)
  assert.deepEqual(calls, [])
  render()[0].props.onToggle({ currentTarget: { open: true } })
  await Promise.resolve()
  assert.deepEqual(calls, ['/features/manage'])
  assert.ok(button('下载并安装 · 能力校验指南'))
  const check = button('停用 · 能力校验')
  assert.ok(render().some(n => n.props?.id === check.props['aria-describedby'] && n.children[0] === FEATURE_ZH['features.cascade']))
  await check.props.onClick()
  assert.ok(render().some(n => n.children.includes(FEATURE_ZH['features.restart'])))
  await button('停用 · 备份与恢复').props.onClick()
  assert.ok(render().some(n => n.props?.role === 'alert' && n.children[0] === FEATURE_ZH['features.saveError']))
  assert.ok(!render().some(n => n.children.some(text => typeof text === 'string' && text.includes(FEATURE_ZH['features.saved']))))
})
