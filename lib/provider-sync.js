/** Explicit, per-route model synchronization. Unlike a best-effort metadata probe,
 * a partial or ambiguous response must never become a replacement model list. */
import { isDeepStrictEqual } from 'node:util'
import { boundedOperation } from './async-operation.js'
import { readResponseText } from './http-body.js'
import { listingUrls, readProviderProfiles } from './provider-probe.js'
import { findSettingsEntry, isConfigExpression, ownAt, rawSettingsEntries } from './provider-write.js'

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const literal = value => !isConfigExpression(value) && (!value || typeof value !== 'object' || Object.values(value).every(literal))
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 1024 && id === id.trim() &&
  !/[\x00-\x1f\x7f\ufffd]/.test(id) && !['__proto__', 'constructor', 'prototype', '__jsExpr'].includes(id)
function refuse(code = 'SYNC_INVALID') { throw Object.assign(new Error('Provider sync not confirmed.'), { code }) }

// Match the native directory's four protocols. Native discovery itself reads
// just one page and drops malformed entries, so its normalized output cannot
// authorize deletions. Accept only complete listings and known wire shapes.
function validatePage(page, size) {
  if (!record(page)) refuse()
  for (const [key, value] of Object.entries(page)) {
    const name = key.replace(/[-_]/g, '').toLowerCase()
    if (/^(hasmore(pages|data)?|hasnext(page)?|more|truncated|partial|incomplete|is(truncated|partial|incomplete))$/.test(name) && value !== false) refuse()
    if (/^(complete|iscomplete)$/.test(name) && value !== true) refuse()
    if (/^(next.*|cursor|continuation.*|pagetoken|previous.*|prev|after|before)$/.test(name) && value != null && value !== '') refuse()
    if (/^(total|totalcount|totalitems|totalmodels|totalrecords)$/.test(name) && value !== size) refuse()
    if (/^(totalpages|pages|page|currentpage)$/.test(name) && value !== 1) refuse()
    if (name === 'offset' && value !== 0) refuse()
    if (/^(limit|pagesize|perpage)$/.test(name) && (!Number.isSafeInteger(value) || value <= size) &&
        page.has_more !== false && page.hasMore !== false && page.total !== size) refuse()
    if (['pagination', 'meta', 'links', 'paging'].includes(name) && value != null) validatePage(value, size)
  }
}

const MAX_PAGES = 32
const MAX_BYTES = 4 * 1024 * 1024
const MAX_MODELS = 10_000

// Only two protocols define a continuation here. Never resolve an upstream
// URL: the only value the next request inherits is an encoded query field.
function continuation(body, api, entries) {
  let cursor, fields
  if (api === 'anthropic-messages') {
    if (!Array.isArray(body.data) || typeof body.has_more !== 'boolean' ||
        (body.first_id !== undefined && body.first_id !== entries[0][0]) ||
        (body.last_id !== undefined && body.last_id !== entries.at(-1)[0])) refuse()
    if (body.has_more) cursor = body.last_id ?? refuse()
    fields = ['data', 'first_id', 'last_id', 'has_more']
  } else if (api === 'google-generative-ai') {
    cursor = body.nextPageToken
    fields = ['models', 'nextPageToken']
  }
  if (fields) {
    // Additional pagination hints, totals, URLs, or a second envelope are
    // ambiguous. Do not mix pagination conventions between pages.
    if (entries.length > 1000 || Object.keys(body).some(key => !fields.includes(key))) refuse()
    if (cursor !== undefined && (!validId(cursor) || /\s|:\/\/|^\/\//.test(cursor))) refuse()
  } else validatePage(body, entries.length)
  return cursor
}

function appendPage(body, api, { seen, models }) {
  if (!record(body) || body.error != null || body.errors != null ||
      (body.object !== undefined && body.object !== 'list') || (body.success !== undefined && body.success !== true) ||
      (body.ok !== undefined && body.ok !== true) || (body.code !== undefined && ![0, 200, '0', '200'].includes(body.code)) ||
      (body.status !== undefined && ![200, '200', 'success', 'ok'].includes(body.status))) refuse()
  const google = api === 'google-generative-ai'
  let entries
  if (google) {
    if (!Array.isArray(body.models) || Object.hasOwn(body, 'data')) refuse()
    entries = body.models.map(row => [row?.name?.replace(/^models\//, ''), row])
  } else if (Array.isArray(body.data) && !Object.hasOwn(body, 'models')) {
    entries = body.data.map(row => [row?.id, row])
  } else if (record(body.models) && !Object.hasOwn(body, 'data')) {
    entries = Object.entries(body.models)
  } else refuse()
  if (!entries.length || entries.length + seen.size > MAX_MODELS) refuse()
  const cursor = continuation(body, api, entries)
  for (const [id, row] of entries) {
    if (!record(row) || !validId(id) || seen.has(id)) refuse()
    seen.add(id)
    if (google && row.supportedGenerationMethods !== undefined) {
      const methods = row.supportedGenerationMethods
      if (!Array.isArray(methods) || !methods.length || !methods.every(validId)) refuse()
      if (!methods.includes('generateContent')) continue
    }
    // Only allow native, declarative fields on newly advertised models. A
    // remote response never supplies provider settings or per-model headers.
    const model = { id }
    const name = google ? row.displayName : row.name ?? row.display_name ?? row.displayName
    if (name !== id && validId(name)) model.name = name
    const context = row.inputTokenLimit ?? row.contextWindow ?? row.context_window ?? row.context_length ?? row.max_input_tokens ?? row.limit?.context
    const output = row.outputTokenLimit ?? row.maxOutputTokens ?? row.max_output_tokens ?? row.maxTokens ?? row.max_tokens ?? row.limit?.output ?? row.top_provider?.max_completion_tokens
    if (Number.isSafeInteger(context) && context > 0) model.contextWindow = context
    if (Number.isSafeInteger(output) && output > 0) model.maxTokens = output
    models.set(id, model)
  }
  return cursor
}

async function readListing(target, credentials, fetchImpl, guard, signal) {
  const { api, headers: configured, apiKeyEnv, urls } = target
  const headers = new Headers(configured)
  headers.set('accept', 'application/json')
  if (api === 'anthropic-messages') headers.set('anthropic-version', '2023-06-01')
  if (apiKeyEnv !== undefined) {
    guard()
    const key = (await credentials.resolve(apiKeyEnv))?.value?.trim()
    if (!key || !/^[\x21-\x7e]+$/.test(key)) refuse()
    if (api === 'anthropic-messages') headers.set('x-api-key', key)
    else if (api === 'google-generative-ai') headers.set('x-goog-api-key', key)
    else headers.set('authorization', `Bearer ${key}`)
  }
  const seen = new Set(), cursors = new Set(), models = new Map()
  let remaining = MAX_BYTES
  for (const endpoint of urls) {
    const url = new URL(endpoint)
    for (let page = 0; page < MAX_PAGES; page++) {
      guard()
      const response = await fetchImpl(url.href, { method: 'GET', headers, redirect: 'error', credentials: 'omit', cache: 'no-store', signal })
      const sameTarget = !response.redirected && (!response.url || response.url === url.href)
      if (!sameTarget || response.status !== 200 || response.headers.has('content-range') || response.headers.has('link') ||
          ['x-next-page', 'x-next-cursor', 'x-next-page-token', 'x-continuation-token', 'x-has-more', 'x-total-pages'].some(key => response.headers.has(key))) {
        void response.body?.cancel().catch(() => {})
        if (sameTarget && response.status === 404 && page === 0) break
        refuse()
      }
      // Count bytes before decoding, including a possible UTF-8 BOM. The
      // shared reader still enforces its ceiling and cancels stalled streams.
      const stream = response.body?.pipeThrough(new TransformStream({ transform(chunk, controller) {
        remaining -= chunk.byteLength
        controller.enqueue(chunk)
      } }))
      if (!stream) refuse()
      const before = remaining
      const text = await readResponseText({ body: stream, headers: response.headers }, before, signal)
      if (text.includes('\ufffd') || (response.headers.has('content-length') && !response.headers.has('content-encoding') &&
          Number(response.headers.get('content-length')) !== before - remaining)) refuse()
      const cursor = appendPage(JSON.parse(text), api, { seen, models })
      const total = response.headers.get('x-total-count')
      if (total !== null && (cursor !== undefined || Number(total) !== seen.size)) refuse()
      if (cursor === undefined) {
        if (!models.size) refuse()
        return models
      }
      if (cursors.has(cursor) || remaining <= 0 || seen.size >= MAX_MODELS || page + 1 === MAX_PAGES) refuse()
      cursors.add(cursor)
      url.searchParams.set(api === 'google-generative-ai' ? 'pageToken' : 'after_id', cursor)
    }
  }
  refuse()
}

export function createProviderSync({ llm, settings, configEditor, credentials, fetch: fetchImpl = globalThis.fetch,
  timeoutMs = 20_000, refreshAfterWrite }) {
  const lifetime = new AbortController()
  const active = new Set()
  function candidates(onlyProvider) {
    const result = new Map()
    if (lifetime.signal.aborted || !(llm?.adapters instanceof Map) || typeof settings?.mutate !== 'function' || typeof fetchImpl !== 'function') return result
    const descriptors = settings.describe()
    // One coherent local directory and Loader snapshot per guard. Avoid
    // reloading all profile layers for each individual ownership check.
    const rows = configEditor.configuration()
    const editor = { configuration: () => rows }
    const raw = rawSettingsEntries(editor)
    const directory = llm.listConfigurableProviders()
    const registry = { adapters: llm.adapters, listConfigurableProviders: () => directory }
    const profiles = readProviderProfiles(descriptors, { llm: registry, configEditor: editor, onlyProvider })
    for (const [id, profile] of profiles) {
      const { namespace, settingsPath, api, apiKeyEnv, headers, adapterSnapshot } = profile
      if (!validId(id) || profile.catalogProvider !== false || !adapterSnapshot || !profile.declaredApi ||
          !directory.some(row => row.provider === id && row.declared === true && row.settingsNs === namespace)) continue
      const entry = findSettingsEntry(descriptors, id, namespace, raw)
      const declared = ownAt(entry?.raw?.current, settingsPath)
      const user = ownAt(entry?.raw?.override, settingsPath)
      // A provider row from another bundle or an inherited route is not a
      // user-created provider, even if the user adjusted one of its models.
      if (!record(declared) || !record(user) || entry.raw.name !== '@deepseek-ai/dsh-llm-pi-ai' ||
          !record(entry.raw.inherited) || ownAt(entry.raw.inherited, settingsPath) !== undefined ||
          declared.api !== api || declared.baseURL !== profile.baseURL || declared.apiKeyEnv !== apiKeyEnv ||
          !Number.isSafeInteger(entry.revision) || !literal(declared) || !literal(user) ||
          !isDeepStrictEqual(user, declared) || !['api', 'baseURL', 'apiKeyEnv'].every(field => declared[field] === entry.profile[field]) ||
          // Schemastery projects an omitted dict as {}, including on the live adapter.
          !isDeepStrictEqual(declared.headers ?? {}, entry.profile.headers ?? {}) || Object.keys(declared.modelOverrides ?? {}).length) continue
      const urls = listingUrls(profile.baseURL, api)
      if (!urls.length || (declared.apiKeyEnv !== undefined && (!apiKeyEnv || typeof credentials?.resolve !== 'function')) ||
          Object.keys(headers).some(name => /^(cookie2?|host|proxy-authorization|content-length|transfer-encoding|connection)$/i.test(name))) continue
      const models = declared.models ?? []
      if (!Array.isArray(models) || models.some(model => !validId(model?.id)) || new Set(models.map(m => m.id)).size !== models.length ||
          !isDeepStrictEqual(models.map(m => m.id), (entry.models ?? []).map(m => m.id))) continue
      const name = directory.find(row => row.provider === id)?.displayName
      result.set(id, { id, name: validId(name) ? name : id, namespace, registration: llm.adapters.get(id), adapterSnapshot,
        revision: entry.revision, path: [...settingsPath, 'models'], api, apiKeyEnv, headers, urls, models: structuredClone(models) })
    }
    return result
  }
  function list() {
    try { return [...candidates().values()].map(({ id, name }) => ({ id, name })) } catch { return [] }
  }
  async function run(id, parent) {
    if (!validId(id) || lifetime.signal.aborted) refuse('SYNC_UNSUPPORTED')
    if (active.has(id)) refuse('SYNC_CONFLICT')
    active.add(id)
    try {
      const signal = parent ? AbortSignal.any([parent, lifetime.signal]) : lifetime.signal
      signal.throwIfAborted()
      const target = candidates(id).get(id)
      if (!target) refuse('SYNC_UNSUPPORTED')
      const deadline = performance.now() + timeoutMs
      const guard = local => {
        local.throwIfAborted()
        const current = candidates(id).get(id)
        if (!current || current.registration !== target.registration || current.adapterSnapshot !== target.adapterSnapshot ||
            !isDeepStrictEqual(current, target)) refuse('SYNC_CONFLICT')
        // Synchronous parsing and local ownership checks can delay timer callbacks.
        if (performance.now() >= deadline) refuse('TIMEOUT')
      }
      const advertised = await boundedOperation(local => readListing(target, credentials, fetchImpl, () => guard(local), local),
        { signal, timeoutMs, label: 'provider listing' })
      const retained = target.models.filter(model => advertised.delete(model.id))
      const counts = { added: advertised.size, removed: target.models.length - retained.length, kept: retained.length }
      const value = [...retained, ...advertised.values()]
      guard(signal)
      if (counts.added || counts.removed) {
        try { await settings.mutate(target.namespace, [{ op: 'set', path: target.path, value }], target.revision) }
        catch { refuse('SYNC_CONFLICT') }
        refreshAfterWrite?.()
        const after = candidates(id).get(id)
        if (!after || after.namespace !== target.namespace || !isDeepStrictEqual(after.models, value)) refuse('SYNC_CONFLICT')
      }
      return counts
    } finally { active.delete(id) }
  }
  return { list, run, dispose: () => lifetime.abort() }
}
