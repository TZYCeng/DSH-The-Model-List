import test from 'node:test'
import assert from 'node:assert/strict'
import { readOurFreeModelRoutes } from '../lib/provider-identity.js'
import { readProviderProfiles } from '../lib/provider-probe.js'
import { createCapabilityVerifier } from '../lib/check-catalog.js'
import { describeCatalog } from '../lib/model-info.js'
import { writeCapabilities } from '../lib/provider-write.js'
import { checkerRoutesOf, checkerScopeOf } from '../client-src/pure.mjs'

function topology() {
  const adapter = {}
  const lookalike = {}
  const entries = [
    { options: { id: 'custom-patch', name: 'dsh-our-free-model' } },
    { options: { id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai' } },
  ]
  const configEditor = { entries: () => entries }
  const providers = new Map([
    ['custom-route', { adapter }], ['dynamic-route', { adapter }], ['our-free-model-region', { adapter: lookalike }],
  ])
  const directory = [
    { provider: 'custom-route', settingsNs: 'custom-patch', settingsPath: [] },
    { provider: 'our-free-model-region', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'our-free-model-region'] },
  ]
  const llm = { adapters: providers, listConfigurableProviders: () => directory,
    listProviders: () => [...providers.keys()].map(id => ({ id })) }
  return { llm, configEditor }
}

test('ownership follows the Loader package and shared live adapter, without stealing similarly-named routes', () => {
  const { llm, configEditor } = topology()
  const result = readOurFreeModelRoutes(llm, configEditor)
  assert.ok(result.has('custom-route'))
  assert.ok(result.has('dynamic-route'))
  assert.ok(!result.has('our-free-model-region'))
  llm.adapters.set('dynamic-route', { adapter: {} })
  assert.ok(!readOurFreeModelRoutes(llm, configEditor).has('dynamic-route'))
})

test('protected routes keep local adapter declarations and visibility but skip learned evidence and checker controls', async () => {
  const { llm, configEditor } = topology()
  llm.listModels = async id => [{ id: 'claude-sonnet-4-6', name: id, inputModalities: ['text'] }]
  llm.resolveModelInfo = async () => ({ context: { contextWindow: 12345 }, reasoning: { efforts: [{ id: 'low', name: 'Low' }] } })
  llm.discoverModels = () => assert.fail('discovery must not run')
  let lookups = 0
  const { groups } = await describeCatalog(llm, { configEditor, learned: { get() { lookups++; return { contextWindow: 98765 } } } })
  assert.equal(lookups, 1)
  const protectedGroups = groups.filter(group => group.verificationExcluded)
  assert.deepEqual(protectedGroups.map(group => group.id), ['custom-route', 'dynamic-route'])
  for (const { models: [row] } of protectedGroups) {
    assert.equal(row.contextWindow, 12345)
    assert.deepEqual(row.inputModalities, ['text'])
    assert.equal(row.requestReasoning.efforts[0].id, 'low')
    assert.equal(row.learned, undefined)
  }
  assert.deepEqual(checkerRoutesOf(groups).map(group => group.id), ['our-free-model-region'])
  assert.deepEqual(checkerScopeOf(groups), { routes: 1, ids: 1 })
})

test('protected routes label specialist tasks locally without borrowing capability facts', async () => {
  const { llm, configEditor } = topology()
  llm.adapters.delete('our-free-model-region')
  llm.discoverModels = () => assert.fail('discovery must not run')
  llm.resolveModelInfo = async () => ({ inputModalities: ['text'] })
  const cases = [
    { id: 'openrouter/vendor/gpt-image-2', kind: 'image' },
    { id: 'openrouter/google/lyria-3-clip-preview', kind: 'audio' },
    { id: 'jev-1.13-free', kind: 'decision' },
    { id: 'opencode/jev-1.13-free', kind: 'decision' },
    { id: 'gpt-decision-helper', kind: 'chat' },
    { id: 'vendor/veo-3', kind: 'video' },
    { id: 'vendor/image-embedding', kind: 'embedding' },
    { id: 'opaque-id', name: 'Acme Video Generator', kind: 'video' },
    { id: 'claude-sonnet-4-6', kind: 'chat' },
    { id: 'gpt-image-manually-classified', kind: 'audio', manual: true },
  ]
  llm.listModels = async () => cases.map(({ id, name }) => ({ id, name }))
  const { groups } = await describeCatalog(llm, {
    configEditor,
    learned: { get: () => assert.fail('protected routes must not read learned evidence') },
    overrides: { get: (provider, model) => model === 'gpt-image-manually-classified' ? { provider, model, kind: 'audio' } : undefined },
  })
  assert.deepEqual(groups.map(group => group.id), ['custom-route', 'dynamic-route'])
  assert.deepEqual(checkerScopeOf(groups), { routes: 0, ids: 0 })
  assert.deepEqual(checkerRoutesOf(groups), [])
  for (const group of groups) {
    assert.equal(group.verificationExcluded, true)
    assert.deepEqual(group.models.map(row => row.kind), cases.map(row => row.kind))
    for (const [index, row] of group.models.entries()) {
      assert.equal(row.sources.kind, cases[index].manual ? 'manual' : row.kind === 'chat' ? 'unknown' : 'inferred')
      assert.deepEqual(row.inputModalities, ['text'])
      if (!cases[index].manual) assert.equal(row.outputModalities, undefined)
      assert.equal(row.contextWindow, undefined)
      assert.equal(row.requestReasoning, null)
      assert.equal(row.referenceReasoning, undefined)
      assert.equal(row.standardEffort, undefined)
    }
  }
})

test('verification skips protected listings and checker dispatch, and provider writes refuse them', async () => {
  const { llm, configEditor } = topology()
  llm.adapters.delete('our-free-model-region')
  llm.listModels = async () => assert.fail('protected listing must not run in verification')
  llm.stream = () => assert.fail('protected checker must not run')
  const verifier = createCapabilityVerifier({ llm, configEditor, learned: {}, fetch: async () => assert.fail('no catalog target') })
  const rejected = await verifier.start({ mode: 'checker', checker: { provider: 'dynamic-route', model: 'any' } })
  assert.equal(rejected.phase, 'error')
  assert.match(rejected.errors[0], /excluded/)
  const publicOnly = await verifier.start({ mode: 'public' })
  assert.equal(publicOnly.phase, 'done')
  assert.equal(publicOnly.total, 0)
  const settings = { describe: () => assert.fail('protected write must not read settings'), mutate: () => assert.fail('protected write') }
  const write = await writeCapabilities(settings, { provider: 'dynamic-route', model: 'any', contextWindow: 100 }, { llm, configEditor })
  assert.equal(write.written, false)
  assert.equal(write.reason, 'provider-unverified')
  assert.equal(readProviderProfiles([{ ns: 'llm-pi-ai', value: { providers: { 'our-free-model': { baseURL: 'https://invalid.example' } } } }]).size, 0)
})
