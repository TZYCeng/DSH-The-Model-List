import test from 'node:test'
import assert from 'node:assert/strict'
import { advisorChannel, advisorChange, advisorDraft, installAdvisorPicker } from '../client-src/advisor-picker.mjs'
import { advisorActions, advisorRouteHint, advisorTrigger, DICT } from '../client-src/advisor-ui.mjs'

const off = { mode: 'off', provider: '', model: '', interval: 0, revision: 0 }
const route = { provider: 'a', model: 'one' }
const groups = [{ id: 'a', models: [{ id: 'one' }] }, { id: 'b', models: [{ id: 'two' }] }]
const tool = { ...off, ...route, mode: 'tool', revision: 1 }
const enabled = { ...tool, revision: 0, consent: true }
const next = () => new Promise(resolve => setImmediate(resolve))
const options = 'conversation.input.model.options', pane = 'conversation.input.model.pane'

// Exercise the real registration contract and data flow only. No DOM or renderer.
function host({ both = true, request = () => off } = {}) {
  const slots = new Map(), locales = new Set(), events = new Map()
  const directory = { store: { subscribe() {}, getSnapshot: () => ({ groups }) }, select: assert.fail }
  const sessions = { binding: id => id === 'unbound' ? undefined : {
    session: { getSnapshot: () => ({ subagent: id === 'child' ? {} : null }) },
  } }
  const modelDirectories = { directoryFor: () => directory }
  const scope = {
    sessions, modelDirectories,
    on(name, fn) { events.set(name, fn); return () => events.delete(name) },
    locale: { register(ns) { locales.add(ns); return () => locales.delete(ns) } },
    slots: {
      inject(name, setup) {
        if (name === pane && !both) return () => {}
        const result = setup()
        if (typeof result === 'function') return result
        const disposers = [...result].reverse()
        return () => { for (const remove of disposers) remove() }
      },
      register(spec) { slots.set(spec.name, spec); return () => slots.delete(spec.name) },
    },
  }
  const dispose = installAdvisorPicker({ scope, React: { useSyncExternalStore: assert.fail, createElement: assert.fail }, request })
  return { slots, locales, events, directory, dispose }
}

test('registers a new option and matching pane; installs no fallback on a host without panes', () => {
  const legacy = host({ both: false })
  assert.equal(legacy.slots.size, 0)
  legacy.dispose()
  const { slots, locales, events, dispose } = host()
  assert.equal(slots.size, 2)
  const row = slots.get(options), detail = slots.get(pane)
  assert.equal(row.id, 'the-model-list.advisor')
  assert.equal(row.id, detail.key)
  assert.equal(locales.has(detail.locale), true)
  assert.equal(row.inject('child').resolveAdvisor(), null)
  assert.equal(row.inject('unbound').resolveAdvisor(), null)
  assert.equal(row.inject('root').resolveAdvisor(), detail.inject('root').resolveAdvisor())
  dispose(); dispose()
  assert.equal(slots.size + locales.size + events.size, 0)
  assert.equal(row.inject('root').resolveAdvisor(), null)
})

test('focus-return key and local title match the pane, ArrowRight opens, Escape is left to host, lock prevents opening', () => {
  assert.deepEqual(Object.keys(DICT.zh).sort(), Object.keys(DICT.en).sort())
  for (const dict of [DICT.zh, DICT.en]) {
    const opened = [], args = { key: 'unique', t: key => dict[key], openPane: ref => opened.push(ref) }
    const trigger = advisorTrigger(args)
    assert.equal(trigger.role, 'menuitem')
    assert.equal(trigger['data-model-menu-pane'], args.key)
    let prevented = 0
    const press = key => trigger.onKeyDown({ key, preventDefault() { prevented++ } })
    press('Escape'); press('Tab'); press('ArrowRight')
    trigger.onClick()
    advisorTrigger({ ...args, locked: true }).onClick()
    assert.equal(prevented, 1)
    assert.deepEqual(opened, Array(2).fill({ key: args.key, title: dict.title }))
  }
})

test('missing dependencies fail installation instead of reporting a successful but empty picker', () => {
  assert.throws(() => installAdvisorPicker({ scope: {} }), /dependencies/)
})

test('directory errors, empty lists, missing selections, and a lost draft route each get a distinct hint', () => {
  assert.equal(advisorRouteHint('loading', [], off), 'directoryLoading')
  assert.equal(advisorRouteHint('error', groups, route), 'directoryError')
  assert.equal(advisorRouteHint('ready', [], off), 'noModels')
  assert.equal(advisorRouteHint('ready', groups, { provider: 'a', model: '' }), 'route')
  assert.equal(advisorRouteHint('ready', groups, route), undefined)
  assert.equal(advisorRouteHint('ready', groups.slice(1), route), 'missing')
  assert.equal(advisorRouteHint('ready', groups, { provider: 'a', model: 'two' }), 'missing')
})

test('a running advisor always has exactly one revocation action, even when the draft switches off', () => {
  for (const draft of [tool, { ...tool, mode: 'steps' }, off]) {
    const { quickRevoke, submitLabel } = advisorActions(tool, draft, draft !== tool)
    assert.equal(Number(quickRevoke) + Number(submitLabel === 'revoke'), 1)
  }
  assert.deepEqual(advisorActions(off, off, false), { quickRevoke: false, submitLabel: null })
  assert.deepEqual(advisorActions(off, tool, true), { quickRevoke: false, submitLabel: 'enable' })
})

test('the advisor requires an explicit directory pair and consent for each changed draft', () => {
  assert.deepEqual(advisorChange(off, advisorDraft(off), groups), {})
  const empty = advisorDraft(off, { mode: 'tool' })
  assert.equal(advisorChange(off, empty, groups).error, 'route')
  const chosen = advisorDraft(advisorDraft(empty, { provider: 'a' }), { model: 'one' })
  assert.equal(advisorChange(off, chosen, groups).error, 'consent')
  assert.equal(advisorChange(off, { ...chosen, consent: 1 }, groups).error, 'consent')
  assert.deepEqual(advisorChange(off, { ...chosen, consent: true }, groups).body, enabled)
  assert.equal(advisorChange(off, { ...enabled, provider: 'b' }, groups).error, 'route')
  assert.equal(advisorChange(tool, enabled, groups).error, 'stale')
  const reroute = advisorDraft(enabled, { provider: 'b' })
  assert.equal(reroute.model, '')
  assert.equal(reroute.consent, false)
  assert.equal(advisorDraft(enabled, { mode: 'steps' }).consent, false)
  assert.deepEqual(advisorChange(tool, advisorDraft(tool, { mode: 'off' }), []).body, { ...off, revision: 1 })
})

test('only valid integer intervals can be submitted; defaults and units reset together', () => {
  for (const [mode, min, max, expected] of [['steps', 1, 100, 10], ['time', 30, 3600, 240]]) {
    const draft = advisorDraft(enabled, { mode })
    assert.equal(draft.interval, expected)
    for (const interval of [min, max, String(expected)]) {
      const { body } = advisorChange(off, { ...draft, interval, consent: true }, groups)
      assert.equal(body.interval, Number(interval))
    }
    for (const interval of ['', min - 1, max + 1, 44.5, NaN, Infinity]) {
      assert.equal(advisorChange(off, { ...draft, interval, consent: true }, groups).error, 'range')
    }
    assert.equal(advisorDraft(draft, { mode: 'tool' }).interval, 0)
  }
})

test('reads and writes only the session advisor endpoint, serializes writes, and accepts revocation without a route', async () => {
  const calls = [], hold = Promise.withResolvers()
  const { slots, directory, dispose } = host({ request(path, signal, payload) {
    calls.push({ path, payload })
    if (payload.action === 'get') return off
    return payload.mode === 'off' ? { ...off, revision: 2 } : hold.promise
  } })
  const channel = slots.get(options).inject('root').resolveAdvisor()
  const stop = channel.subscribe(() => {})
  await next()
  assert.equal(channel.getSnapshot().saved.mode, 'off')
  await channel.save({ ...enabled, consent: false })
  directory.store.getSnapshot = () => ({ groups: [] })
  await channel.save(enabled)
  assert.equal(calls.length, 1)
  directory.store.getSnapshot = () => ({ groups })
  const saving = channel.save(enabled)
  await channel.save(enabled)
  assert.equal(channel.getSnapshot().status, 'saving')
  stop()
  const close = channel.subscribe(() => {})
  hold.resolve(tool)
  await saving
  assert.deepEqual(channel.getSnapshot().saved, tool)
  directory.store.getSnapshot = assert.fail
  await channel.save(advisorDraft(tool, { mode: 'off' }))
  assert.equal(channel.getSnapshot().saved.mode, 'off')
  assert.deepEqual(calls, [
    { path: '/advisor', payload: { sessionId: 'root', action: 'get' } },
    { path: '/advisor', payload: { sessionId: 'root', action: 'set', ...enabled } },
    { path: '/advisor', payload: { sessionId: 'root', action: 'set', ...off, revision: 1 } },
  ])
  close(); dispose()
})

test('temporary catalog failure keeps selection, consumes consent and suppresses duplicate writes', async () => {
  let writes = 0
  const channel = advisorChannel({ active: new Set(), available: () => true,
    directory: { store: { getSnapshot: () => ({ groups }) } },
    async request(path, signal, payload) {
      if (payload.action === 'get') return off
      if (++writes === 1) throw { code: 'advisor/catalog' }
      return tool
    } })
  const close = channel.subscribe(() => {})
  await next()
  const draft = { ...enabled }
  const first = channel.save(draft)
  assert.equal(channel.save(draft), undefined)
  assert.equal(await first, 'catalogRetry')
  const state = channel.getSnapshot()
  assert.equal(state.status, 'ready')
  assert.deepEqual(state.saved, off)
  assert.deepEqual(state.retry, { ...draft, consent: false })
  assert.equal(channel.save(state.retry), 'consent')
  assert.equal(channel.save(draft), 'consent')
  assert.equal(writes, 1)
  await channel.save({ ...state.retry, consent: true })
  assert.deepEqual(channel.getSnapshot().saved, tool)
  assert.equal(writes, 2)
  close()
})

test('stale or uncertain replies require a fresh read, never retry writes on their own', async () => {
  for (const [code, expected] of [['advisor/stale', 'stale'], ['advisor/policy', 'policy'], [null, 'unconfirmed']]) {
    let count = 0
    const channel = advisorChannel({ sessionId: 'root', active: new Set(), available: () => true,
      directory: { store: { getSnapshot: () => ({ groups }) } },
      request(path, signal, payload) {
        if (payload.action === 'get') return off
        count++
        if (code) throw { code }
        return off
      } })
    const close = channel.subscribe(() => {})
    await next()
    assert.equal(await channel.save(enabled), expected)
    assert.deepEqual(channel.getSnapshot(), { status: 'error', message: expected })
    await channel.save(enabled)
    await channel.reload()
    assert.equal(channel.getSnapshot().status, 'ready')
    assert.equal(count, 1)
    close()
  }
})

test('reset and disposal supersede pending replies even when transport ignores abort', async () => {
  const calls = []
  const { slots, events, dispose } = host({ request(path, signal) {
    const wait = Promise.withResolvers()
    calls.push({ signal, wait })
    return wait.promise
  } })
  const channel = slots.get(pane).inject('root').resolveAdvisor()
  let changes = 0
  const stop = channel.subscribe(() => changes++)
  events.get('connection/reset')()
  assert.equal(calls[0].signal.aborted, true)
  calls[1].wait.resolve(off)
  calls[0].wait.resolve(tool)
  await next()
  assert.equal(channel.getSnapshot().saved.mode, 'off')
  const saving = channel.save(enabled)
  const before = changes
  dispose()
  assert.equal(calls[2].signal.aborted, true)
  calls[2].wait.resolve(tool)
  await saving
  assert.equal(changes, before)
  assert.equal(channel.getSnapshot().saved, undefined)
  stop()
})
