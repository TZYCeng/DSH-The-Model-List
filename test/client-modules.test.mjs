/**
 * Pure client modules: they import with plain ESM and run under `node --test`
 * without React, the DOM, or the bundle step.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import {
  bucketTotalOf,
  checkerRoutesOf,
  computeFilteredGroups,
  countKinds,
  formatTokens,
} from '../client-src/pure.mjs'
import { DICT } from '../client-src/dict.mjs'
import { defaultEffortName, kindLabel } from '../client-src/format.mjs'
import { capabilityTags } from '../client-src/tags.mjs'
import { MODEL_KINDS } from '../lib/capability-catalog.js'
import { CSS } from '../client-src/css.mjs'
import { catalogAdvertisesBulk, createCatalog, createOverrides, overrideIdentity, createVerifyApi, createBulkEffortsApi } from '../client-src/catalog-store.mjs'
import { createSubagentDescriptionsApi } from '../client-src/optional/subagent-descriptions.mjs'
import { request, mirror, failureText } from '../client-src/catalog-resource.mjs'
import { CHECKER_EN, CHECKER_ZH } from '../client-src/checker-dict.mjs'
import { SUPPORT_DICT } from '../client-src/support-dict.mjs'
import { patchDirectoryStore } from '../client-src/composer-filter.mjs'

test('formatTokens rounds into K/M readings', () => {
  assert.equal(formatTokens(0), '0')
  assert.equal(formatTokens(999), '999')
  assert.equal(formatTokens(4096), '4.1K')
  // The same decimal convention the context tag has always used.
  assert.equal(formatTokens(1_000_000), '1M')
  assert.equal(formatTokens(1_048_576), '1M')
  assert.equal(formatTokens(33637594), '33.6M')
})

test('defaultEffortName tolerates malformed effort entries', () => {
  assert.equal(defaultEffortName({ defaultEffort: 'high', efforts: [undefined, null, 'low', { id: 'high', name: 'High' }] }), 'High')
  assert.equal(defaultEffortName({ defaultEffort: 'low', efforts: [undefined, null, 'low'] }), 'low')
})

test('capability tags tolerate malformed effort entries', () => {
  const model = {
    kind: 'chat',
    reasoning: { efforts: [undefined, null, { id: 'high', name: 'High' }], defaultEffort: 'high' },
    requestReasoning: { efforts: [undefined, { id: 'high', name: 'High' }], defaultEffort: 'high' },
    reasoningSupported: true,
  }
  assert.doesNotThrow(() => capabilityTags(model, key => key))
})

test('bucketTotalOf tolerates partial buckets', () => {
  assert.equal(bucketTotalOf([1, 2]), 3)
  assert.equal(bucketTotalOf(undefined), 0)
  assert.equal(bucketTotalOf([1, null, 2]), 3)
})

/** Minimal model records used by the filter tests below. */
function model(id, kind, extra = {}) {
  return { id, name: id, kind, ...extra }
}

function group(id, models) {
  return { id, name: id, models }
}

test('computeFilteredGroups applies keyword, kind, capability and context filters', () => {
  const groups = [
    group('relay', [
      model('grok-4.7', 'chat', { inputModalities: ['text', 'image'], reasoningSupported: true, contextWindow: 500000 }),
      model('sora-2', 'video'),
      model('deepseek-v3', 'chat', { contextWindow: 64000 }),
    ]),
    group('builtin', [model('claude-5', 'chat', { inputModalities: ['text'] })]),
  ]
  assert.equal(computeFilteredGroups(groups, { filter: 'all' }).length, 2)
  const images = computeFilteredGroups(groups, { filter: 'video' })
  assert.equal(images.length, 1)
  assert.equal(images[0].models.length, 1)
  const multimodal = computeFilteredGroups(groups, { multimodalOnly: true })
  assert.deepEqual(multimodal.map((g) => g.id), ['relay'])
  const reasoning = computeFilteredGroups(groups, { reasoningOnly: true })
  assert.equal(reasoning[0].models.length, 1)
  const context = computeFilteredGroups(groups, { minContext: 100000 })
  assert.equal(context[0].models.length, 1)
  const needle = computeFilteredGroups(groups, { query: 'SORA' })
  assert.equal(needle.length, 1)
  assert.equal(computeFilteredGroups(groups, { query: 'no-such-model' }).length, 0)
})

test('visibility uses provider-scoped hidden keys and combines with all capability filters', () => {
  const capable = { inputModalities: ['text', 'image'], reasoningSupported: true, contextWindow: 200000 }
  const groups = [
    group('relay', [model('foo', 'chat', capable), model('foo-small', 'chat', { ...capable, contextWindow: 1000 }), model('foo-video', 'video', capable)]),
    group('second', [model('foo', 'chat', capable), model('foo-text', 'chat', { ...capable, inputModalities: ['text'] })]),
  ]
  const hidden = new Set(['relay/foo', 'relay/foo-small', 'relay/foo-video', 'second/foo-text'])
  const options = { filter: 'chat', query: ' FOO ', multimodalOnly: true, reasoningOnly: true, minContext: 128000, hidden }
  const selections = (visibility) => computeFilteredGroups(groups, { ...options, visibility })
    .map((entry) => [entry.id, entry.models.map((item) => item.id)])
  assert.deepEqual(selections('all'), [['relay', ['foo']], ['second', ['foo']]])
  assert.deepEqual(selections('enabled'), [['second', ['foo']]])
  assert.deepEqual(selections('disabled'), [['relay', ['foo']]])
  assert.equal(hidden.size, 4)
})

test('embedding, audio and decision have separate counts and filters, outside Other', () => {
  const models = [model('a', 'chat'), model('b', 'image'), model('c', 'video'), model('d', 'embedding'), model('e'), model('f', 'rerank'), model('g', 'audio'), model('h', 'decision')]
  assert.deepEqual(countKinds(models), { chat: 2, image: 1, video: 1, audio: 1, embedding: 1, decision: 1, other: 1 })
  const groups = [group('relay', models)]
  for (const [filter, id] of [['embedding', 'd'], ['other', 'f'], ['audio', 'g'], ['decision', 'h']]) {
    assert.deepEqual(computeFilteredGroups(groups, { filter })[0].models.map(m => m.id), [id])
  }
})

test('all supported manual model types have a label in both locales', () => {
  for (const dict of [DICT.en, DICT.zh]) {
    const labels = MODEL_KINDS.map(kind => kindLabel(kind, key => dict[key] ?? key))
    assert.equal(new Set(labels).size, MODEL_KINDS.length)
    assert.ok(!labels.includes(dict['tag.kind.unknown']))
    assert.equal(dict['tag.kind.embedding'], dict['page.filter.embedding'])
  }
})

test('checkerRoutesOf keeps only routes with models', () => {
  const routes = checkerRoutesOf([
    group('relay', [model('a', 'chat')]),
    { id: 'empty', models: [] },
  ])
  assert.deepEqual(routes, [{ id: 'relay', name: 'relay' }])
})

test('DICT keeps zh and en in lock-step and translates the new panels', () => {
  const zh = Object.keys(DICT.zh)
  const en = Object.keys(DICT.en)
  assert.deepEqual(zh.sort(), en.sort())
  assert.ok(zh.includes('export.models'))
  assert.ok(zh.includes('group.draftPending'))
  assert.ok(zh.includes('checker.writeBack'))
  assert.ok(zh.includes('source.snapshot'))
  assert.notEqual(DICT.zh['export.models'], DICT.en['export.models'])
  assert.ok(CSS.includes('mvp_exportStatus') && CSS.includes('mvp_checker'))
})

test('the provider footer localizes only the installed version and the two GitHub links', () => {
  for (const locale of [SUPPORT_DICT.zh, SUPPORT_DICT.en]) {
    assert.deepEqual(Object.keys(locale).sort(), ['support.current', 'support.issues', 'support.star'])
    assert.ok(locale['support.current'])
    assert.match(locale['support.issues'], /GitHub/)
    assert.match(locale['support.star'], /GitHub/)
    assert.match(locale['support.star'], /Star/)
  }
  assert.notEqual(SUPPORT_DICT.zh['support.current'], SUPPORT_DICT.en['support.current'])
})

test('every dictionary placeholder is spelled the same in zh and en', () => {
  const placeholders = (value) =>
    new Set([...String(value).matchAll(/\{(\w+)\}/g)].map((match) => match[1]))
  const drift = []
  for (const key of Object.keys(DICT.zh)) {
    const left = placeholders(DICT.zh[key])
    const right = placeholders(DICT.en[key])
    for (const name of left) if (!right.has(name)) drift.push(`${key}: zh-only {${name}}`)
    for (const name of right) if (!left.has(name)) drift.push(`${key}: en-only {${name}}`)
  }
  assert.deepEqual(drift, [])
})

test('checker progress and token labels interpolate separate values', () => {
  for (const locale of [DICT.zh, DICT.en]) {
    assert.match(locale['checker.progress'], /\{processed\}\/\{total\}/)
    assert.doesNotMatch(locale['checker.progress'], /\{tokens\}/)
    assert.match(locale['checker.tokens'], /\{tokens\}/)
  }
})

test('the verify store starts and cancels through the same-origin route', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    if (init?.method === undefined) {
      return {
        ok: true,
        json: async () => ({
          ok: true,
          value: { state: { running: false, done: 3, total: 3 }, learned: { models: 3 } },
        }),
      }
    }
    return {
      ok: true,
      json: async () => ({
        ok: true,
        value: { accepted: true, state: { runId: 'run-1', running: true, done: 1, total: 3, phase: 'verifying' } },
      }),
    }
  }
  // `fetch` is a browser global; the store reads it lazily per call. We swap
  // it for the duration of the test the way page code cannot.
  const originalFetch = globalThis.fetch
  globalThis.fetch = fetchImpl
  try {
    const verify = createVerifyApi()
    await verify.load()
    assert.equal(verify.getSnapshot().snapshot.state.done, 3)
    const started = await verify.start({ provider: 'relay', model: 'checker-x' })
    assert.equal(started.state.running, true)
    assert.equal(calls.every((call) => String(call.url).includes('/api/dsh-the-model-list/verify')), true)
    const startCall = calls.find((call) => call.init?.method === 'POST')
    assert.deepEqual(JSON.parse(startCall.init.body), { provider: 'relay', model: 'checker-x' })

  } finally {
    globalThis.fetch = originalFetch
  }
})

test('verify start supersedes a stale GET and skips polls until the POST settles', async (t) => {
  const response = (value) => ({ ok: true, json: async () => ({ ok: true, value }) })
  const old = Promise.withResolvers()
  const post = Promise.withResolvers()
  const pendingReads = [old.promise, Promise.resolve(response({ state: { running: true, processed: 2 } }))]
  t.mock.method(globalThis, 'fetch', (_url, init) =>
    init.method === 'POST' ? post.promise : pendingReads.shift())
  const verify = createVerifyApi()
  const stale = verify.load()
  await Promise.resolve()
  const start = verify.start({ provider: 'relay', model: 'checker', fullScan: true })
  assert.equal(verify.getSnapshot().pending, true)
  await verify.load()
  assert.equal(pendingReads.length, 1, 'GET is not sent during POST')
  post.resolve(response({ accepted: true, state: { runId: 'run-1', running: true, processed: 0 } }))
  await start
  assert.equal(verify.getSnapshot().pending, false)
  assert.equal(verify.getSnapshot().snapshot.state.running, true)
  old.resolve(response({ state: { running: false } }))
  await stale
  assert.equal(verify.getSnapshot().snapshot.state.running, true)
  await verify.load()
  assert.equal(verify.getSnapshot().snapshot.state.processed, 2)
})

test('verify cancel supersedes stale GET errors without exposing a ghost run', async (t) => {
  const response = (value) => ({ ok: true, json: async () => ({ ok: true, value }) })
  const old = Promise.withResolvers()
  let requests = 0
  t.mock.method(globalThis, 'fetch', (_url, init) => {
    if (init.method === 'POST') {
      assert.deepEqual(JSON.parse(init.body), { cancel: true, runId: 'run-1' })
      return Promise.resolve(response({ state: { runId: 'run-1', running: false, phase: 'cancelled' } }))
    }
    requests += 1
    return requests === 1 ? Promise.resolve(response({ state: { runId: 'run-1', running: true } })) : old.promise
  })
  const verify = createVerifyApi()
  await verify.load()
  const stale = verify.load()
  await Promise.resolve()
  await verify.cancel('run-1')
  old.reject(new Error('obsolete poll failed'))
  await stale
  assert.equal(verify.getSnapshot().snapshot.state.phase, 'cancelled')
  assert.equal(verify.getSnapshot().error, null)
})

const json = value => Response.json({ ok: true, value })
const countsOf = rows => Object.fromEntries(['pending', 'written', 'skipped', 'failed'].map(k => [k, rows.filter(r => r.status === k).length]))
const emptyBulk = () => ({ enabled: false, running: false, rows: [], counts: countsOf([]) })
const tick = () => new Promise(setImmediate)

test('subagent descriptions save only the displayed Host and native revisions', async t => {
  const original = { instance: 'host-a', revision: 3, nativeRevision: 9, writable: true, enabled: false,
    nativeAvailable: true, nativeEnabled: true, routes: [{ provider: 'x', model: 'lab/m', description: '' }] }
  const edit = { provider: 'x', model: 'lab/m', description: 'Code review' }
  let visible = original
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/dsh-the-model-list/subagent-descriptions')
    calls.push(init.method === 'POST' ? JSON.parse(init.body) : 'GET')
    if (init.method === 'POST') return json({ ...visible, revision: 4, enabled: true, routes: [edit] })
    return json(visible)
  })
  const api = createSubagentDescriptionsApi({ request, mirror, failureText, overrideIdentity })
  t.after(() => api.dispose())
  await api.load()
  const before = api.getSnapshot()
  await api.save({ enabled: true, edits: [edit] }, before)
  assert.deepEqual(api.getSnapshot().snapshot.routes, [edit])
  await assert.rejects(api.save({ enabled: false }, before), { status: 409 })
  const after = api.getSnapshot()
  visible = { ...after.snapshot, nativeRevision: 10 }
  await api.load()
  await assert.rejects(api.save({ enabled: false }, after), { status: 409 })
  assert.deepEqual(calls, ['GET', { enabled: true, edits: [edit], instance: 'host-a', expectedRevision: 3,
    expectedNativeRevision: 9 }, 'GET'])
})

test('a reconnect aborts an in-flight subagent description save and cannot replay it', async t => {
  const initial = { instance: 'host-a', revision: 1, nativeRevision: 0, writable: true, enabled: false,
    nativeAvailable: true, nativeEnabled: false, routes: [] }
  const receipt = Promise.withResolvers()
  let post
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (init.method === 'POST') { post = init; return receipt.promise }
    return json(initial)
  })
  const api = createSubagentDescriptionsApi({ request, mirror, failureText, overrideIdentity })
  t.after(() => api.dispose())
  await api.load()
  const before = api.getSnapshot()
  const pending = assert.rejects(api.save({ enabled: true }, before), { name: 'AbortError' })
  await api.invalidate({ reset: true }); await pending
  assert.equal(post.signal.aborted, true)
  receipt.resolve(json({ ...initial, enabled: true, revision: 2 })); await tick()
  assert.equal(api.getSnapshot().snapshot, null)
  assert.equal(api.getSnapshot().lostReply, true)
  await assert.rejects(api.save({ enabled: true }, before), { status: 409 })
  api.clearLostReply()
  assert.equal(api.getSnapshot().lostReply, false)
})

test('unobserved invalidations stay lazy; the first subscriber loads one current generation, then an obsolete body cannot publish', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', (url, init) => { const d = Promise.withResolvers(); calls.push({ ...d, url, init }); return d.promise })
  const stores = [createCatalog({}), createOverrides(), createVerifyApi(), createBulkEffortsApi()]
  t.after(() => stores.forEach(s => s.dispose()))
  const values = [{ groups: [{ id: 'current', models: [] }] }, { overrides: [], revisions: [] }, { state: { runId: 'new' } }, emptyBulk()]
  for (const [i, s] of stores.entries()) {
    const base = calls.length
    await s.invalidate({ fresh: true }); await s.invalidate({ reset: true }); await tick()
    assert.equal(calls.length, base, 'global event does not read an unobserved store')
    const off = s.subscribe(() => {}); const offAgain = s.subscribe(() => {})
    assert.equal(calls.length, base + 1, 'subscribers share the request')
    const stale = s.load(), old = calls.at(-1)
    // Coalesce several notices in one turn; only interested stores are reloaded.
    void s.invalidate({ fresh: true }); const refreshed = s.invalidate({ reset: true }); await tick()
    assert.equal(old.init.signal.aborted, true); assert.equal(calls.length, base + 2)
    calls.at(-1).resolve(json(values[i])); await refreshed
    const accepted = s.getSnapshot(); assert.equal(accepted.epoch, 2); assert.equal(accepted.status, 'ready')
    old.resolve(json({ bad: 'stale payload' })); await stale; await tick(); assert.equal(s.getSnapshot(), accepted)
    off(); offAgain(); await s.invalidate(); assert.equal(calls.length, base + 2)
    const end = s.subscribe(() => {}); assert.equal(calls.length, base + 3, 'a new visit reloads')
    const last = calls.at(-1); end(); assert.ok(last.init.signal.aborted); last.resolve(json(values[i])); await tick()
  }
})

test('a stale run ID is never substituted with a newer one, and cancellation sends the exact known ID only', async t => {
  const posts = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (init.method === 'POST') posts.push(JSON.parse(init.body))
    return json({ state: { runId: 'newer', running: !init.method, phase: init.method ? 'cancelled' : 'verifying' } })
  })
  const v = createVerifyApi(); t.after(() => v.dispose()); await v.load()
  await assert.rejects(v.cancel('older'), { status: 409 }); await assert.rejects(v.cancel(), { status: 409 })
  assert.deepEqual(posts, []); await v.cancel('newer'); assert.deepEqual(posts, [{ cancel: true, runId: 'newer' }])
  await v.invalidate({ reset: true }); await assert.rejects(v.cancel('newer'), { status: 409 })
  assert.equal(posts.length, 1, 'old-Host cancellation cannot hit the new Host before its first read')
})

test('a stalled POST body releases pending and aborts transport even when the underlying promise never rejects', async t => {
  const body = Promise.withResolvers(), calls = []
  t.mock.method(globalThis, 'fetch', (_url, init) => { calls.push(init); return { ok: true, json: () => body.promise } })
  const api = createVerifyApi({ timeoutMs: 15 }); t.after(() => api.dispose())
  const posted = api.start({ mode: 'public' }); assert.ok(api.getSnapshot().pending)
  await assert.rejects(posted, { name: 'TimeoutError' }); assert.equal(api.getSnapshot().pending, false)
  assert.equal(calls.length, 1); assert.ok(calls[0].signal.aborted)
  body.resolve({ ok: true, value: { state: { runId: 'obsolete' } } }); await tick(); assert.equal(api.getSnapshot().snapshot, null)
})

test('bulk switch posts only the action to the same-origin Host and preserves complete per-route results', async t => {
  const rows = [{ provider: 'a/b', model: 'c', status: 'written', writtenInput: ['text', 'image'], writtenEfforts: ['high'] },
    { provider: 'a', model: 'b/c', status: 'skipped', reason: 'awaiting-evidence' }]
  const receipt = { enabled: true, running: false, rows, counts: countsOf(rows) }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, init }); const action = init.body && JSON.parse(init.body).action
    return json(action === 'enable' ? receipt : emptyBulk())
  })
  const s = createBulkEffortsApi({ canEnableBulk: () => true }); t.after(() => s.dispose()); await s.load()
  assert.equal(s.preview, undefined)
  await s.enable(); assert.deepEqual(s.getSnapshot().snapshot.rows, rows); await s.disable()
  assert.deepEqual(calls.map(c => c.init.body ? JSON.parse(c.init.body) : 'GET'), ['GET', { action: 'enable' }, { action: 'disable' }])
  assert.ok(calls.every(c => c.url === '/api/dsh-the-model-list/bulk-efforts' && c.init.credentials === 'same-origin' && c.init.signal instanceof AbortSignal))
  for (const corrupt of [[rows[0], rows[0]], [null, rows[1]], [{ ...rows[0], status: 'new-status' }, rows[1]]]) {
    receipt.rows = corrupt
    await assert.rejects(s.enable(), /Incomplete bulk capability receipt/)
    assert.equal(s.getSnapshot().status, 'error'); assert.equal(s.getSnapshot().pending, false)
    assert.equal(s.getSnapshot().mayBeEnabled, true)
    await s.disable()
  }
})

test('resetting while bulk enable is in flight clears the old Host state, preserves only an uncertainty notice and ignores the delayed Host', async t => {
  const deferred = Promise.withResolvers()
  const posts = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => { if (init.method === 'POST') { posts.push(init); return deferred.promise }; return json(emptyBulk()) })
  const s = createBulkEffortsApi({ canEnableBulk: () => true }); t.after(() => s.dispose()); const off = s.subscribe(() => {}); await s.load()
  const submitting = assert.rejects(s.enable(), { name: 'AbortError' })
  await s.invalidate({ reset: true }); await submitting
  assert.equal(s.getSnapshot().lostReply, true); assert.equal(s.getSnapshot().snapshot.enabled, false)
  assert.equal(posts.length, 1); assert.ok(posts[0].signal.aborted)
  deferred.resolve(json({ ...emptyBulk(), enabled: true })); await tick(); assert.equal(s.getSnapshot().snapshot.enabled, false)
  s.clearLostReply(); assert.equal(s.getSnapshot().lostReply, false); off()
})

test('a new bulk enable requires live Host catalog advertisement; known active state still permits disable', async t => {
  const active = { ...emptyBulk(), enabled: true, running: true }
  let mode = 'active'
  const posts = []
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (init.method === 'POST') { posts.push(JSON.parse(init.body)); return json(emptyBulk()) }
    return mode === 'active' ? json(active) : new Response(null, { status: 503 })
  })
  const advertised = { source: 'host', status: 'ready', learned: { features: ['bulkEfforts'] } }
  let catalog = advertised
  const s = createBulkEffortsApi({ canEnableBulk: () => catalogAdvertisesBulk(catalog) }); t.after(() => s.dispose())
  await s.load(); assert.equal(s.getSnapshot().snapshot.enabled, true)
  mode = 'failure'; catalog = { ...advertised, status: 'error' }; await s.load()
  assert.equal(s.getSnapshot().status, 'error'); assert.equal(s.getSnapshot().snapshot.enabled, true)
  await s.disable(); assert.equal(s.getSnapshot().snapshot.enabled, false)
  for (catalog of [{ ...advertised, source: 'catalog' }, { ...advertised, status: 'error' }, { ...advertised, learned: { features: [] } }]) {
    await assert.rejects(s.enable(), /not available/)
    await assert.rejects(s.disable(), /not known to be on/)
  }
  assert.deepEqual(posts, [{ action: 'disable' }])
})

test('a lost same-Host enable receipt can stop future fills, but connection reset clears the old Host state', async t => {
  const posts = []
  let old = false
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (!init.method) return old ? new Response(null, { status: 404 }) : json(emptyBulk())
    const body = JSON.parse(init.body); posts.push(body)
    if (body.action === 'enable') throw new Error('lost transport')
    return json(emptyBulk())
  })
  let advertised = true
  const s = createBulkEffortsApi({ canEnableBulk: () => advertised }); t.after(() => s.dispose()); await s.load()
  await assert.rejects(s.enable(), /lost transport/)
  assert.equal(s.getSnapshot().snapshot.enabled, false, 'a missing reply does not confirm enable')
  assert.equal(s.getSnapshot().mayBeEnabled, true)
  advertised = false; old = true; await s.load()
  assert.equal(s.getSnapshot().mayBeEnabled, true, 'an endpoint disappearing after good status is not a successful disable')
  await s.disable(); assert.equal(s.getSnapshot().mayBeEnabled, false)
  advertised = true; await assert.rejects(s.enable(), /lost transport/)
  await s.invalidate({ reset: true }); await s.load()
  assert.equal(s.getSnapshot().available, false, 'a first 404 is an unsupported Host, not an action failure')
  assert.equal(s.getSnapshot().error, null)
  assert.equal(s.getSnapshot().mayBeEnabled, false)
  await assert.rejects(s.disable(), /not known to be on/)
  assert.deepEqual(posts, [{ action: 'enable' }, { action: 'disable' }, { action: 'enable' }])
})

test('the checker dictionary explains both capabilities, persisted changes and individual outcomes in both languages', () => {
  assert.deepEqual(Object.keys(CHECKER_ZH).sort(), Object.keys(CHECKER_EN).sort())
  for (const language of [CHECKER_ZH, CHECKER_EN]) {
    for (const key of ['offHint', 'onHint', 'stop', 'receiptList', 'writtenInput', 'writtenLevels', 'inputReason', 'effortReason']) {
      assert.ok(language['bulk.' + key])
    }
    for (const status of ['pending','written','skipped','failed']) assert.ok(language['bulk.status.' + status])
  }
  assert.match(CHECKER_ZH['bulk.title'], /批量/)
  assert.match(CHECKER_ZH['bulk.scope'], /输入.*上下文.*思考档位/)
  assert.match(CHECKER_EN['bulk.title'], /bulk/i)
  assert.match(CHECKER_EN['bulk.scope'], /input.*context.*reasoning/i)
  assert.match(CHECKER_EN['bulk.onHint'], /(?:saved|remain|kept|undo|stay)/i)
})

test('patchDirectoryStore rewrites snapshots in place and restores', () => {
  const groups = [
    { id: 'relay', models: [{ id: 'model-a' }, { id: 'model-b' }] },
    { id: 'gone', models: [{ id: 'model-gone' }] },
  ]
  let base = { groups, current: { provider: 'relay', model: 'model-b' } }
  let listeners = []
  const store = {
    getSnapshot: () => base,
    subscribe(listener) {
      listeners.push(listener)
      return () => {
        listeners = listeners.filter((entry) => entry !== listener)
      }
    },
  }
  const EMPTY_FORM_VALUES = { value: { hidden: ['relay/model-a', 'gone/model-gone'] } }
  const form = {
    getSnapshot: () => EMPTY_FORM_VALUES,
    subscribe() {
      return () => {}
    },
  }
  const record = patchDirectoryStore(store, form)
  const snapshot = store.getSnapshot()
  assert.deepEqual(snapshot.groups.map((group) => group.id), ['relay'])
  assert.deepEqual(snapshot.groups[0].models.map((model) => model.id), ['model-b'])
  record.restore()
  assert.equal(store.getSnapshot(), base)
})

test('the client bundle builds deterministically from the sources', (t) => {
  const root = path.dirname(dirname(fileURLToPath(import.meta.url)))
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-bundle-'))
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }))
  fs.cpSync(path.join(root, 'client-src'), path.join(fixture, 'client-src'), { recursive: true })
  fs.copyFileSync(path.join(root, 'package.json'), path.join(fixture, 'package.json'))
  fs.mkdirSync(path.join(fixture, 'lib'))
  fs.copyFileSync(path.join(root, 'lib/model-id.js'), path.join(fixture, 'lib/model-id.js'))
  // Use the actual builder and pinned dev dependency, writing only to the fixture.
  const build = () => {
    execFileSync(process.execPath, [path.join(root, 'scripts/build-client.mjs'), '--root', fixture], { cwd: fixture, stdio: 'ignore' })
    return fs.readFileSync(path.join(fixture, 'client.js'), 'utf8')
  }
  const built = build()
  fs.unlinkSync(path.join(fixture, 'client.js'))
  assert.equal(build(), built)
})


/**
 * The editor renders `t('override.reason.' + result.reason)` and
 * `t('override.field.' + field)` with no fallback, so a reason the Host can
 * return but the dictionary never learned reaches the user as a bare key.
 * `native-catalog` did exactly that. Keep the two lists in lock-step.
 */
test('every provider-write reason and field has a localized label', async () => {
  const source = fs.readFileSync(join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'lib', 'provider-write.js'), 'utf8')
  const reasons = new Set([...source.matchAll(/reason: '([^']+)'/g)].map((match) => match[1]))
  // `stripWrittenFields` and the verifier pass these through as `localOnly`.
  for (const field of ['input', 'contextWindow', 'reasoningEfforts', 'kind', 'defaultEffort', 'supportsReasoningEffort']) {
    reasons.add('field.' + field)
  }
  assert.ok(reasons.size > 5, 'the reason list was parsed')
  const missing = []
  for (const key of reasons) {
    const name = key.startsWith('field.') ? 'override.field.' + key.slice(6) : 'override.reason.' + key
    if (!(name in DICT.en)) missing.push(name + ' (en)')
    if (!(name in DICT.zh)) missing.push(name + ' (zh)')
  }
  // A write result may also be reported before any provider write is attempted.
  for (const name of ['override.reason.skipped', 'override.reason.write-pending', 'override.reason.protected']) {
    if (!(name in DICT.en)) missing.push(name + ' (en)')
    if (!(name in DICT.zh)) missing.push(name + ' (zh)')
  }
  assert.deepEqual(missing, [])
})

test('reasoning filter retains adapter choices despite a negative local reference', () => {
  const models = [
    { id: 'adapter', reasoningSupported: false, requestReasoning: { efforts: [{ id: 'high', name: 'High' }] } },
    { id: 'reference', reasoningSupported: true, requestReasoning: null },
    { id: 'disabled', reasoningSupported: false, requestReasoning: null },
  ]
  const groups = computeFilteredGroups([{ id: 'relay', models }], { reasoningOnly: true })
  assert.deepEqual(groups[0].models.map(model => model.id), ['adapter', 'reference'])
})
