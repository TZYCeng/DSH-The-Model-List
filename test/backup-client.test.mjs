import test from 'node:test'
import assert from 'node:assert/strict'

// Exercise the actual component with an isolated hooks renderer, not a preview
// page or the generated bundle. No installed React, browser, or host is needed.
function harness(t) {
  const state = [], calls = [], restores = []
  let slot = 0
  const react = {
    Fragment: 'fragment',
    createElement(type, props, ...children) { return { type, props: props ?? {}, children: children.flat(Infinity) } },
    useState(initial) {
      const index = slot++
      if (!(index in state)) state[index] = initial
      return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value }]
    },
    useRef(value) { return this.useState({ current: value })[0] },
    useEffect() {},
  }
  const old = { require: globalThis.require, fetch: globalThis.fetch }
  t.after(() => { globalThis.fetch = old.fetch; if (old.require === undefined) delete globalThis.require; else globalThis.require = old.require })
  globalThis.require = name => { assert.equal(name, 'react'); return react }
  const file = { name: 'backup.csv', timestamp: '20261129-070305-200', count: 4 }
  globalThis.fetch = async (url, init) => {
    assert.equal(url, '/api/dsh-the-model-list/backups')
    const body = init.body ? JSON.parse(init.body) : { action: 'list' }
    calls.push(body)
    const value = { list: { files: [file] }, create: { file, configured: 3, skipped: 1 },
      preview: { token: 'test-token', count: 1, totals: { add: 1, update: 0, manual: 0, visibility: 0, unchanged: 0 },
        changes: [{ provider: 'p', model: 'a', add: true, before: null, after: { input: ['text'] } }], skipped: [] },
      restore: { applied: 1, skipped: 0, failures: [{ provider: 'p', model: 'x', code: 'conflict' }], safety: { ...file, automatic: true } },
    }[body.action]
    assert.ok(value)
    return Response.json({ ok: true, value })
  }
  function *walk(node) {
    if (!node || typeof node !== 'object') return
    yield node
    for (const child of node.children) yield *walk(child)
  }
  return { calls, restores, render(component, zh = false) {
    slot = 0
    const tree = component({ t: () => zh ? '模型 CSV' : 'Models CSV', onRestored: result => restores.push(result) })
    const nodes = [...walk(tree)]
    return { tree, nodes, find: type => nodes.find(node => node.type === type),
      button: label => nodes.find(node => node.type === 'button' && node.children[0] === label) }
  } }
}

test('BackupPanel keeps restoration separate from upload/preview and sends only the confirmed token', async t => {
  const f = harness(t)
  const { BackupPanel, BACKUP_CSS } = await import('../client-src/backup.mjs')
  const render = zh => f.render(BackupPanel, zh)
  assert.match(BACKUP_CSS, /\.mvp_backup/)
  assert.equal(render(true).find('summary').children[0], 'CSV 备份与迁移')
  assert.equal(render().tree.type, 'details')
  assert.equal(f.calls.length, 0)
  const el = { open: true }
  render().tree.props.onToggle({ currentTarget: el, target: el })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(render().find('a').props.download, 'backup.csv')
  assert.equal(render().button('Confirm restore'), undefined)
  await render().button('Preview restore').props.onClick()
  assert.deepEqual(f.calls.at(-1), { action: 'preview', name: 'backup.csv' })
  assert.ok(render().button('Confirm restore'))
  render().button('Close preview').props.onClick()
  assert.equal(render().button('Confirm restore'), undefined)
  const input = { files: [new File(['my CSV'], 'local.csv')], value: 'C:/fakepath/local.csv' }
  render().find('input').props.onChange({ target: input })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(input.value, '')
  assert.deepEqual(f.calls.at(-1), { action: 'preview', csv: 'my CSV' })
  assert.equal(f.restores.length, 0)
  await render().button('Confirm restore').props.onClick()
  assert.deepEqual(f.calls.at(-1), { action: 'restore', token: 'test-token', confirm: true })
  assert.equal(f.restores.length, 1)
  assert.equal(render().button('Confirm restore'), undefined)
  assert.ok(render().nodes.some(node => node.props.role === 'alert' && node.children[0].includes('Incomplete 1')))
  await render().button('Back up').props.onClick()
  assert.equal(f.calls.at(-1).action, 'create')
  assert.ok(render().nodes.some(node => node.props.role === 'status' && node.children[0].includes('Saved 4 models')))
})
