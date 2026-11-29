import test from 'node:test'
import assert from 'node:assert/strict'
import { createBulkEffortService } from '../lib/bulk-efforts.js'
import { PUBLIC_CATALOG_REVISION } from '../lib/learned-catalog.js'

// Entire settings/adapter/config/learned fixture is in memory. Business and
// discovery APIs deliberately throw if the planner touches them.
const pub = (id, efforts = ['low','high'], time = 10) => ({ id, type: 'chat', origins: ['public'], publicFacts: {
  publicLookupId: id, reasoning: true, verifiedAt: time, fieldVerifiedAt: { reasoningEfforts: time }, reasoningCatalog: 'models.dev',
  fieldSources: { reasoningEfforts: 'models.dev/models.json' }, reasoningEfforts: efforts.map(id => ({ id })) } })
const alias = (id, matchedId = 'example/one', efforts = ['high'], time = 10) => ({
  id, origins: ['public'], publicAlias: true, publicCatalogRevision: PUBLIC_CATALOG_REVISION,
  publicLookupId: matchedId, reasoning: true, reasoningCatalog: 'models.dev', reasoningEfforts: efforts,
  verifiedAt: time, fieldVerifiedAt: { reasoningEfforts: time }, input: ['text', 'image'], contextWindow: 99999,
})
const route = (...ids) => ({ baseURL: 'https://gateway.invalid/v1', api: 'openai-completions', headers: { guard: 'private-marker' },
  models: ids.map(id => ({ id })) })
const fixture = (providers = { relay: route('one','two') }) => {
  const doc = { providers }, ns = 'include:llm-pi-ai', calls = []
  const facts = new Map(), manual = new Map(), applied = [], trace = [], cache = []
  const state = { rev: 7, now: 100, doc, calls, facts, manual, providers, applied, trace, cache }
  const editor = { configuration: () => [{ entry: { options: { id: ns, name: '@deepseek-ai/dsh-llm-pi-ai', config: state.raw ?? doc } },
    override: state.persisted ?? state.raw ?? doc, inherited: {} }] }
  const settings = { describe({ redactSecrets }) { assert.equal(redactSecrets, true); return [{ ns, value: doc, revision: state.rev }] },
    async mutate(targetNs, ops, revision) {
      assert.equal(targetNs, ns); calls.push({ ops: structuredClone(ops), revision })
      await state.onMutate?.()
      if (revision !== state.rev) throw Error('conflict (fixture details not for receipts)')
      if (state.noWrite) return
      for (const { op, path, value } of ops) {
        assert.equal(op, 'set'); let cursor = doc
        for (const p of path.slice(0,-1)) cursor = (cursor[p] ??= {})
        cursor[path.at(-1)] = structuredClone(value)
      }
      state.rev++
    } }
  const active = (provider, get = () => providers[provider]) => ({ current: () => state.rev,
    profileOf: () => ({ ...get(), provider }), modelOf: (_, p, id) => {
      const model = get().models.find(row => row.id === id)
      if (!model || provider !== p) throw Error('unknown')
      return { provider, id, name: model.name ?? id, api: get().api, baseUrl: get().baseURL }
    } })
  const adapters = new Map(Object.keys(providers).map(id => [id, { adapter: active(id) }]))
  const mustNotCall = () => { throw Error('discovery/inference was not authorized') }
  const llm = { adapters,
    listConfigurableProviders: () => state.directory ?? Object.keys(providers).map(provider => ({ provider, settingsNs: ns, declared: true, settingsPath: ['providers', provider] })),
    resolveModelInfo: mustNotCall, listModels: mustNotCall, discoverModels: mustNotCall, stream: mustNotCall }
  const bulk = createBulkEffortService({ settings, configEditor: editor, llm,
    learned: { getExact: id => facts.get(id), get: mustNotCall, assertReadable() { if (state.brokenLearned) throw Error('unreadable') } },
    overrides: { read() { if (state.brokenOverrides) throw Error('unreadable'); return { overrides: [...manual.values()] } }, upsert: mustNotCall },
    readCatalog: () => ({ groups: cache }), onApplied: (provider, model) => applied.push([provider, model]), trace: (...args) => trace.push(args) })
  return Object.assign(state, { bulk, adapters, llm, active })
}
const select = (value, model, provider = 'relay') => value.rows.find(row => row.provider === provider && row.model === model)

const vision = (id, time = 10) => ({ id, origins: ['public'], publicFacts: {
  publicLookupId: id, input: ['text', 'image'], fieldVerifiedAt: { input: time }, verifiedAt: time,
} })

test('switch writes known input and efforts in one revisioned mutation per row', async () => {
  const f = fixture()
  const first = pub('one', ['off', 'low', 'high', 'custom'])
  Object.assign(first.publicFacts, { input: ['text', 'image'] })
  f.facts.set('one', first); f.facts.set('two', pub('two', ['minimal']))
  const model = f.providers.relay.models[0]
  model.reasoningEfforts = { off: null, low: 'vendor-low', medium: 'mid' }
  model.compat = { supportsStore: false }
  assert.deepEqual(f.bulk.inspect().rows, [])
  assert.equal(f.calls.length, 0)
  const pending = f.bulk.enable()
  assert.equal(pending.running, true); assert.equal(pending.eligible, 2)
  assert.deepEqual(select(pending, 'one').input, ['text', 'image'])
  assert.throws(() => f.bulk.enable(), { code: 'bulk-efforts/busy' })
  const result = await f.bulk.whenSettled()
  assert.deepEqual(result.counts, { pending: 0, written: 2, skipped: 0, failed: 0 })
  assert.deepEqual(f.calls.map(call => call.revision), [7, 8])
  assert.deepEqual(select(result, 'one').writtenInput, ['text', 'image'])
  assert.deepEqual(select(result, 'one').writtenEfforts, ['high'])
  assert.deepEqual(select(result, 'one').unresolvedEfforts, ['custom'])
  assert.deepEqual(model.reasoningEfforts, { off: null, low: 'vendor-low', medium: 'mid', high: 'high' })
  assert.deepEqual(model.compat, { supportsStore: false, thinkingFormat: 'openai', supportsReasoningEffort: true })
  assert.equal(f.providers.relay.models[1].input, undefined)
  assert.deepEqual(f.applied, [['relay', 'one'], ['relay', 'two']])
  assert.doesNotMatch(JSON.stringify(result), /private-marker|gateway.invalid|vendor-low|apiKey|__jsExpr|authorized|ticket/)
})

test('fresh alias facts reconcile without review across same-named deployments', async () => {
  const f = fixture({ relay: route('one'), second: { ...route('one'), api: 'openai-responses' } })
  f.bulk.enable()
  f.facts.set('one', alias('one', 'example/original', ['high'], 20))
  f.bulk.reconcile({ effortIds: ['one'], startedAt: 15 })
  let rows = await f.bulk.whenSettled()
  assert.equal(rows.counts.written, 2)
  assert.equal(select(rows, 'one').matchedId, 'example/original')
  assert.equal(f.providers.relay.models[0].input, undefined, 'stale/unannounced fields cannot piggyback')
  assert.equal(f.providers.second.models[0].compat, undefined, 'Responses does not use completions compat')
  const multimediaAlias = alias('one', 'example/replacement', ['high', 'low'], 30)
  multimediaAlias.input.push('video', 'audio')
  f.facts.set('one', multimediaAlias)
  f.bulk.reconcile({ effortIds: ['one'], inputIds: ['one'], startedAt: 29 })
  rows = await f.bulk.whenSettled()
  assert.equal(select(rows, 'one').matchedId, 'example/replacement')
  assert.deepEqual(select(rows, 'one').writtenEfforts, ['high', 'low'])
  assert.deepEqual(select(rows, 'one').writtenInput, ['text', 'image'])
})

test('image and reasoning eligibility are independent; a missing or inferred image claim stays untouched', async () => {
  const f = fixture({ relay: route('native-id', 'glm-5.3', 'locked', 'multimodal-chat', 'unknown', 'disabled', 'expr') })
  f.directory = f.llm.listConfigurableProviders().map(row => ({ ...row, declared: false }))
  const [native, corrected, locked, audio, unknown, disabled, expr] = f.providers.relay.models
  native.reasoningEfforts = { low: 'vendor-low' }
  native.compat = { thinkingFormat: 'openai' }
  f.facts.set(native.id, { ...vision(native.id), publicFacts: { ...vision(native.id).publicFacts, ...pub(native.id).publicFacts } })
  f.facts.set(corrected.id, vision(corrected.id))
  f.facts.set(locked.id, vision(locked.id)); f.manual.set(locked.id, { provider: 'relay', model: locked.id, input: ['text'] })
  const audioFact = vision(audio.id); audioFact.publicFacts.input.push('audio'); f.facts.set(audio.id, audioFact)
  f.cache.push({ id: 'relay', models: [{ id: unknown.id, inputModalities: ['text', 'image'], fieldEvidence: { modalities: { source: 'inferred' } } }] })
  disabled.reasoningEfforts = false; f.facts.set(disabled.id, vision(disabled.id))
  expr.input = { __jsExpr: 'inert-test-value' }; f.facts.set(expr.id, vision(expr.id))
  f.bulk.enable()
  const result = await f.bulk.whenSettled()
  assert.equal(result.counts.written, 3)
  assert.deepEqual(native.input, ['text', 'image'])
  assert.deepEqual(native.reasoningEfforts, { low: 'vendor-low', high: 'high' })
  assert.equal(disabled.reasoningEfforts, false); assert.deepEqual(disabled.input, ['text', 'image'])
  assert.equal(select(result, corrected.id).inputReason, 'input-unsupported')
  assert.equal(select(result, locked.id).inputReason, 'manual-protected')
  assert.deepEqual(select(result, audio.id).writtenInput, ['text', 'image'])
  assert.equal(unknown.input, undefined)
  assert.equal(select(result, expr.id).inputReason, 'expression-backed')
})

test('input-only settlement checks the field timestamp and sees newly configured exact rows', async () => {
  const f = fixture({ relay: route('one') })
  f.bulk.enable()
  f.providers.relay.models.push({ id: 'two' }); f.rev++
  const pair = [vision('one', 5), { id: 'two', origins: ['checker'], publicCatalogRevision: PUBLIC_CATALOG_REVISION,
    publicInput: { input: ['text', 'image'], publicLookupId: 'elsewhere/two', verifiedAt: 20 } }]
  for (const row of pair) f.facts.set(row.id, row)
  f.bulk.reconcile({ inputIds: ['one', 'two'], startedAt: 15 })
  const result = await f.bulk.whenSettled()
  assert.equal(f.calls.length, 1)
  assert.equal(select(result, 'two').matchedId, 'elsewhere/two'); assert.deepEqual(select(result, 'two').writtenInput, ['text', 'image'])
  assert.equal(f.providers.relay.models[0].input, undefined)
  f.bulk.disable()
  f.bulk.reconcile({ inputIds: ['one'], startedAt: 1 })
  await f.bulk.whenSettled(); assert.equal(f.calls.length, 1)
})

test('rechecks model index, route, registration, and namespace revision before writing', async () => {
  for (const change of [
    f => { f.rev++ },
    f => { f.providers.relay.baseURL += '/moved' },
    f => { f.adapters.set('relay', { adapter: f.active('relay') }) },
    f => { f.providers.relay.models.reverse() },
  ]) {
    const f = fixture(); f.facts.set('one', pub('one')); f.bulk.enable(); change(f)
    assert.equal(select(await f.bulk.whenSettled(), 'one').reason, 'target-changed')
    assert.equal(f.calls.length, 0)
  }
  const f = fixture(); f.brokenLearned = true
  assert.throws(() => f.bulk.enable(), { code: 'bulk-efforts/read-unavailable' })
})

test('turning off keeps a dispatched mutate pending and stops the next row', async () => {
  const f = fixture()
  for (const id of ['one', 'two']) f.facts.set(id, pub(id))
  const gate = Promise.withResolvers(), sent = Promise.withResolvers()
  f.onMutate = () => { sent.resolve(); return gate.promise }
  f.bulk.enable(); await sent.promise
  const disabled = f.bulk.disable()
  assert.equal(disabled.enabled, false); assert.equal(disabled.running, true)
  assert.equal(select(disabled, 'one').reason, 'dispatched'); assert.equal(select(disabled, 'two').reason, 'disabled')
  assert.throws(() => f.bulk.enable(), { code: 'bulk-efforts/busy' })
  gate.resolve()
  const end = await f.bulk.whenSettled()
  assert.equal(select(end, 'one').status, 'written'); assert.equal(f.calls.length, 1)
  f.bulk.dispose(); assert.throws(() => f.bulk.enable(), { code: 'bulk-efforts/disposed' })
})

test('failed or unapplied mutations report per-row uncertainty and are never retried on the same mount', async () => {
  for (const mode of ['noop', 'reordered', 'rev-conflict']) {
    const f = fixture(); f.facts.set('one', vision('one'))
    f.onMutate = () => {
      if (mode === 'noop') f.noWrite = true
      if (mode === 'reordered') { f.providers.relay.models.reverse(); f.noWrite = true }
      if (mode === 'rev-conflict') f.rev++
    }
    f.bulk.enable()
    const result = await f.bulk.whenSettled(), row = select(result, 'one')
    assert.equal(row.status, 'failed'); assert.equal(row.outcomeUnknown, true)
    assert.equal(row.dispatched, true); assert.equal(result.unverified, 1)
    assert.equal(row.reason, mode === 'rev-conflict' ? 'settings-failed' : 'settings-unverified')
    assert.doesNotMatch(JSON.stringify(result), /fixture details|private-marker/)
    f.bulk.disable(); f.bulk.enable()
    assert.equal(select(await f.bulk.whenSettled(), 'one').reason, 'prior-write-unverified')
    assert.equal(f.calls.length, 1)
  }
})
