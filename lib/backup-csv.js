/** Versioned, reversible CSV. The reporting CSV is intentionally not an import format.
 * JSON cells distinguish absent fields from false, off:null, [] and an empty model.
 * An empty configuration cell means inventory only: never materialize inferred facts.
 */
import { isDeepStrictEqual } from 'node:util'
import { sanitizeOverride } from './model-overrides.js'
import { PROVIDER_EFFORT_LEVELS } from './provider-write.js'

export const MAX_BACKUP_BYTES = 4 * 1024 * 1024
export const MAX_MODELS = 10000
export const CONFIG_FIELDS = ['input', 'contextWindow', 'reasoningEfforts']
const HEADER = 'dsh-the-model-list-backup,record,provider,model,configuration,manual,hidden'
const VERSION = '1'
export const routeId = (provider, model) => JSON.stringify([provider, model])
export const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
export function refuse(code, status = 400) {
  throw Object.assign(new Error(code), { backupError: code, status })
}

// No endpoints, expressions, credentials, raw profile objects, notes, or diagnostic
// text belong in this format. Also reject obvious pasted URLs/tokens in identities.
const sensitive = /(?:[a-z][a-z0-9+.-]*:\/\/|\b(?:bearer\s+|sk-[a-z0-9_-]{12,}|(?:api[_-]?key|authorization|token|password)\s*[:=]))/i
const bounded = (s, n) => typeof s === 'string' && s.length > 0 && s.length <= n && !s.includes('\0') && !sensitive.test(s)
export const validRoute = (provider, model) => bounded(provider, 512) && bounded(model, 1024) &&
  provider.trim() === provider && model.trim() === model && !['__proto__', 'constructor', 'prototype', '__jsExpr'].includes(provider)
export const validPreferences = list => Array.isArray(list) && list.length <= 30000 && list.every(s => bounded(s, 10000))

export function validConfig(config) {
  if (!record(config) || !Object.keys(config).every(key => CONFIG_FIELDS.includes(key))) return false
  const { input, contextWindow, reasoningEfforts: levels } = config
  if (input !== undefined && (!Array.isArray(input) || input.length > 2 || new Set(input).size !== input.length ||
    !input.every(item => item === 'text' || item === 'image'))) return false
  if (contextWindow !== undefined && (!Number.isSafeInteger(contextWindow) || contextWindow < 1)) return false
  return levels === undefined || levels === false || (record(levels) && Object.keys(levels).some(id => id !== 'off') &&
    Object.entries(levels).every(([id, value]) => PROVIDER_EFFORT_LEVELS.includes(id) &&
      (id === 'off' && value === null || bounded(value, 256) && value.trim() !== '')))
}

/** Export only normalized, supported local facts. Store revisions never travel. */
export function manualFields(entry) {
  if (!entry) return null
  const clean = sanitizeOverride(entry)
  if (!clean) refuse('manual')
  const { provider, model, updatedAt, ...facts } = clean
  if (facts.efforts) facts.efforts = facts.efforts.map(effort => effort.id)
  return facts
}

// Protect formulas *and* escape a literal leading apostrophe. The decoder
// removes exactly the one synthetic apostrophe. Quoting alone is not safe.
const formula = /^(?:'|[\t\r\n]|[\s\u0000-\u001f]*[=+@\-＝＋－＠])/u
function cell(value) {
  let text = String(value)
  if (formula.test(text)) text = "'" + text
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text
}
const unprotect = text => text.startsWith("'") && formula.test(text.slice(1)) ? text.slice(1) : text
const jsonCell = value => value == null ? '' : JSON.stringify(value)

export function encodeBackup({ rows, hidden }) {
  if (!validPreferences(hidden) || rows.length > MAX_MODELS) refuse('limit', 413)
  const lines = [HEADER, [VERSION, 'preferences', '', '', '', '', JSON.stringify(hidden)].map(cell).join(',')]
  for (const row of rows) {
    lines.push([VERSION, 'model', row.provider, row.model, jsonCell(row.config), jsonCell(row.manual), row.hidden ? '1' : '0'].map(cell).join(','))
  }
  const csv = `\uFEFF${lines.join('\r\n')}\r\n`
  if (Buffer.byteLength(csv) > MAX_BACKUP_BYTES) refuse('limit', 413)
  return csv
}

/** Strict RFC 4180 records, with LF and CR tolerated outside quoted cells. */
function *records(text) {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0
  while (i < text.length) {
    const row = []
    for (;;) {
      if (row.length >= 7) refuse('csv')
      let start = i
      if (text[i] === '"') {
        start = ++i
        for (;;) {
          i = text.indexOf('"', i)
          if (i < 0) refuse('csv')
          if (text[i + 1] !== '"') break
          i += 2
        }
        row.push(text.slice(start, i++).replaceAll('""', '"'))
      } else {
        while (i < text.length && !',\r\n'.includes(text[i])) {
          if (text[i] === '"') refuse('csv')
          i++
        }
        row.push(text.slice(start, i))
      }
      if (i === text.length) break
      const next = text[i++]
      if (next === ',') continue
      if (next !== '\r' && next !== '\n') refuse('csv')
      if (next === '\r' && text[i] === '\n') i++
      break
    }
    if (row.length !== 7) refuse('csv')
    yield row
  }
}

function parseJson(text) {
  try { return JSON.parse(text) } catch { refuse('csv') }
}

export function decodeBackup(text) {
  if (typeof text !== 'string' || !text || text.includes('\0') || text.includes('\ufffd')) refuse('csv')
  if (Buffer.byteLength(text) > MAX_BACKUP_BYTES) refuse('limit', 413)
  const input = records(text)
  const first = input.next().value
  if (!first || first.join(',') !== HEADER) refuse('version')
  const prefs = input.next().value
  if (prefs?.[0] !== VERSION) refuse('version')
  if (prefs[1] !== 'preferences' || prefs.slice(2, 6).some(Boolean)) refuse('csv')
  const hidden = parseJson(prefs[6])
  if (!validPreferences(hidden)) refuse('preferences')
  const rows = []
  const seen = new Set()
  for (const [version, type, p, m, configuration, local, hide] of input) {
    if (rows.length >= MAX_MODELS || configuration.length > 8192 || local.length > 8192) refuse('limit', 413)
    if (version !== VERSION) refuse('version')
    const provider = unprotect(p), model = unprotect(m)
    if (type !== 'model' || !validRoute(provider, model) || !['0', '1'].includes(hide)) refuse('csv')
    const key = routeId(provider, model)
    if (seen.has(key)) refuse('duplicate')
    seen.add(key)
    const config = configuration ? parseJson(configuration) : null
    if (configuration && !validConfig(config)) refuse('config')
    const manual = local ? parseJson(local) : null
    if (local && (!record(manual) || !isDeepStrictEqual(manualFields({ ...manual, provider, model }), manual))) refuse('manual')
    rows.push({ provider, model, config, manual, hidden: hide === '1' })
  }
  return { hidden, rows }
}
