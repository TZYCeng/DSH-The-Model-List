import './setup.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as settle } from 'node:timers/promises'
import { createFeatureManager } from '../lib/feature-manager.js'
import { connectResponseControl } from '../lib/response-control.js'
import { apply as applyResponse } from '../response-host.js'
import { profileDataFile } from '../lib/profile-store.js'

const response = 'response-compat'
const relay = 'dsh-cc-relay'
const row = (manager, id = response) => manager.status().features.find(item => item.id === id)

async function store(t) {
  const dir = await mkdtemp(join(tmpdir(), 'model-modules-'))
  t.after(() => rm(dir, { force: true, recursive: true }))
  return join(dir, 'features.json')
}

function host(t, inventory) {
  const handlers = new Map()
  const state = { inventory }
  const ctx = {
    on(name, listener) { handlers.set(name, listener) },
    effect(setup) { t.after(setup()) },
    inject(_services, callback) { callback(ctx) },
    get(name) {
      return name === 'pluginManager' && state.inventory ? { listBundles: args => state.inventory(args) } : undefined
    },
    fire: (event, ...args) => handlers.get(event)(...args),
    state,
  }
  return ctx
}

test('built-ins: disabled versus removed, dependent removal and prerequisite installation survive reload', async t => {
  const file = await store(t)
  const manager = createFeatureManager({ file })
  const verifier = 'capability-verifier'
  const bulk = 'bulk-efforts'
  const running = manager.manifest()
  await manager.change({ id: verifier, enabled: false })
  assert.equal(row(manager, bulk).installed, true)
  assert.equal(row(manager, bulk).enabled, false)
  assert.equal(row(manager, verifier).pending, true)
  assert.equal(running.features.find(item => item.id === verifier).enabled, true)
  await manager.change({ id: bulk, enabled: true })
  assert.equal(row(manager, verifier).enabled, true)
  await manager.uninstall({ id: verifier })
  const restored = createFeatureManager({ file })
  assert.equal(restored.status().pending, false)
  for (const id of [verifier, bulk]) {
    assert.equal(row(restored, id).installed, false)
    assert.equal(row(restored, id).enabled, false)
    await assert.rejects(restored.change({ id, enabled: true }))
  }
  await restored.install({ id: bulk })
  const reinstalled = createFeatureManager({ file })
  for (const id of [verifier, bulk]) {
    assert.equal(row(reinstalled, id).installed, true)
    assert.equal(row(reinstalled, id).enabled, true)
  }
  for (const id of ['model-catalog', response]) {
    assert.equal(row(restored, id).removable, false)
    await assert.rejects(restored.install({ id }))
    await assert.rejects(restored.uninstall({ id }))
  }
  await assert.rejects(restored.change({ id: 'model-catalog', enabled: false }))
})

test('legacy selections keep the independent response default; an explicit off survives other writes', async t => {
  const file = await store(t)
  await writeFile(file, JSON.stringify({ schema: 1, selected: ['model-catalog'], guide: null }))
  const manager = createFeatureManager({ file })
  const running = manager.manifest()
  assert.equal(row(manager).enabled, true)
  await manager.change({ id: response, enabled: false })
  assert.equal(running.features.find(item => item.id === response).enabled, false)
  assert.equal(manager.status().pending, false)
  await Promise.all([manager.install({ id: 'command-mode' }), manager.uninstall({ id: 'subagent-descriptions' })])
  const restored = createFeatureManager({ file })
  assert.equal(row(restored).enabled, false)
  assert.equal(row(restored, 'command-mode').enabled, true)
  assert.equal(row(restored, 'subagent-descriptions').installed, false)
})

test('inventory exact match ignores enabled, handles failed and stale queries, and never writes a conflict as a preference', async t => {
  const file = await store(t)
  const ctx = host(t, async ({ names }) => {
    assert.deepEqual(names, [relay])
    return { rows: [{ name: relay, installed: true, enabled: false }] }
  })
  connectResponseControl(ctx, file, { processing: true })
  const manager = createFeatureManager({ file, ctx: host(t) })
  await settle()
  assert.equal(row(manager).blockedReason, relay)
  assert.equal(row(manager).locked, true)
  assert.equal(row(manager).enabled, false)
  await assert.rejects(manager.change({ id: response, enabled: true }))
  await manager.change({ id: 'command-mode', enabled: false })
  assert.equal(row(createFeatureManager({ file })).enabled, true)
  ctx.state.inventory = async () => { throw new Error('inventory unavailable') }
  ctx.fire('app-boot/config-reload')
  await settle()
  assert.equal(row(manager).blockedReason, 'relay-status-unknown')
  let stale
  ctx.state.inventory = () => new Promise(resolve => { stale = resolve })
  ctx.fire('plugin-manager/changed')
  ctx.state.inventory = async () => ({ rows: [{ name: relay + '-extra', installed: true }, { name: relay, installed: false }] })
  ctx.fire('app-boot/config-reload')
  await settle()
  stale({ rows: [{ name: relay, installed: true }] })
  await settle()
  assert.equal(row(manager).enabled, true)
  assert.equal(row(manager).locked, false)
  await manager.change({ id: response, enabled: false })
  ctx.state.inventory = async () => ({ rows: [{ name: relay, installed: true }] })
  ctx.fire('plugin-manager/changed')
  await settle()
  ctx.state.inventory = async () => ({ rows: [] })
  ctx.fire('plugin-manager/changed')
  await settle()
  assert.equal(row(manager).enabled, false)
  assert.equal(row(manager).locked, false)
})

test('response-only startup reads stored off; attaching the manager later changes the active control immediately', async t => {
  const file = await store(t)
  await createFeatureManager({ file }).change({ id: response, enabled: false })
  const control = connectResponseControl(host(t), file, { processing: true })
  await control.refresh()
  assert.equal(control.enabled(), false)
  const manager = createFeatureManager({ file, ctx: host(t) })
  await manager.change({ id: response, enabled: true })
  assert.equal(control.enabled(), true)
  const unrelated = connectResponseControl(host(t), await store(t), { processing: true })
  await manager.change({ id: response, enabled: false })
  assert.equal(control.enabled(), false)
  assert.equal(unrelated.enabled(), true)
})

test('manage retry recovers inventory, keeps live streams enabled during reads and detects a missing response entry', async t => {
  const file = await store(t)
  const manager = createFeatureManager({ file, ctx: host(t) })
  await manager.refresh()
  assert.equal(row(manager).blockedReason, 'response-disabled')
  await assert.rejects(manager.change({ id: response, enabled: true }))
  const ctx = host(t, async () => { throw new Error('inventory unavailable') })
  const handler = connectResponseControl(ctx, file, { processing: true })
  await manager.refresh()
  assert.equal(row(manager).blockedReason, 'relay-status-unknown')
  ctx.state.inventory = async () => ({ rows: [] })
  await manager.refresh()
  assert.equal(handler.enabled(), true)
  let finish
  ctx.state.inventory = () => new Promise(resolve => { finish = resolve })
  const refresh = manager.refresh()
  assert.equal(handler.enabled(), true)
  finish({ rows: [{ name: relay, installed: true }] })
  await refresh
  assert.equal(handler.enabled(), false)
})

test('late optional service injection catches an installed relay and a timed-out inventory remains locked', async t => {
  const file = await store(t)
  const ctx = host(t)
  let serviceReady
  ctx.inject = ([service], ready) => {
    assert.equal(service, 'pluginManager')
    serviceReady = ready
  }
  const handler = connectResponseControl(ctx, file, { processing: true })
  await handler.refresh()
  assert.equal(handler.enabled(), true)
  ctx.state.inventory = async () => ({ rows: [{ name: relay, installed: true }] })
  serviceReady()
  assert.equal(handler.enabled(), false)
  await handler.refresh()
  assert.equal(handler.blockedReason(), relay)
  ctx.state.inventory = () => new Promise(() => {})
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const check = handler.refresh()
  t.mock.timers.tick(3000)
  await check
  assert.equal(handler.blockedReason(), 'relay-status-unknown')
})

test('response stream middleware bypasses normalization during conflicts and observes runtime toggles', async t => {
  const inventory = async () => ({ rows: [] })
  const ctx = host(t, inventory)
  const file = profileDataFile('features.json', { importLegacy: false })
  const manager = createFeatureManager({ ctx: host(t, inventory), file })
  applyResponse(ctx, {})
  await settle()
  const stream = (async function* () {})()
  const run = () => ctx.fire('llm/stream', {}, () => stream)
  await manager.change({ id: response, enabled: false })
  assert.equal(run(), stream)
  await manager.change({ id: response, enabled: true })
  assert.notEqual(run(), stream)
  ctx.state.inventory = async () => ({ rows: [{ name: relay, installed: true, enabled: false }] })
  ctx.fire('plugin-manager/changed')
  await settle()
  assert.equal(run(), stream)
  assert.equal(row(manager).blockedReason, relay)
  ctx.state.inventory = inventory
  ctx.fire('app-boot/config-reload')
  await settle()
  assert.notEqual(run(), stream)
})
