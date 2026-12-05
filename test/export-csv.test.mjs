/**
 * CSV exporter contract.
 *
 * `lib/export-csv.js` shipped with zero tests, and the model-list exporter
 * threw `reasoning.join is not a function` for every model carrying an effort
 * ladder — i.e. the "export models CSV" button 500'd on any real relay.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { toModelListCsv } from '../lib/export-csv.js'

/** Split a CRLF CSV body into rows of raw cells (naive, good enough for asserts). */
function rowsOf(body) {
  return body.split('\r\n').filter((line) => line !== '')
}

const model = (overrides = {}) => ({
  id: 'grok-4.7',
  name: 'grok-4.7',
  kind: 'chat',
  inputModalities: ['text', 'image'],
  contextWindow: 500000,
  sources: { kind: 'config', modalities: 'config', context: 'config', reasoning: 'config' },
  ...overrides,
})

test('the model list exports a model that carries a reasoning ladder', () => {
  const catalog = {
    groups: [
      {
        id: 'relay',
        name: 'Relay',
        models: [
          model({
            reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' },
            reasoningSupported: true,
          }),
        ],
      },
    ],
  }
  const body = toModelListCsv(catalog, { hidden: [] })
  const [header, row] = rowsOf(body)
  assert.equal(header, 'provider,model,hidden,kind,inputModalities,contextWindow,requestReasoning,referenceReasoning,reasoningSupported,sources,warning')
  assert.equal(row, 'relay,grok-4.7,0,chat,text|image,500000,low|high,,yes,config;config;config,')
})

test('a model without a ladder exports empty reasoning columns, not a crash', () => {
  const catalog = { groups: [{ id: 'relay', name: 'Relay', models: [model({ reasoning: undefined, reasoningSupported: false })] }] }
  const body = toModelListCsv(catalog, { hidden: [] })
  const [, row] = rowsOf(body)
  assert.equal(row.split(',')[6], '')
  assert.equal(row.split(',')[7], '')
  assert.equal(row.split(',')[8], 'no')
})

test('hidden models are marked and the column set is stable', () => {
  const catalog = { groups: [{ id: 'relay', name: 'Relay', models: [model()] }] }
  const body = toModelListCsv(catalog, { hidden: ['relay/grok-4.7'] })
  const [, row] = rowsOf(body)
  assert.equal(row.split(',')[2], '1')
  assert.equal(body.split('\r\n')[0].split(',').length, 11)
})

test('actual request levels stay separate from supplied and inferred reference levels', () => {
  const models = [
    model({ id: 'both', requestReasoning: { efforts: ['low', 'high'] }, reasoning: { efforts: ['manual'] },
      referenceReasoning: { efforts: [{ id: 'max' }] } }),
    model({ id: 'reference-only', requestReasoning: null, reasoning: { efforts: ['middle'] } }),
    model({ id: 'legacy-reference', reasoning: { efforts: ['max'] }, sources: { reasoning: 'public' } }),
  ]
  const [, ...rows] = rowsOf(toModelListCsv({ groups: [{ id: 'relay', models }] }))
  assert.deepEqual(rows.map(row => row.split(',').slice(6, 8)), [['low|high', 'max|manual'], ['', 'middle'], ['', 'max']])
})

test('catalog and model lookup failures are visible without dropping good rows', () => {
  const catalog = { groups: [{ id: 'relay', models: [model({ infoError: 'resolution timed out' })] }],
    failures: [{ id: 'broken', message: 'connection refused, try again' }] }
  const [, modelRow, warning] = rowsOf(toModelListCsv(catalog))
  assert.match(modelRow, /^relay,grok-4\.7,.*Model capability lookup failed: resolution timed out$/)
  assert.equal(warning, 'broken,,,,,,,,,,"Catalog lookup failed: connection refused, try again"')
  const [, globalWarning] = rowsOf(toModelListCsv({ failures: [{ id: '*', message: 'no provider registry' }] }))
  assert.equal(globalWarning, ',,,,,,,,,,Catalog lookup failed: no provider registry')
})

test('the model list quotes commas, quotes and newlines', () => {
  const catalog = { groups: [{ id: 'relay,inc', name: 'R', models: [model({ id: 'a"b\nc' })] }] }
  const body = toModelListCsv(catalog, { hidden: [] })
  assert.ok(body.includes('"relay,inc"'))
  assert.ok(body.includes('"a""b\nc"'))
})

test('formula-looking model ids are defused for spreadsheets', () => {
  const catalog = {
    groups: [
      {
        id: 'relay',
        name: 'R',
        models: [
          model({ id: '=HYPERLINK("http://x","y")' }),
          model({ id: '@SUM(A1)' }),
          model({ id: '+cmd|calc' }),
        ],
      },
    ],
  }
  const body = toModelListCsv(catalog, { hidden: [] })
  // The exporter writes the id, not the display name; both leading = and @
  // are neutralised so Excel does not evaluate the cell.
  assert.ok(body.includes('"\'=HYPERLINK('), 'a leading = must be neutralised')
  assert.ok(body.includes("'@SUM(A1)"), 'a leading @ must be neutralised')
  assert.ok(body.includes("'+cmd|calc"), 'a leading + must be neutralised')
})

test('empty and malformed catalogs still produce a header', () => {
  assert.equal(rowsOf(toModelListCsv({ groups: [] }))[0].startsWith('provider,model'), true)
  assert.equal(rowsOf(toModelListCsv(undefined))[0].startsWith('provider,model'), true)
})
