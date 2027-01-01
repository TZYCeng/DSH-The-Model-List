import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFeatureManager } from '../lib/feature-manager.js'
import { GUIDE_ID, GUIDE_PACK, decodeGuide, downloadGuide } from '../lib/feature-pack.js'
import { registerFeatureManagementRoutes } from '../lib/feature-management-routes.js'

const asset = await readFile(new URL('../feature-packs/verification-guide.json', import.meta.url), 'utf8')
const enabled = (manifest, id) => manifest.features.find(item => item.id === id)?.enabled

async function store(t) {
  const path = await mkdtemp(join(tmpdir(), 'model-list-features-'))
  t.after(() => rm(path, { recursive: true, force: true }))
  return join(path, 'features.json')
}

test('changes are serialized and affect live registrations only on reload', async t => {
  const file = await store(t)
  const manager = createFeatureManager({ file })
  await Promise.all([
    manager.change({ id: 'capability-verifier', enabled: false }),
    manager.change({ id: 'official-auxiliary-model', enabled: false }),
  ])
  assert.equal(manager.status().pending, true)
  assert.equal(enabled(manager.manifest(), 'bulk-efforts'), true)
  const reloaded = createFeatureManager({ file })
  assert.equal(reloaded.status().pending, false)
  for (const id of ['bulk-efforts', 'capability-verifier', 'command-mode', 'official-auxiliary-model']) assert.equal(enabled(reloaded.manifest(), id), false)
  await assert.rejects(reloaded.change({ id: 'model-catalog', enabled: false }))
  await assert.rejects(reloaded.uninstall({ id: 'response-compat' }))
  const responseOff = await reloaded.change({ id: 'response-compat', enabled: false })
  assert.equal(enabled(responseOff, 'response-compat'), false)
  assert.equal(enabled(createFeatureManager({ file }).manifest(), 'response-compat'), false)
  assert.equal(responseOff.pending, false, 'response compatibility can change without a reload')
  assert.equal((await reloaded.change({ id: 'bulk-efforts', enabled: true })).pending, true)
  assert.equal(enabled(reloaded.status(), 'capability-verifier'), true)
})

test('retired choices are ignored on load without resetting or rewriting other preferences', async t => {
  const file = await store(t)
  const previous = JSON.stringify({ schema: 1, selected: ['model-catalog', 'backup', 'command-mode'] })
  await writeFile(file, previous)
  const manager = createFeatureManager({ file })
  assert.equal(manager.status().pending, false)
  assert.equal(enabled(manager.manifest(), 'backup'), undefined)
  assert.equal(enabled(manager.manifest(), 'command-mode'), false)
  assert.equal(enabled(manager.manifest(), 'capability-verifier'), false)
  assert.equal(enabled(manager.manifest(), 'response-compat'), true, 'upgrading a legacy selection retains compatibility')
  assert.equal(await readFile(file, 'utf8'), previous)
  await assert.rejects(manager.change({ id: 'subagent-descriptions', enabled: true }), { code: 'feature-unavailable' })
  await manager.change({ id: 'official-auxiliary-model', enabled: true })
  const stored = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(Object.hasOwn(stored, 'responseEnabled'), false, 'other edits keep automatic relay detection')
  assert.deepEqual(stored.installedPacks, [])
  assert.deepEqual(stored.selected.filter(id => id !== 'response-compat'), ['model-catalog', 'official-auxiliary-model'])
})

test('fixed release asset is verified and can be removed without a Host restart', async t => {
  const file = await store(t)
  let calls = 0
  const download = () => downloadGuide({ fetchImpl: async url => {
    calls++
    assert.equal(String(url), `https://github.com/${GUIDE_PACK.repository}/releases/download/v${GUIDE_PACK.version}/${GUIDE_PACK.asset}`)
    return new Response(asset)
  } })
  const manager = createFeatureManager({ file, download })
  assert.equal(manager.status().guide, null)
  await assert.rejects(manager.install({ id: 'missing-pack' }))
  assert.equal(calls, 0)
  const first = await manager.install({ id: GUIDE_ID })
  assert.ok(first.guide.every(item => item.zh.title && item.en.title))
  assert.equal(first.pending, false)
  await manager.install({ id: GUIDE_ID })
  assert.equal(calls, 1)
  const next = createFeatureManager({ file })
  assert.deepEqual(next.status().guide, first.guide)
  await next.change({ id: GUIDE_ID, enabled: false })
  const paused = createFeatureManager({ file, download })
  assert.deepEqual(paused.status().guide, first.guide)
  assert.equal(paused.status().guideEnabled, false)
  assert.equal((await paused.change({ id: GUIDE_ID, enabled: true })).guideEnabled, true)
  assert.equal(calls, 1, 'toggling a local guide never downloads it again')
  await paused.uninstall({ id: GUIDE_ID })
  assert.equal(createFeatureManager({ file }).status().guide, null)
  assert.deepEqual((await paused.install({ id: GUIDE_ID })).guide, first.guide)
  assert.equal(calls, 2)
})

test('invalid downloaded data does not replace settings; unreadable files stay intact', async t => {
  const file = await store(t)
  const manager = createFeatureManager({ file, download: async () => asset + '!' })
  assert.ok(decodeGuide(asset))
  await assert.rejects(manager.install({ id: GUIDE_ID }))
  assert.equal(manager.status().guide, null)
  await writeFile(file, '{')
  const closed = createFeatureManager({ file })
  assert.equal(closed.status().writable, false)
  await assert.rejects(closed.change({ id: 'command-mode', enabled: false }))
  assert.equal(await readFile(file, 'utf8'), '{')
})

test('management routes expose only validated changes and the fixed guide', async t => {
  const file = await store(t)
  const manager = createFeatureManager({ file, download: async () => asset })
  const routes = new Map()
  registerFeatureManagementRoutes({ manager, scope: { effect: start => start() },
    connection: { fetch: { register(route) { routes.set(route.path.split('/').pop(), route) } } },
  })
  const call = async (key, payload) => routes.get(key).fetch(new Request('https://example.invalid/', payload ? {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  } : {}))
  assert.equal((await (await call('manage')).json()).value.pending, false)
  assert.equal((await call('change', { id: 'model-catalog', enabled: false })).status, 400)
  assert.equal((await call('install', { id: 'unlisted' })).status, 400)
  assert.equal((await call('change', { id: 'command-mode', enabled: true })).status, 409)
  const change = await call('change', { id: 'official-auxiliary-model', enabled: false })
  assert.equal(change.status, 200)
  assert.equal((await change.json()).value.pending, true)
  assert.equal((await call('install', { id: GUIDE_ID })).status, 200)
  assert.equal((await call('uninstall', { id: GUIDE_ID })).status, 200)
  for (const id of ['model-catalog', 'response-compat', 'unlisted']) {
    assert.equal((await call('uninstall', { id })).status, 400)
  }
  const row = async (action, id) => (await (await call(action, { id })).json()).value.features.find(item => item.id === id)
  assert.equal((await row('uninstall', 'command-mode')).installed, false)
  assert.equal((await row('install', 'command-mode')).installed, true)
})

test('release download follows the asset host and validates the exact release content', async () => {
  const visited = []
  const cdn = 'https://release-assets.githubusercontent.com/verification-guide.json'
  const result = await downloadGuide({ fetchImpl: async url => {
    visited.push(String(url))
    return visited.length === 1 ? Response.redirect(cdn, 302) : new Response(asset)
  } })
  assert.equal(result, asset)
  assert.equal(visited.length, 2)
  assert.equal(visited[1], cdn)
  await assert.rejects(downloadGuide({ fetchImpl: async () => new Response(asset + ' ') }))
})
