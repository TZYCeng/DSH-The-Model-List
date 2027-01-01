import assert from 'node:assert/strict'
import test from 'node:test'

const tick = () => new Promise(setImmediate)
let fixture = 0

async function harness(t) {
  const state = [], refs = [], effects = [], downloads = []
  let cursor, refCursor, epoch = 0
  const React = {
    Fragment: 'fragment',
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState(initial) {
      const slot = cursor++
      if (!(slot in state)) state[slot] = initial
      return [state[slot], next => { state[slot] = next }]
    },
    useRef(initial) { return refs[refCursor++] ??= { current: initial } },
    useEffect(effect) { if (!effects.length) effects.push(effect()) },
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'require')
  Object.defineProperty(globalThis, 'require', { configurable: true, value(name) { assert.equal(name, 'react'); return React } })
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'require', previous); else delete globalThis.require })
  const { ModelCsvExport } = await import(`../client-src/model-export.mjs?fixture=${++fixture}`)
  const listeners = new Set()
  const catalog = { getSnapshot: () => ({ epoch }), subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) } }
  const anchor = { click() { downloads.push({ href: this.href, name: this.download }) }, removeAttribute(name) { delete this[name] } }
  function render() {
    cursor = refCursor = 0
    const tree = ModelCsvExport({ catalog, epoch, t: (key, values) => values ? `${key}: ${values.message}` : key })
    tree.children.find(node => node?.type === 'a').props.ref.current = anchor
    return {
      button: tree.children.find(node => node?.type === 'button'),
      status: tree.children.find(node => node?.props.role === 'status'),
      alert: tree.children.find(node => node?.props.role === 'alert'),
    }
  }
  const unmount = () => effects[0]?.()
  t.after(unmount)
  return { render, unmount, downloads, listeners, reset() { epoch++; for (const fn of listeners) fn() } }
}

test('model export only fetches the catalog CSV and reports pending and failure states', async t => {
  const ui = await harness(t)
  const reply = Promise.withResolvers()
  const calls = []
  t.mock.method(globalThis, 'fetch', (url, init) => { calls.push({ url, init }); return reply.promise })
  const { button } = ui.render()
  button.props.onClick(); button.props.onClick()
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/export\?type=models$/)
  assert.equal(calls[0].init.credentials, 'same-origin')
  assert.deepEqual(calls[0].init.headers, { accept: 'text/csv' })
  assert.equal(calls[0].init.cache, 'no-store')
  assert.equal(ui.render().button.props.disabled, true)
  assert.deepEqual(ui.render().status.children, ['export.preparing'])
  reply.resolve(Response.json({ error: { message: 'catalog unreadable' } }, { status: 500 }))
  await tick()
  assert.equal(ui.render().button.props.disabled, false)
  assert.match(ui.render().alert.children[0], /HTTP 500: catalog unreadable/)
  assert.deepEqual(ui.downloads, [])
  assert.equal(ui.listeners.size, 0)
})

test('a non-CSV response never downloads and the same button can retry directly', async t => {
  const ui = await harness(t)
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url)
    return calls.length === 1 ? Response.json({}) : new Response('provider,model\r\np,m\r\n', {
      headers: { 'content-type': 'text/csv' },
    })
  })
  t.mock.method(URL, 'createObjectURL', () => 'blob:catalog')
  const timer = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => ms === 1000 ? 0 : timer(fn, ms, ...args))
  ui.render().button.props.onClick()
  await tick()
  assert.deepEqual(ui.downloads, [])
  assert.match(ui.render().alert.children[0], /Expected a CSV response/)
  assert.equal(ui.render().button.props.disabled, false)
  ui.render().button.props.onClick()
  await tick()
  assert.equal(ui.render().alert, undefined)
  assert.equal(calls.length, 2)
  assert.match(calls[0], /\/export\?type=models$/)
  assert.equal(calls[1], calls[0])
  assert.deepEqual(ui.downloads, [{ href: 'blob:catalog', name: 'the-model-list-models.csv' }])
  assert.equal(ui.listeners.size, 0)
})

test('a successful model CSV uses the response filename and releases the anchor URL', async t => {
  const ui = await harness(t)
  const deferred = []
  const timer = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    if (ms === 1000) { deferred.push(fn); return 0 }
    return timer(fn, ms, ...args)
  })
  t.mock.method(globalThis, 'fetch', async () => new Response('provider,model\np,m\n', {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="models-2026.csv"' },
  }))
  t.mock.method(URL, 'createObjectURL', () => 'blob:models')
  const revoked = []
  t.mock.method(URL, 'revokeObjectURL', href => revoked.push(href))
  ui.render().button.props.onClick()
  await tick()
  assert.deepEqual(ui.downloads, [{ href: 'blob:models', name: 'models-2026.csv' }])
  assert.equal(ui.render().button.props.disabled, false)
  assert.equal(ui.listeners.size, 0)
  deferred.forEach(fn => fn())
  assert.deepEqual(revoked, ['blob:models'])
})

for (const reason of ['timeout', 'unmount', 'reset']) test(`model CSV export handles ${reason} even if a body arrives late`, async t => {
  const ui = await harness(t)
  const started = Promise.withResolvers(), late = Promise.withResolvers()
  let signal, deadline, calls = 0
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    calls++; signal = init.signal
    return { ok: true, headers: new Headers({ 'content-type': 'text/csv' }), blob() { started.resolve(); return late.promise } }
  })
  const timer = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    if (ms === 120_000) { deadline = fn; return 0 }
    return timer(fn, ms, ...args)
  })
  t.mock.method(URL, 'createObjectURL', () => assert.fail('an obsolete blob must not reach the download'))
  const old = ui.render().button.props.onClick
  old(); old(); await started.promise
  assert.equal(calls, 1)
  if (reason === 'timeout') deadline()
  else if (reason === 'unmount') ui.unmount()
  else { ui.reset(); old(); assert.equal(calls, 1) }
  await tick()
  assert.equal(signal.aborted, true)
  assert.equal(ui.listeners.size, 0)
  if (reason !== 'unmount') assert.equal(ui.render().button.props.disabled, false)
  if (reason === 'timeout') assert.match(ui.render().alert.children[0], /CSV download timed out/)
  late.resolve(new Blob(['ignored']))
  await tick()
  assert.deepEqual(ui.downloads, [])
})
