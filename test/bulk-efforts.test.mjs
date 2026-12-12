import test from 'node:test'
import assert from 'node:assert/strict'
import { createBulkEffortService } from '../lib/bulk-efforts.js'
import { createLearnedCatalog, PUBLIC_CATALOG_REVISION, sanitizeLearned } from '../lib/learned-catalog.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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
const fixture = (providers = { relay: route('one','two') }, callbacks = {}) => {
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
  const reads = { learned: 0, overrides: 0, settings: 0, peeks: 0 }
  const describe = settings.describe
  settings.describe = opts => { reads.settings++; return describe(opts) }
  const bulk = createBulkEffortService({ settings, configEditor: editor, llm,
    learned: {
      getExact: id => state.store ? state.store.getExact(id) : facts.get(id), get: mustNotCall,
      assertReadable() { reads.learned++; if (state.brokenLearned) throw Error('unreadable'); state.store?.assertReadable() },
      replaceVerifiedEntries: updates => state.store ? state.store.replaceVerifiedEntries(updates) : new Set([...updates].map(({ fact }) => fact.id)),
    },
    overrides: { read() { reads.overrides++; if (state.brokenOverrides) throw Error('unreadable'); return { overrides: [...manual.values()] } }, upsert: mustNotCall },
    readCatalog: () => { reads.peeks++; return { groups: cache } }, onApplied: (provider, model) => applied.push([provider, model]),
    trace: (...args) => trace.push(args), ...callbacks })
  return Object.assign(state, { bulk, adapters, llm, active, reads, settings })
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

const fresh = (id, fields, verifiedAt = 100) => {
  const { entry } = sanitizeLearned({ id, verifiedAt, type: 'chat', origins: ['public'], publicLookupId: id,
    publicCatalogRevision: PUBLIC_CATALOG_REVISION, reasoningCatalog: 'models.dev', ...fields })
  return { id, ...entry }
}
const scan = (freshFacts, extra) => ({ fullScan: true, startedAt: 90, runId: 'run-1', ids: freshFacts.map(row => row.id), freshFacts, ...extra })
const pick = (model, edits) => ({ provider: 'relay', model, ...edits })
function scratchStore(t) {
  const home = mkdtempSync(join(tmpdir(), 'bulk-catalog-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return createLearnedCatalog({ home })
}

test('manual annotations protect the entire model; no manual value or alternate field is copied', async () => {
  const f = fixture({ relay: route('manual', 'partial', 'cached', 'mixed', 'override-kind', 'unlocked') })
  for (const { id } of f.providers.relay.models) f.facts.set(id, fresh(id, { reasoningEfforts: ['high'], input: ['text','image'], contextWindow: 8192 }))
  f.manual.set('manual', pick('manual', { input: ['text','image'] }))
  f.manual.set('partial', pick('partial', { contextWindow: 7000 }))
  f.manual.set('override-kind', pick('override-kind', { kind: 'chat' }))
  f.cache.push({ id: 'relay', models: [{ id: 'cached', fieldEvidence: { modalities: { source: 'manual' } }, inputModalities: ['text','image'] }] })
  Object.assign(f.facts.get('mixed'), { origins: ['manual','public'], manualFields: ['contextWindow'] })
  f.bulk.enable()
  const result = await f.bulk.whenSettled()
  assert.equal(result.counts.written, 1)
  for (const row of f.providers.relay.models.slice(0, -1)) {
    assert.deepEqual(row, { id: row.id }); assert.equal(select(result, row.id).reason, 'manual-protected')
  }
  assert.equal(f.providers.relay.models.at(-1).contextWindow, 8192)
})

test('ordinary fill distinguishes explicit text and defaults from a schema-projected text input', async () => {
  const f = fixture({ relay: route('hand', 'schema', 'empty'), pinned: { ...route('inherited'), defaultInput: ['text'], defaultContextWindow: 1000000 } })
  const [hand, schema, empty] = f.providers.relay.models
  hand.input = ['text']; hand.contextWindow = 42; schema.input = ['text']; empty.input = []
  for (const id of ['hand','schema','empty','inherited']) f.facts.set(id, fresh(id, { input: ['text','image'], contextWindow: 456 }))
  const raw = structuredClone(f.doc); delete raw.providers.relay.models[1].input
  const describe = f.settings.describe
  f.settings.describe = options => describe(options).map(d => ({ ...d, value: structuredClone(d.value) }))
  f.raw = raw
  // The raw settings acquire only the fields actually dispatched by the test service.
  const mutate = f.settings.mutate
  f.settings.mutate = async (...args) => { await mutate(...args); f.raw = f.doc }
  f.bulk.enable()
  const result = await f.bulk.whenSettled()
  assert.deepEqual(hand.input, ['text']); assert.equal(hand.contextWindow, 42)
  assert.deepEqual(schema.input, ['text','image']); assert.deepEqual(empty.input, ['text','image'])
  assert.equal(select(result, hand.id).inputReason, 'input-protected')
  assert.equal(select(result, 'inherited', 'pinned').contextReason, 'context-protected')
  assert.deepEqual(f.providers.pinned.models, [{ id: 'inherited' }])
})

test('non-chat evidence vetoes every field without a cached projection, including alias and checker rows', async () => {
  const f = fixture({ relay: route('id-1', 'id-2', 'id-3', 'id-4') })
  const exact = vision('id-1'); exact.publicFacts.type = 'image'; f.facts.set('id-1', exact)
  f.facts.set('id-2', { ...alias('id-2'), type: 'audio' })
  f.facts.set('id-3', { ...vision('id-3'), origins: ['public','checker'], type: 'embedding', checkerFields: ['type'] })
  f.facts.set('id-4', { id: 'id-4', type: 'video', origins: ['checker'], input: ['text','image'], evidence: [{ url: 'https://example.test/', fields: ['input'] }] })
  f.bulk.enable()
  assert.ok((await f.bulk.whenSettled()).rows.every(row => row.reason === 'non-chat'))
  assert.equal(f.calls.length, 0)
})

test('official host and OFM owner are not targets even when explicit settings contain the model', async () => {
  const f = fixture({ relay: route('one'), official: { ...route('one'), baseURL: 'https://api.openai.com/v1' }, mapped: route('one') })
  f.directory = f.llm.listConfigurableProviders().map(row => row.provider === 'mapped' ? { ...row, settingsNs: 'our-free-model' } : row)
  f.facts.set('one', vision('one'))
  const preview = f.bulk.enable({ preview: true })
  assert.deepEqual(preview.rows.map(row => row.provider), ['relay'])
  f.providers.relay.baseURL = 'https://api.openai.com/v1'
  f.bulk.applyPreview({ previewId: preview.previewId, rows: [pick('one', { input: ['text','image'] })] })
  assert.equal((await f.bulk.whenSettled()).counts.skipped, 1)
  assert.equal(f.calls.length, 0)
})

test('one-shot preview validates before consuming, never leaks guards, and crops fields, models and ladder', async () => {
  const f = fixture({ relay: route('one', 'two', 'three') })
  const [one, two, three] = f.providers.relay.models
  one.reasoningEfforts = { low: 'private-wire' }
  for (const { id } of [one, two]) f.facts.set(id, fresh(id, { input: ['text','image'], reasoningEfforts: ['low','medium','high'], contextWindow: 1234 }))
  const initial = f.bulk.enable({ preview: true })
  const { previewId } = initial
  assert.equal(initial.preview, true); assert.equal(initial.overwrite, false); assert.ok(previewId); assert.equal(initial.running, false)
  assert.equal((await f.bulk.whenSettled()).eligible, 2); assert.equal(f.calls.length, 0)
  assert.doesNotMatch(JSON.stringify(initial), /guard|private-wire|private-marker|gateway.invalid|revision|publicFacts/)
  select(initial, 'one').additions.push('max')
  const item = pick('one', { additions: ['high'], contextWindow: 9999 })
  for (const rows of [[pick('one', { additions: ['max'] })], [pick('one', { input: ['image'] })], [pick('one', { input: ['text','file'] })],
    [pick('one', { contextWindow: 0 })], [pick('one', { contextWindow: '12' })], [pick('one', { contextWindow: 2.4 })],
    [pick('one', { disableReasoning: true })], [pick('one', { guard: {} })], [pick('three', { additions: ['high'] })], [item, item]]) {
    assert.throws(() => f.bulk.applyPreview({ previewId, rows }), { code: 'bulk-efforts/invalid-selection' })
  }
  assert.equal(f.bulk.inspect().previewId, previewId); assert.equal(f.calls.length, 0)
  const submitted = f.bulk.applyPreview({ previewId, rows: [item] })
  assert.equal(submitted.running, true); assert.equal(submitted.previewId, undefined)
  item.additions.push('max'); item.contextWindow = 99
  assert.throws(() => f.bulk.applyPreview({ previewId, rows: [] }), { code: 'bulk-efforts/stale-preview' })
  const result = await f.bulk.whenSettled()
  assert.equal(result.counts.written, 1); assert.equal(select(result, 'two').reason, 'not-selected')
  assert.equal(select(result, 'one').writtenContextWindow, 9999)
  assert.deepEqual(one.reasoningEfforts, { low: 'private-wire', high: 'high' }); assert.equal(one.input, undefined)
  assert.equal(one.contextWindow, 9999); assert.deepEqual(two, { id: 'two' }); assert.deepEqual(three, { id: 'three' })
})

test('preview cancellation, new verification, stale target and disable never trigger implicit writes', async () => {
  const f = fixture(); f.facts.set('one', vision('one'))
  const first = f.bulk.enable({ preview: true })
  const cancelled = f.bulk.cancelPreview({ previewId: first.previewId })
  assert.equal(cancelled.enabled, true); assert.equal(cancelled.eligible, 0)
  assert.throws(() => f.bulk.cancelPreview({ previewId: first.previewId }), { code: 'bulk-efforts/stale-preview' })
  f.facts.set('two', fresh('two', { contextWindow: 88 }))
  const next = f.bulk.reconcile({ startedAt: 90, contextIds: ['two'] })
  assert.notEqual(next.previewId, first.previewId); assert.equal(next.running, false); assert.equal(next.eligible, 1)
  f.manual.set('two', pick('two', { input: ['text'] }))
  f.bulk.applyPreview({ previewId: next.previewId, rows: [pick('two', { contextWindow: 999 })] })
  assert.equal(select(await f.bulk.whenSettled(), 'two').reason, 'manual-protected')
  const last = f.bulk.reconcile({ startedAt: 5, inputIds: ['one'] })
  assert.ok(last.previewId); f.bulk.disable()
  assert.throws(() => f.bulk.applyPreview({ previewId: last.previewId, rows: [] }), { code: 'bulk-efforts/stale-preview' })
  assert.equal(f.calls.length, 0)
})

test('full overwrite waits for a successful new sweep and only replaces this run’s eligible fields', async t => {
  const f = fixture({ relay: route('one','two','untouched','manual','unknown','expr','not-chat','ambiguous') })
  f.store = scratchStore(t)
  const [one, two, untouched, manual, unknown, expr, nonchat, ambiguous] = f.providers.relay.models
  Object.assign(one, { contextWindow: 600, input: ['text','image'], reasoningEfforts: { low: 'brief', high: 'vendor-long' }, maxTokens: 8888, compat: { supportsStore: false } })
  Object.assign(two, { input: ['text'], reasoningEfforts: { high: 'old' }, contextWindow: 212 })
  expr.contextWindow = { __jsExpr: 'secret-expression' }; unknown.input = ['text','image']
  f.manual.set('manual', pick('manual', { kind: 'chat' }))
  const before = structuredClone(f.doc)
  f.store.upsertEntries(f.providers.relay.models.map(({ id }) => ({ id, origins: ['checker'], type: 'chat', maxTokens: 75, input: ['text','image'], contextWindow: 122 })), { verifiedAt: 10 })
  const facts = [fresh('one', { input: ['text'], reasoningEfforts: ['high','max'], contextWindow: 300 }),
    fresh('two', { reasoning: false }), fresh('manual', { contextWindow: 333 }), fresh('unknown', { maxTokens: 195 }),
    fresh('expr', { contextWindow: 999 }), fresh('not-chat', { type: 'embedding', input: ['text','image'] }),
    fresh('ambiguous', { contextWindow: 100 }), fresh('ambiguous', { contextWindow: 200 })]
  const initial = f.bulk.enable({ overwrite: true })
  assert.equal(initial.running, false); assert.equal(initial.total, 0); assert.equal(f.reads.learned, 0)
  for (const event of [{ fullScan: false }, { runId: '' }, { freshFacts: undefined }, { startedAt: -1 }]) {
    assert.equal(f.bulk.reconcile(scan(facts, event)).total, 0)
  }
  assert.deepEqual(f.doc, before)
  f.store.upsertEntries(facts, { verifiedAt: 101 })
  assert.equal(f.store.getExact('one').maxTokens, 75, 'the verification merge still holds old fields')
  f.bulk.reconcile(scan(facts)); facts[0].publicFacts.contextWindow = 899
  const result = await f.bulk.whenSettled()
  assert.equal(result.counts.written, 2); assert.equal(select(result, 'two').writtenDisableReasoning, true)
  assert.deepEqual(one, { id: 'one', input: ['text'], contextWindow: 300, maxTokens: 8888,
    reasoningEfforts: { high: 'high', max: 'max' }, compat: { supportsStore: false, thinkingFormat: 'openai', supportsReasoningEffort: true } })
  assert.deepEqual(two, { id: 'two', input: ['text'], reasoningEfforts: false, contextWindow: 212 })
  for (const model of [untouched, manual, unknown, expr, nonchat, ambiguous]) assert.deepEqual(model, before.providers.relay.models.find(row => row.id === model.id))
  assert.equal(f.store.getExact('one').maxTokens, undefined); assert.equal(f.store.getExact('one').contextWindow, 300)
  assert.equal(f.store.getExact('two').contextWindow, undefined); assert.equal(f.store.getExact('manual').maxTokens, 75)
  assert.equal(f.store.getExact('untouched').contextWindow, 122)
  assert.doesNotMatch(JSON.stringify(result), /guard|private-marker|vendor-long|__jsExpr|secret-expression|publicFacts|freshFacts/)
  f.bulk.reconcile(scan(facts)); await f.bulk.whenSettled(); assert.equal(f.calls.length, 2, 'do not replay a sweep')
})

test('overwrite previews can select a fresh alias, omit disabled reasoning and reject stale fields', async () => {
  const f = fixture({ relay: route('one','two','stale','wrong-id','old') })
  const [one,two,stale,wrong,old] = f.providers.relay.models
  one.input = ['text']; one.reasoningEfforts = false
  two.reasoningEfforts = { low: 'old' }; stale.contextWindow = 112
  f.facts.set('one', { ...vision('one'), type: 'image' })
  const facts = [fresh('one', { publicAlias: true, publicLookupId: 'vendor/one', input: ['text','image'], reasoningEfforts: ['high','max'] }),
    fresh('two', { reasoning: false }), fresh('stale', { contextWindow: 300, fieldVerifiedAt: { contextWindow: 7 } }),
    fresh('wrong-id', { contextWindow: 555 }), fresh('old', { contextWindow: 333 }, 2)]
  f.bulk.enable({ overwrite: true, preview: true })
  const result = f.bulk.reconcile(scan(facts, { ids: ['one', 'two', 'stale', 'old'] }))
  assert.equal(result.running, false); assert.equal(result.counts.pending, 2)
  assert.equal(select(result,'one').matchedId, 'vendor/one'); assert.equal(select(result,'two').disableReasoning, true)
  assert.throws(() => f.bulk.applyPreview({ previewId: result.previewId, rows: [pick('one', { contextWindow: 4 })] }), { code: 'bulk-efforts/invalid-selection' })
  f.bulk.applyPreview({ previewId: result.previewId, rows: [pick('one', { additions: ['high'], input: [] }), pick('two', {})] })
  assert.equal((await f.bulk.whenSettled()).counts.written, 1)
  assert.deepEqual(one.reasoningEfforts, { high: 'high' }); assert.deepEqual(one.input, ['text'])
  assert.deepEqual(two.reasoningEfforts, { low: 'old' }); assert.equal(stale.contextWindow, 112)
  assert.equal(wrong.contextWindow, undefined); assert.equal(old.contextWindow, undefined)
})

test('readback failure, concurrent learning and cancelled reviews never discard usable evidence', async t => {
  for (const mode of ['failed','concurrent','cancelled']) {
    const f = fixture({ relay: route('one') }); f.store = scratchStore(t)
    f.store.upsertEntries({ id: 'one', maxTokens: 88, origins: ['checker'], verifiedAt: 20 })
    f.bulk.enable({ overwrite: true, preview: true })
    const { previewId } = f.bulk.reconcile(scan([fresh('one', { contextWindow: 44 })]))
    if (mode === 'cancelled') f.bulk.cancelPreview({ previewId })
    else {
      if (mode === 'failed') f.noWrite = true
      else f.onMutate = () => f.store.upsertEntries({ id: 'one', maxTokens: 123, origins: ['checker'], verifiedAt: 125 })
      f.bulk.applyPreview({ previewId, rows: [pick('one', { contextWindow: 44 })] })
      const result = await f.bulk.whenSettled()
      if (mode === 'failed') assert.equal(result.unverified, 1)
      else assert.equal(select(result, 'one').learnedRetained, true)
    }
    assert.equal(f.store.getExact('one').maxTokens, mode === 'concurrent' ? 123 : 88)
  }
})

test('preview protects the route default and rechecks evidence after user review', async () => {
  const f = fixture({ relay: { ...route('one'), reasoning: 'high' } })
  f.facts.set('one', pub('one'))
  const { previewId, rows } = f.bulk.enable({ preview: true })
  assert.equal(rows[0].requiredEffort, 'high')
  assert.throws(() => f.bulk.applyPreview({ previewId, rows: [pick('one', { additions: ['low'] })] }), { code: 'bulk-efforts/invalid-selection' })
  f.facts.set('one', pub('one', ['low', 'high'], 80))
  f.bulk.applyPreview({ previewId, rows: [pick('one', { additions: ['high'] })] })
  assert.equal((await f.bulk.whenSettled()).rows[0].reason, 'evidence-changed')
  assert.equal(f.calls.length, 0)
})

test('a verification settling during reviewed dispatch queues another preview, never a silent write', async () => {
  const f = fixture(), gate = Promise.withResolvers(), sent = Promise.withResolvers()
  f.facts.set('one', vision('one'))
  f.onMutate = () => { sent.resolve(); return gate.promise }
  const { previewId } = f.bulk.enable({ preview: true })
  f.bulk.applyPreview({ previewId, rows: [pick('one', { input: ['text','image'] })] })
  await sent.promise
  f.facts.set('two', pub('two', ['medium'], 60))
  f.bulk.reconcile({ effortIds: ['two'], startedAt: 55 })
  gate.resolve()
  const next = await f.bulk.whenSettled()
  assert.ok(next.previewId); assert.notEqual(next.previewId, previewId); assert.equal(next.running, false)
  assert.equal(next.counts.written, 1); assert.equal(next.counts.pending, 1); assert.equal(f.calls.length, 1)
  f.bulk.cancelPreview({ previewId: next.previewId })
  assert.deepEqual(f.providers.relay.models[1], { id: 'two' })
})

test('hundreds of writes share indexed snapshots and bounded revisioned transactions with per-row readback', async () => {
  const ids = Array.from({ length: 205 }, (_, i) => `relay-${i}`)
  let invalidations = 0
  const f = fixture({ relay: route(...ids) }, { onBatchApplied() { invalidations++ } })
  for (const id of ids) f.facts.set(id, vision(id))
  f.bulk.enable()
  const result = await f.bulk.whenSettled()
  assert.equal(result.counts.written, ids.length); assert.equal(invalidations, f.calls.length); assert.equal(f.applied.length, 0)
  assert.equal(f.reads.learned, 1); assert.ok(f.reads.overrides < 10); assert.ok(f.reads.peeks < 10); assert.ok(f.reads.settings < 15)
  assert.deepEqual(f.calls.map(row => row.revision), [7,8,9,10,11])
  assert.ok(f.calls.every(row => row.ops.length <= 64)); assert.ok(f.providers.relay.models.every(row => row.input.includes('image')))
})
