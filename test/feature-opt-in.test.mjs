import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_FEATURE_IDS, FEATURE_DEFINITIONS } from '../lib/feature-catalog.js'
import { createFeatureManager } from '../lib/feature-manager.js'
import { registerFeatureManagementRoutes } from '../lib/feature-management-routes.js'
import { createOptionalPacks, OPTIONAL_IDS, packDigest } from '../lib/optional-packs.js'
import { readPackFile } from '../client-src/feature-overview.mjs'

const get = (manifest, id) => manifest.features.find(row => row.id === id)
const list = manifest => manifest.features.filter(row => row.installed).map(row => row.id)
const artifact = id => readFile(new URL(`../dist/feature-packs/${id}-3.5.0.json`, import.meta.url), 'utf8')

async function sandbox(t) {
  const dir = await mkdtemp(join(tmpdir(), 'tml-opt-in-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'features.json')
  const boot = () => createFeatureManager({ file, packs: createOptionalPacks({ file, fetchImpl: () => assert.fail('unexpected network') }) })
  return { file, boot }
}

test('fresh, configured and pre-split selections cannot authorize standalone modules', async t => {
  const { file, boot } = await sandbox(t)
  assert.deepEqual([...OPTIONAL_IDS].sort(), FEATURE_DEFINITIONS.filter(item => item.source === 'pack').map(item => item.id).sort())
  assert.deepEqual(list(boot().manifest()), DEFAULT_FEATURE_IDS)
  const selected = [...DEFAULT_FEATURE_IDS, ...OPTIONAL_IDS]
  const configured = createFeatureManager({ file, selected })
  assert.deepEqual(list(configured.status()), DEFAULT_FEATURE_IDS)
  await writeFile(file, JSON.stringify({ schema: 1, selected, familyInstalled: true, responseEnabled: false }))
  const upgraded = boot()
  assert.deepEqual(list(upgraded.status()), DEFAULT_FEATURE_IDS)
  for (const id of OPTIONAL_IDS) {
    assert.equal(upgraded.host(id), null)
    assert.equal(upgraded.client(id), null)
    await assert.rejects(upgraded.change({ id, enabled: true }), { code: 'feature-unavailable' })
  }
  await upgraded.change({ id: 'official-auxiliary-model', enabled: false })
  assert.equal(get(boot().status(), 'response-compat').enabled, false)
  assert.deepEqual(list(boot().manifest()), DEFAULT_FEATURE_IDS)
})

for (const id of OPTIONAL_IDS) test(`module cycle with built standalone artifact: ${id}`, async t => {
  const { boot } = await sandbox(t)
  const content = await artifact(id)
  const previous = boot()
  const live = id === 'family-picker'
  await assert.rejects(previous.install({ id }, { content: content + ' ' }))
  assert.equal(get(previous.status(), id).installed, false)
  const state = await previous.install({ id }, { content })
  assert.equal(get(state, id).enabled, true)
  assert.equal(get(state, id).pending, !live)
  assert.equal(previous.isEnabled(id), live)
  assert.equal(previous.host(id), null)
  const armed = boot()
  assert.equal(armed.isEnabled(id), true)
  assert.equal(get(armed.status(), id).pending, false)
  assert.equal(get(armed.status(), id).digest, packDigest(id))
  const entry = { 'advisor-mode': 'registerAdvisor', 'native-media': 'registerNativeMedia',
    'subagent-descriptions': 'registerSubagentDescriptionsRoute', 'command-mode': 'registerCommandModeRoute' }[id]
  if (entry) assert.equal(typeof armed.host(id)?.[entry], 'function')
  if (id === 'native-media') assert.equal(armed.client(id), null)
  else assert.equal(typeof armed.client(id), 'string')
  let disabled = 0
  const dispose = armed.onDisable(id, () => { disabled++ })
  await armed.change({ id, enabled: false })
  assert.equal(disabled, 1)
  assert.equal(armed.client(id), null)
  assert.equal(armed.host(id), null)
  assert.equal(get(boot().status(), id).installed, true)
  assert.equal(get(boot().status(), id).enabled, false)
  await armed.change({ id, enabled: true })
  assert.equal(armed.isEnabled(id), true)
  await armed.uninstall({ id })
  assert.equal(disabled, 2)
  dispose()
  assert.deepEqual(list(boot().manifest()), DEFAULT_FEATURE_IDS)
  assert.equal(armed.client(id), null)
  assert.equal(armed.host(id), null)
  await assert.rejects(armed.change({ id, enabled: true }))
})

test('only matching bytes can leave the file picker and only active modules are served', async t => {
  const { boot } = await sandbox(t)
  const id = 'family-picker', digest = packDigest(id)
  const blob = new Blob([await artifact(id)])
  await assert.rejects(readPackFile(blob, packDigest('advisor-mode')))
  await assert.rejects(readPackFile({ size: 2 ** 22 }, digest))
  const content = await readPackFile(blob, digest)
  const manager = boot()
  const routes = new Map()
  registerFeatureManagementRoutes({ manager, scope: { effect: setup => setup() }, connection: {
    fetch: { register: route => routes.set(route.path.split('/features/').pop(), route) },
  } })
  const call = (name, payload, version = '') => routes.get(name).fetch(new Request(`https://example.invalid/?v=${version}`,
    payload ? { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(payload) } : {}))
  for (const headers of [{ 'content-type': 'text/plain' }, { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }]) {
    const result = await routes.get('install').fetch(new Request('https://example.invalid/', {
      method: 'POST', headers, body: JSON.stringify({ id, content }),
    }))
    assert.equal(result.status, 403)
    assert.equal(get(manager.status(), id).installed, false)
  }
  const client = `client/${id}.mjs`
  assert.equal((await call(client, null, digest)).status, 404)
  assert.equal((await call('install', { id, path: 'local' })).status, 400)
  assert.equal((await call('install', { id, content: content + ' ' })).status, 502)
  assert.equal((await call('install', { id, content })).status, 200)
  assert.equal((await call(client, null, 'stale')).status, 404)
  const loaded = await call(client, null, digest)
  assert.equal(loaded.status, 200)
  assert.match(loaded.headers.get('content-type'), /^text\/javascript/)
  assert.equal(loaded.headers.get('cache-control'), 'no-store')
  await manager.change({ id, enabled: false })
  assert.equal((await call(client, null, digest)).status, 404)
  assert.equal((await call('install', { id: 'capability-verifier', content })).status, 400)
})
