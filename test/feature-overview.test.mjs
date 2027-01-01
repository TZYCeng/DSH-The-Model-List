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
  assert.throws(() => changeFeatureSelection(all, 'bulk-efforts', null))
  assert.throws(() => changeFeatureSelection(all, 'backup', true))
  assert.deepEqual(normalizeFeatureSelection(['bulk-efforts', 'bulk-efforts', 'unknown-feature']), all)
})

test('manifest keeps sources distinct and ignores invalid and duplicate entries', () => {
  const { features } = createFeatureManifest()
  const groups = groupFeatures([...features, null, { id: '   ' }, features[0]])
  assert.equal([...groups.values()].flat().length, features.length)
  assert.ok(groups.get('models').some(item => item.id === 'official-auxiliary-model' && item.source === 'official' && item.enabled))
  assert.ok(groups.get('models').some(item => item.id === 'capability-verifier' && item.source === 'bundled'))
  assert.deepEqual([...groups.keys()], ['models', 'agent-tools'])
  assert.deepEqual(groups.get('agent-tools').map(item => item.id), ['subagent-descriptions', 'command-mode'])
  assert.deepEqual(normalizeFeatureManifest({}), [])
})

test('older Hosts cannot reintroduce the retired module; unfamiliar modules remain visible', () => {
  const groups = groupFeatures({ features: [
    { id: 'backup', group: 'operations' },
    { id: 'bulk-efforts', group: 'verification', enabled: false },
    { id: 'new-tool', group: 'extensions' },
  ] })
  assert.deepEqual([...groups.values()].flat().map(item => item.id), ['bulk-efforts', 'new-tool'])
  assert.equal(groups.get('models')[0].enabled, false)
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
    if (body?.id === 'command-mode') throw new Error('storage unavailable')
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
  assert.deepEqual(render().filter(n => n.type === 'h4').map(n => n.children[0]), ['模型与校验', '代理与命令'])
  const switches = render().filter(n => n.props?.role === 'switch')
  assert.deepEqual(switches.map(n => n.props['aria-label']), ['能力校验', '批量设置推理档位', '默认辅助模型', '子代理模型说明', '命令模式'])
  assert.ok(switches.every(n => n.props['aria-checked'] === true && !n.props.disabled))
  assert.ok(render().some(n => n.type === 'p' && n.children[0].includes('模型目录') && n.children[0].includes('响应兼容')))
  const install = button('下载并安装 · 能力校验指南').props.onClick
  const downloading = install()
  assert.equal(button('能力校验').props.disabled, true)
  await install(); await downloading
  assert.equal(calls.length, 2)
  assert.deepEqual(calls.at(-1), { path: '/features/install', body: { id: 'verification-guide' } })
  assert.ok(render().some(n => n.type === 'summary' && n.children.includes('校验说明')))
  await button('移除 · 能力校验指南').props.onClick()
  assert.deepEqual(calls.at(-1), { path: '/features/change', body: { id: 'verification-guide', enabled: false } })
  assert.ok(button('下载并安装 · 能力校验指南'))
  const check = button('能力校验')
  assert.ok(render().some(n => n.props?.id === check.props['aria-describedby'] && n.children[0] === FEATURE_ZH['features.cascade']))
  await check.props.onClick()
  const status = () => render().find(n => n.props?.role === 'status').children[0]
  assert.ok(status().includes(FEATURE_ZH['features.pending']))
  assert.equal(render().filter(n => n.type === 'p' && n.children[0]?.includes('重载后停用')).length, 2)
  assert.equal(button('能力校验').props['aria-checked'], false)
  const bulk = button('批量设置推理档位')
  assert.equal(bulk.props['aria-checked'], false)
  assert.ok(render().some(n => n.props?.id === bulk.props['aria-describedby'] && n.children[0].includes(FEATURE_ZH['features.requires'])))
  await bulk.props.onClick()
  assert.equal(button('能力校验').props['aria-checked'], true)
  assert.equal(status(), FEATURE_ZH['features.saved'])
  await button('命令模式').props.onClick()
  assert.equal(button('命令模式').props['aria-checked'], true)
  assert.ok(render().some(n => n.props?.role === 'alert' && n.children[0] === FEATURE_ZH['features.saveError']))
  assert.ok(!render().some(n => n.children.some(text => typeof text === 'string' && text.includes(FEATURE_ZH['features.saved']))))
  cleanup()
})
