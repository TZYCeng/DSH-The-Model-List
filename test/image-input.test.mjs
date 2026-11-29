import assert from 'node:assert/strict'
import test from 'node:test'
import { describeModel, selectAutomaticWriteFact } from '../lib/model-info.js'
import { parseModelListing } from '../lib/provider-probe.js'

const vision = ['text', 'image']
const route = { id: 'relay', catalogModels: false, defaultInput: ['text'] }
const llm = { resolveModelInfo: async () => ({ inputModalities: ['text'] }) }

test('a relay display label is advisory even when it equals the requested model ID', async () => {
  const id = 'opaque-label'
  const row = await describeModel(llm, route.id, { id }, {
    profile: { ...route, models: new Map([[id, { id }]]) },
    discovered: parseModelListing({ data: [{ name: id, input_modalities: vision }] }),
    learned: undefined,
  })
  assert.deepEqual(row.inputModalities, vision)
  assert.equal(row.fieldEvidence.modalities.alias, true)
  assert.equal(selectAutomaticWriteFact(row, { input: vision }), null)
})

test('exact installed-catalog overrides remain effective alongside reference metadata', async () => {
  const id = 'Vendor/Exact-Model'
  const row = await describeModel(llm, route.id, { id }, {
    profile: { ...route, catalogModels: true, models: new Map([[id, { id, input: ['text'] }]]) },
    discovered: new Map([[id, { id, inputModalities: vision }]]),
    learned: undefined,
  })
  assert.deepEqual(row.inputModalities, ['text'])
  assert.equal(row.sources.modalities, 'config')
})

test('qualified IDs reject foreign aliases, conflicting aliases and edition changes', async () => {
  for (const [id, listed, source] of [
    ['x/model', ['model', 'y/model'], 'unknown'],
    ['x/model', ['y/model'], 'unknown'],
    ['x/model', ['model', 'y/model', 'x/model'], 'provider'],
    ['X/MODEL:free', ['x/model:fast', 'y/model'], 'provider'],
    ['x/m:free', ['x/m:thinking', 'y/m'], 'unknown'],
    ['x/model', ['x/model:free', 'x/model:fast', 'model'], 'unknown'],
    ['x/model-preview', ['x/model'], 'unknown'],
    ['x/model:batch', ['x/model'], 'unknown'],
    ['x/model-5.1', ['x/model-5-1'], 'unknown'],
  ]) {
    const row = await describeModel(llm, route.id, { id }, {
      profile: { ...route, models: new Map([[id, { id }]]) },
      discovered: new Map(listed.map(model => [model, { id: model, inputModalities: vision }])),
      learned: undefined,
    })
    assert.equal(row.sources.modalities, source, id)
  }
})
