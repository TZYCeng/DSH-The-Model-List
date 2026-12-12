/**
 * Model catalog CSV serialization with RFC 4180 quoting and CRLF rows.
 *
 * @module lib/export-csv
 */

import { hiddenIndex } from './visibility-identity.js'

/** Quote one CSV field, RFC 4180 style, and defuse spreadsheet formulas. */
function csvField(value) {
  if (value === null || value === undefined) return ''
  let text = String(value)
  // A leading =, +, -, @ or tab makes Excel/Sheets evaluate the cell. Model
  // ids come from a third-party relay, so they are not trusted input.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`
  return text
}

/** One row per model: visibility, kind, context window, modalities, sources. */
export function toModelListCsv(catalog, { hidden = [] } = {}) {
  const hiddenKeys = hiddenIndex(hidden)
  const rows = ['provider,model,hidden,kind,inputModalities,contextWindow,requestReasoning,referenceReasoning,reasoningSupported,sources,warning']
  const levels = (ladder) => Array.isArray(ladder?.efforts) ? ladder.efforts
    .map((effort) => typeof effort === 'string' ? effort : effort?.id)
    .filter((id) => typeof id === 'string' && id !== '') : []
  for (const group of catalog?.groups ?? []) {
    for (const model of group?.models ?? []) {
      const sources = model.sources ?? {}
      const reasoningSource = model.fieldEvidence?.reasoningEfforts?.source ?? sources.reasoningEfforts ?? sources.reasoning
      const request = Object.hasOwn(model, 'requestReasoning') ? model.requestReasoning
        : ['adapter', 'config'].includes(reasoningSource) ? model.reasoning : null
      const actual = levels(request)
      const display = levels(model.reasoning)
      const distinctDisplay = display.length !== actual.length || display.some((id, i) => id !== actual[i])
      const reference = [...new Set([...levels(model.referenceReasoning), ...(distinctDisplay ? display : [])])]
      rows.push(
        [
          group.id,
          model.id,
          hiddenKeys.hasRoute(group.id, model.id, model.kind, model.name) ? 1 : 0,
          model.kind ?? '',
          (model.inputModalities ?? []).join('|'),
          model.contextWindow ?? '',
          actual.join('|'),
          reference.join('|'),
          model.reasoningSupported === true ? 'yes' : model.reasoningSupported === false ? 'no' : '',
          `${sources.modalities ?? 'unknown'};${sources.context ?? 'unknown'};${sources.reasoning ?? 'unknown'}`,
          [model.reasoningWireDisabled === true ? 'Reasoning effort is disabled on the wire.' : '',
            typeof model.infoError === 'string' && model.infoError ? `Model capability lookup failed: ${model.infoError}` : ''].filter(Boolean).join(' '),
        ]
          .map(csvField)
          .join(','),
      )
    }
  }
  for (const failure of Array.isArray(catalog?.failures) ? catalog.failures : []) {
    if (typeof failure?.message !== 'string' || !failure.message) continue
    // Same column count as model rows, including when every provider failed.
    const provider = failure.id === '*' ? '' : failure.id
    rows.push([provider, ...Array(9).fill(''), `Catalog lookup failed: ${failure.message}`].map(csvField).join(','))
  }
  return `${rows.join('\r\n')}\r\n`
}
