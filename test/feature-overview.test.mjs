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

test('module page loads on mount, applies switches and manages the guide without another disclosure', async () => {
  const { FeatureOverview } = await import('../client-src/feature-overview.mjs')
  const { FEATURE_ZH, FEATURE_EN } = await import('../client-src/feature-strings.mjs')
  assert.deepEqual(Object.keys(FEATURE_EN), Object.keys(FEATURE_ZH))
  const h = (type, props, ...children) => ({ type, props, children })
  const values = []
  const current = { current: null }
  let cursor = 0, mount
  const React = {
    useId: () => 'overview', useEffect(effect) { mount = effect }, useRef: () => current,
    useState(initial) {
      const i = cursor++
      if (values.length <= i) values.push(initial)
      return [values[i], value => { values[i] = value }]
    },
  }
  const calls = []
  let selected = normalizeFeatureSelection(), guide = null
  const request = async (path, signal, body) => {
    calls.push({ path, body })
    if (body?.id === 'backup') throw new Error('storage unavailable')
    if (body?.id === 'verification-guide') {
      guide = path === '/features/install' ? [{ key: 'checks', zh: { title: '校验说明', text: '说明内容' } }] : null
    } else if (body) selected = changeFeatureSelection(selected, body.id, body.enabled)
    return { ...createFeatureManifest(selected), writable: true, pending: !selected.includes('capability-verifier'), guide }
  }
  const t = key => { assert.ok(FEATURE_ZH[key], key); return FEATURE_ZH[key] }
  const render = () => {
    cursor = 0
    const rows = []
    function visit(node) {
      if (Array.isArray(node)) return node.forEach(visit)
      if (!node || typeof node !== 'object') return
      rows.push(node)
      node.children.forEach(visit)
    }
    visit(FeatureOverview({ h, t, React, request, features: createFeatureManifest().features }))
    return rows
  }
  const button = name => render().find(n => n.type === 'button' && n.props['aria-label'] === name)
  assert.equal(button('下载并安装 · 能力校验指南'), undefined)
  assert.deepEqual(calls, [])
  const cleanup = mount()
  assert.ok(render().some(n => n.type === 'progress'))
  await Promise.resolve()
  assert.deepEqual(calls, [{ path: '/features/manage', body: undefined }])
  assert.ok(!render().some(n => n.type === 'details'))
  const install = button('下载并安装 · 能力校验指南').props.onClick
  const downloading = install()
  assert.equal(button('停用 · 能力校验').props.disabled, true)
  await install(); await downloading
  assert.equal(calls.length, 2)
  assert.deepEqual(calls.at(-1), { path: '/features/install', body: { id: 'verification-guide' } })
  assert.ok(render().some(n => n.type === 'summary' && n.children.includes('校验说明')))
  await button('移除 · 能力校验指南').props.onClick()
  assert.deepEqual(calls.at(-1), { path: '/features/change', body: { id: 'verification-guide', enabled: false } })
  assert.ok(button('下载并安装 · 能力校验指南'))
  const check = button('停用 · 能力校验')
  assert.ok(render().some(n => n.props?.id === check.props['aria-describedby'] && n.children[0] === FEATURE_ZH['features.cascade']))
  await check.props.onClick()
  assert.ok(render().some(n => n.children.includes(FEATURE_ZH['features.restart'])))
  assert.equal(render().filter(n => n.type === 'p' && n.children[0]?.includes('重载后停用')).length, 2)
  assert.ok(button('启用 · 能力校验'))
  await button('启用 · 批量设置推理档位').props.onClick()
  assert.ok(button('停用 · 能力校验'))
  assert.ok(!render().some(n => n.children.includes(FEATURE_ZH['features.restart'])))
  await button('停用 · 备份与恢复').props.onClick()
  assert.ok(render().some(n => n.props?.role === 'alert' && n.children[0] === FEATURE_ZH['features.saveError']))
  assert.ok(!render().some(n => n.children.some(text => typeof text === 'string' && text.includes(FEATURE_ZH['features.saved']))))
  cleanup()
})
