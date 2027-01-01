import assert from 'node:assert/strict'
import test from 'node:test'
import { createFeatureRegistry } from '../lib/feature-registry.js'
import { DEFAULT_FEATURE_IDS, createFeatureManifest, normalizeFeatureSelection } from '../lib/feature-catalog.js'
import { createAuxiliarySlot, resolveCheckerSelection } from '../lib/auxiliary-model.js'
import { createExtensionCatalog, githubReleaseAssetUrl, validateExtensionManifest } from '../lib/github-extensions.js'
import { createHash } from 'node:crypto'

test('feature registry activates dependencies and disposes in reverse order', async () => {
  const events = []
  const registry = createFeatureRegistry()
  registry.register({ id: 'core-pack', group: 'core', activate: () => { events.push('core:on'); return () => events.push('core:off') } })
  registry.register({ id: 'extra-pack', group: 'models', requires: ['core-pack'], activate: () => { events.push('extra:on'); return () => events.push('extra:off') } })
  await registry.activate('extra-pack')
  assert.deepEqual(registry.active(), ['core-pack', 'extra-pack'])
  await registry.dispose()
  assert.deepEqual(events, ['core:on', 'extra:on', 'extra:off', 'core:off'])
})

test('feature registry rejects duplicate ids and dependency cycles', async () => {
  const registry = createFeatureRegistry()
  registry.register({ id: 'one', group: 'core' })
  assert.throws(() => registry.register({ id: 'one', group: 'core' }), /already registered/)
  registry.register({ id: 'two', group: 'core', requires: ['three'] })
  registry.register({ id: 'three', group: 'core', requires: ['two'] })
  await assert.rejects(registry.activate('two'), /dependency cycle/)
})

test('default feature manifest keeps core enabled and normalizes unknown selections', () => {
  assert.ok(DEFAULT_FEATURE_IDS.includes('official-auxiliary-model'))
  assert.ok(!DEFAULT_FEATURE_IDS.includes('backup'))
  assert.deepEqual(normalizeFeatureSelection(['model-catalog', 'backup', 'command-mode']), ['model-catalog', 'command-mode'])
  const defaults = createFeatureManifest().features
  assert.deepEqual(DEFAULT_FEATURE_IDS, ['model-catalog', 'capability-verifier', 'bulk-efforts', 'official-auxiliary-model', 'response-compat'])
  const optional = ['family-picker', 'subagent-descriptions', 'command-mode', 'advisor-mode', 'native-media']
  assert.deepEqual(defaults.filter(item => item.source === 'pack').map(item => item.id), optional)
  assert.deepEqual(defaults.filter(item => item.installed).map(item => item.id), DEFAULT_FEATURE_IDS)
  assert.deepEqual(defaults.filter(item => item.enabled).map(item => item.id), DEFAULT_FEATURE_IDS)
  assert.deepEqual(defaults.filter(item => !item.defaultEnabled).map(item => item.id), optional)
  assert.deepEqual(normalizeFeatureSelection(['official-auxiliary-model', 'missing']), ['model-catalog', 'official-auxiliary-model'])
  const manifest = createFeatureManifest(['model-catalog'])
  assert.equal(manifest.apiVersion, 1)
  assert.equal(manifest.features.find(item => item.id === 'model-catalog').enabled, true)
  assert.equal(manifest.features.find(item => item.id === 'capability-verifier').enabled, false)
})

test('auxiliary selection falls back to the primary route when the official package is absent', async () => {
  const slot = createAuxiliarySlot({}, { importer: async () => { throw new Error('missing optional package') } })
  const selected = await resolveCheckerSelection({ source: 'auxiliary' }, { slot, primary: { provider: 'local', model: 'checker' } })
  assert.deepEqual(selected, { provider: 'local', model: 'checker' })
})

test('auxiliary selection preserves the official configure callback', async () => {
  const configure = () => ({ reasoningEffort: 'low' })
  const slot = createAuxiliarySlot({}, { importer: async () => ({ AuxiliaryModel: { bindSlot: () => ({ resolve: async () => ({ route: { provider: 'official', model: 'helper' }, configure }) }) } }) })
  const selected = await resolveCheckerSelection({ source: 'auxiliary' }, { slot, primary: { provider: 'local', model: 'primary' } })
  assert.deepEqual(selected.route ?? { provider: selected.provider, model: selected.model }, { provider: 'official', model: 'helper' })
  assert.equal(selected.configure, configure)
})

test('GitHub extension catalog validates fixed release assets and checksums', async () => {
  const body = new TextEncoder().encode('bundle')
  const sha256 = createHash('sha256').update(body).digest('hex')
  const manifest = validateExtensionManifest({ id: 'checker-pack', version: '1.2.3', repository: 'owner/repo', asset: 'checker.tgz', sha256, coreApi: 1, engines: { dsh: '>=0.4.0' } })
  assert.equal(githubReleaseAssetUrl(manifest), 'https://github.com/owner/repo/releases/download/v1.2.3/checker.tgz')
  const catalog = createExtensionCatalog({ fetchImpl: async url => {
    assert.match(String(url), /github\.com/)
    return { ok: true, status: 200, headers: { get: () => String(body.byteLength) }, arrayBuffer: async () => body }
  } })
  const downloaded = await catalog.download(manifest)
  assert.equal(downloaded.sha256, sha256)
  await assert.rejects(catalog.download({ ...manifest, sha256: '0'.repeat(64) }), /checksum mismatch/)
})
