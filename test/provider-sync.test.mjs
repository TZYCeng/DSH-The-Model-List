import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createProviderSync } from '../lib/provider-sync.js'
import { registerCoreRoutes } from '../lib/host-routes.js'
import { createCatalog } from '../client-src/catalog-store.mjs'

const listing = { data: [{ id: 'novel', name: 'New', context_length: 8192, max_output_tokens: 512, compat: { injected: true } }, { id: 'keep', name: 'Ignored' }] }
const expected = { added: 1, removed: 1, kept: 1 }
function fixture(api = 'openai-completions', timeoutMs) {
  const ns = 'native:llm-pi-ai'
  const profile = { api, baseURL: 'https://a.invalid/gateway/v1', apiKeyEnv: randomUUID(), models: [
    { id: 'keep', name: 'Pinned', input: ['text', 'image'], reasoning: true, contextWindow: 32768, reasoningEfforts: { high: 'high' } }, { id: 'obsolete' },
  ] }
  const other = { ...structuredClone(profile), baseURL: 'https://b.invalid/v1', apiKeyEnv: randomUUID() }
  const providers = { custom: profile, other }
  const entry = { options: { id: ns, name: '@deepseek-ai/dsh-llm-pi-ai', config: { providers } } }
  const row = { entry, inherited: {}, override: { providers } }
  const descriptor = { ns, revision: 7, value: { providers }, user: { providers } }
  const directory = Object.keys(providers).map(provider => ({ provider, displayName: provider.toUpperCase(), settingsNs: ns, settingsPath: ['providers', provider], declared: true }))
  const snapshot = {}
  const adapter = { current: () => snapshot, profileOf: (_, id) => providers[id], modelOf() {} }
  const llm = { adapters: new Map(directory.map(({ provider }) => [provider, { adapter }])), listConfigurableProviders: () => directory }
  const stats = { resolutions: 0, calls: 0, writes: 0, refreshes: 0 }
  const settings = { describe: () => [descriptor], mutate: async (namespace, ops, revision) => {
    assert.equal(namespace, ns)
    assert.equal(revision, descriptor.revision)
    assert.equal(ops.length, 1)
    const [{ op, path, value }] = ops
    assert.equal(op, 'set')
    assert.deepEqual(path, ['providers', path[1], 'models'])
    stats.writes++
    providers[path[1]].models = structuredClone(value)
    descriptor.revision++
  } }
  const secrets = new Map(Object.values(providers).map(p => [p.apiKeyEnv, randomUUID()]))
  const io = { reply: () => Response.json(listing), resolve: ref => ({ value: secrets.get(ref) }) }
  const sync = createProviderSync({ llm, settings, configEditor: { configuration: () => [row] }, timeoutMs,
    credentials: { resolve: ref => { stats.resolutions++; return io.resolve(ref) } },
    refreshAfterWrite: () => { stats.refreshes++ },
    fetch: async (url, init) => {
      stats.calls++
      assert.equal(init.credentials, 'omit')
      assert.equal(init.redirect, 'error')
      assert.equal(init.method, 'GET')
      assert.equal(init.signal.aborted, false)
      const route = Object.values(providers).find(p => url.startsWith(p.baseURL + '/'))
      assert.ok(route)
      assert.equal(init.headers.has('cookie'), false)
      if (route.apiKeyEnv) {
        const name = api === 'anthropic-messages' ? 'x-api-key' : api === 'google-generative-ai' ? 'x-goog-api-key' : 'authorization'
        assert.ok(init.headers.get(name) === (name === 'authorization' ? 'Bearer ' : '') + secrets.get(route.apiKeyEnv))
      }
      return io.reply(url, init)
    },
  })
  return { sync, io, profile, other, stats, directory, descriptor, providers, row, entry, adapter, llm, settings }
}

for (const [api, path, result] of [
  ['openai-completions', '/gateway/v1/models', listing],
  ['openai-responses', '/gateway/v1/models', { models: { novel: { id: 'upstream-id', name: 'New', contextWindow: 8192, maxTokens: 512 }, keep: {} } }],
  ['anthropic-messages', '/gateway/v1/models?limit=1000', { has_more: false, data: [{ id: 'keep' }, { id: 'novel', display_name: 'New', max_input_tokens: 8192, max_output_tokens: 512 }] }],
  ['google-generative-ai', '/gateway/v1/models?pageSize=1000', { models: [{ name: 'models/keep' }, { name: 'models/non-chat', supportedGenerationMethods: ['embedContent'] }, { name: 'models/novel', displayName: 'New', inputTokenLimit: 8192, outputTokenLimit: 512 }] }],
]) test(`sync ${api}: preserve existing settings, remove stale, append new, isolate other routes`, async () => {
  const { sync, io, profile, other, stats } = fixture(api)
  const before = structuredClone(other), kept = structuredClone(profile.models[0])
  io.reply = url => { assert.ok(url === 'https://a.invalid' + path); return Response.json(result) }
  assert.deepEqual(sync.list(), [{ id: 'custom', name: 'CUSTOM' }, { id: 'other', name: 'OTHER' }])
  assert.equal(stats.calls + stats.resolutions, 0)
  assert.deepEqual(await sync.run('custom'), expected)
  assert.deepEqual(profile.models, [kept, { id: 'novel', name: 'New', contextWindow: 8192, maxTokens: 512 }])
  assert.ok(JSON.stringify(other) === JSON.stringify(before))
  assert.deepEqual(await sync.run('custom'), { added: 0, removed: 0, kept: 2 })
  assert.deepEqual(stats, { resolutions: 2, calls: 2, writes: 1, refreshes: 1 })
})

test('empty dictionaries and arrays projected by the native schema do not exclude ordinary gateways', async () => {
  const { sync, profile, descriptor, adapter } = fixture()
  delete profile.models
  const projected = () => ({ models: [], headers: {}, modelOverrides: {}, defaultInput: ['text'], ...profile })
  descriptor.value = { providers: { get custom() { return projected() } } }
  adapter.profileOf = projected
  assert.deepEqual(sync.list(), [{ id: 'custom', name: 'CUSTOM' }])
  assert.deepEqual(await sync.run('custom'), { added: 2, removed: 0, kept: 0 })
})

test('per-provider dispatch starts with current revision and uses only its own access context', async () => {
  const { sync, stats } = fixture()
  await sync.run('custom')
  await sync.run('other')
  assert.deepEqual(stats, { resolutions: 2, calls: 2, writes: 2, refreshes: 2 })
})
test('anonymous custom endpoints, empty prior list, same gateway prefix and 404-only fallback', async () => {
  const { sync, profile, io, stats } = fixture()
  delete profile.apiKeyEnv
  profile.models = []
  profile.baseURL = 'http://127.0.0.1:9000/service'
  io.reply = (url, init) => {
    assert.ok(!init.headers.has('authorization'))
    return url.endsWith('/v1/models') ? Response.json(listing) : new Response(null, { status: 404 })
  }
  assert.deepEqual(await sync.run('custom'), { kept: 0, added: 2, removed: 0 })
  assert.deepEqual(stats, { resolutions: 0, calls: 2, writes: 1, refreshes: 1 })
})

for (const [name, change] of Object.entries({
  'installed provider': f => { f.directory[0].declared = false },
  'OFM': f => { f.entry.options.name = 'dsh-our-free-model' },
  'DSH account': f => { f.entry.options.name = '@deepseek-ai/dsh-llm-deepseek' },
  'official endpoint': f => { f.profile.baseURL = 'https://api.deepseek.com/v1' },
  'inherited profile': f => { f.row.inherited = { providers: { custom: {} } } },
  'ambiguous ownership': f => { f.directory.push(f.directory[0]) },
  'provider row': f => { f.directory[0].settingsPath = [] },
  'changed adapter': f => { f.adapter.profileOf = () => f.other },
  'unsupported protocol': f => { f.profile.api = 'not-listable' },
  'missing protocol': f => { delete f.profile.api },
  'insecure gateway': f => { f.profile.baseURL = 'http://a.invalid/v1' },
  'unsupported endpoint query': f => { f.profile.baseURL += '?a=b' },
  'unsupported session headers': f => { f.profile.headers = { Cookie: randomUUID() } },
  'expression-backed settings': f => { f.profile.models[0].name = { __jsExpr: 'expression' } },
  'duplicate declarations': f => { f.profile.models.push(f.profile.models[0]) },
  'missing user ownership': f => { f.row.override = {} },
  'unverified plugin package': f => { delete f.entry.options.name },
  'unknown inherited layer': f => { delete f.row.inherited },
  'ambiguous access reference': f => { f.profile.apiKeyEnv += ' ' },
  'stale user projection': f => { f.row.override = { providers: { custom: f.other } } },
})) test(`no listing or request for ${name}`, async () => {
  const f = fixture(); change(f)
  assert.ok(!f.sync.list().some(row => row.id === 'custom'))
  await assert.rejects(f.sync.run('custom'))
  assert.equal(f.stats.resolutions + f.stats.calls + f.stats.writes, 0)
})

for (const [name, response] of Object.entries({
  'empty': () => Response.json({ data: [] }),
  'malformed': () => new Response('not JSON'),
  'malformed row': () => Response.json({ data: [{ id: 'keep' }, {}] }),
  'malformed map': () => Response.json({ models: { keep: {}, invalid: null } }),
  'duplicate': () => Response.json({ data: [{ id: 'keep' }, { id: 'keep' }] }),
  'invalid id': () => Response.json({ data: [{ id: 'keep' }, { id: '  ' }] }),
  'error envelope': () => Response.json({ ...listing, error: {} }),
  'HTTP failure': () => new Response(null, { status: 403 }),
  'HTTP partial': () => Response.json(listing, { status: 206 }),
  'oversized': () => Response.json(listing, { headers: { 'content-length': '5000000' } }),
  'pagination': () => Response.json({ ...listing, has_more: true }),
  'next page': () => Response.json({ ...listing, nextPageToken: randomUUID() }),
  'nested pagination': () => Response.json({ ...listing, pagination: { total: 10 } }),
  'partial headers': () => Response.json(listing, { headers: { Link: '<https://a.invalid/next>; rel="next"' } }),
  'partial flag': () => Response.json({ ...listing, is_complete: false }),
  'incomplete by limit': () => Response.json({ ...listing, limit: 2 }),
  'partial status': () => Response.json({ ...listing, status: 'partial' }),
  'failure code': () => Response.json({ ...listing, code: 401 }),
  'partial cursor': () => Response.json(listing, { headers: { 'x-next-cursor': randomUUID() } }),
  'truncated body': () => Response.json(listing, { headers: { 'content-length': '4000' } }),
  'invalid model-list shape': () => Response.json({ ...listing, object: 'error' }),
  'partial count': () => Response.json(listing, { headers: { 'x-total-count': '300' } }),
  'redirect': () => Response.redirect('https://b.invalid/'),
})) test(`no write for ${name}`, async () => {
  const { sync, io, stats } = fixture()
  io.reply = response
  await assert.rejects(sync.run('custom'))
  assert.equal(stats.calls, 1)
  assert.equal(stats.writes, 0)
})

const google = 'google-generative-ai', anthropic = 'anthropic-messages'
const gPage = (id, token) => ({ models: [{ name: 'models/' + id }], nextPageToken: token })
const aPage = (id, more) => ({ data: [{ id }], first_id: id, last_id: id, has_more: more })
for (const [api, pages, query] of [
  [google, [gPage('keep', 'a+/b=='), { ...gPage('skip', 'second'), models: [{ name: 'models/skip', supportedGenerationMethods: ['embedContent'] }] }, gPage('new')],
    ['?pageSize=1000', '?pageSize=1000&pageToken=a%2B%2Fb%3D%3D', '?pageSize=1000&pageToken=second']],
  [anthropic, [aPage('keep', true), aPage('new', false)], ['?limit=1000', '?limit=1000&after_id=keep']],
]) test(`native ${api} pagination commits once after the final page at the fixed target`, async () => {
  const { sync, io, profile, stats } = fixture(api)
  let index = 0
  io.reply = url => {
    assert.equal(stats.writes, 0)
    assert.ok(url === 'https://a.invalid/gateway/v1/models' + query[index])
    return Response.json(pages[index++])
  }
  assert.deepEqual(await sync.run('custom'), expected)
  assert.deepEqual(profile.models.map(row => row.id), ['keep', 'new'])
  assert.deepEqual(stats, { calls: pages.length, resolutions: 1, writes: 1, refreshes: 1 })
})

for (const [name, api, pages] of [
  ['missing pointer', anthropic, [{ data: [{ id: 'keep' }], has_more: true }]],
  ['mismatched pointer', anthropic, [{ ...aPage('keep', true), last_id: 'other' }]],
  ['mismatched boundary', anthropic, [{ ...aPage('keep', true), first_id: 'other' }]],
  ['missing completion marker', anthropic, [aPage('keep', true), { data: [{ id: 'new' }] }]],
  ['duplicate page', anthropic, [aPage('keep', true), aPage('keep', false)]],
  ['partial error page', anthropic, [aPage('keep', true), { ...aPage('new', false), error: {} }]],
  ['invalid page format', anthropic, [aPage('keep', true), { models: { new: {} }, has_more: false }]],
  ['missing continuation', google, [{ ...gPage('keep'), has_more: true }]],
  ['unknown first page hints', google, [{ ...gPage('keep'), pageInfo: { morePages: true } }]],
  ['unrecognized paging alias', anthropic, [{ ...aPage('keep', false), more_to_fetch: true }]],
  ['empty pointer', google, [gPage('keep', '')]],
  ['URL as pointer', google, [gPage('keep', 'https://b.invalid/other')]],
  ['mixed pagination', google, [{ ...gPage('keep', 'first'), next: 'https://b.invalid/' }]],
  ['ambiguous final page', google, [gPage('keep', 'first'), { ...gPage('new'), meta: { hasMore: true } }]],
  ['empty final page', google, [gPage('keep', 'first'), { models: [] }]],
  ['duplicate cursor', google, [gPage('keep', 'first'), gPage('new', 'first')]],
  ['duplicate row', google, [gPage('keep', 'first'), gPage('keep')]],
  ['partial second response', google, [gPage('keep', 'first'), new Response(null, { status: 206 })]],
  ['redirected continuation', google, [gPage('keep', 'first'), Response.redirect('https://b.invalid/')]],
  ['unexpected effective target', google, [gPage('keep', 'first'), Object.defineProperty(Response.json(gPage('new')), 'url', { value: 'https://b.invalid/' })]],
  ['unexpected continuation headers', google, [gPage('keep', 'first'), Response.json(gPage('new'), { headers: { 'x-total-pages': '3' } })]],
]) test(`no write for ${name}`, async () => {
  const { sync, io, stats } = fixture(api)
  io.reply = () => {
    const data = pages[stats.calls - 1]
    return data instanceof Response ? data : Response.json(data)
  }
  await assert.rejects(sync.run('custom'))
  assert.equal(stats.calls, pages.length)
  assert.equal(stats.writes, 0)
})

test('all pages share the same byte ceiling', async () => {
  const { sync, io, stats } = fixture(google)
  io.reply = () => {
    const data = gPage(String(stats.calls), stats.calls === 1 ? 'first' : undefined)
    data.models[0].description = '字'.repeat(710_000)
    return Response.json(data)
  }
  await assert.rejects(sync.run('custom'))
  assert.equal(stats.calls, 2)
  assert.equal(stats.writes, 0)
})
test('page count and total upstream model budget include every page', async () => {
  for (const [expectedCalls, pageSize] of [[32, 1], [10, 1000]]) {
    const { sync, io, stats } = fixture(google)
    io.reply = () => Response.json({ models: Array.from({ length: pageSize }, (_, i) => ({ name: `models/${stats.calls}-${i}` })), nextPageToken: String(stats.calls) })
    await assert.rejects(sync.run('custom'))
    assert.equal(stats.calls, expectedCalls)
    assert.equal(stats.writes, 0)
  }
})
test('changed destination between pages does not receive a further request', async () => {
  const { sync, io, profile, stats } = fixture(anthropic)
  io.reply = () => { profile.baseURL = 'https://b.invalid/v1'; return Response.json(aPage('keep', true)) }
  await assert.rejects(sync.run('custom'), { code: 'SYNC_CONFLICT' })
  assert.equal(stats.calls, 1)
  assert.equal(stats.writes, 0)
})
test('late continuation cannot bypass the shared timeout', async () => {
  const { sync, io, stats } = fixture(anthropic, 100)
  const deferred = Promise.withResolvers()
  io.reply = () => stats.calls === 1 ? Response.json(aPage('keep', true)) : deferred.promise
  await assert.rejects(sync.run('custom'), { code: 'TIMEOUT' })
  deferred.resolve(Response.json(aPage('new', false)))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(stats.calls, 2)
  assert.equal(stats.writes, 0)
})

test('timeout bounds stalled response and revokes late writes', async () => {
  const { sync, io, stats } = fixture(undefined, 30)
  const deferred = Promise.withResolvers()
  io.reply = () => deferred.promise
  await assert.rejects(sync.run('custom'), { code: 'TIMEOUT' })
  deferred.resolve(Response.json(listing))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(stats.writes, 0)
})
test('cancel, double-click and disposal do not queue a second update', async () => {
  const { sync, io, stats } = fixture()
  const cancel = new AbortController()
  const deferred = Promise.withResolvers(), started = Promise.withResolvers()
  io.reply = () => { started.resolve(); return deferred.promise }
  const first = sync.run('custom', cancel.signal)
  await started.promise
  await assert.rejects(sync.run('custom'), { code: 'SYNC_CONFLICT' })
  cancel.abort()
  await assert.rejects(first)
  sync.dispose()
  await assert.rejects(sync.run('other'))
  deferred.resolve(Response.json(listing))
  assert.equal(stats.writes, 0)
})
test('missing or changed access context never falls through to another source', async () => {
  const { sync, io, stats, profile } = fixture()
  const resolve = io.resolve
  io.resolve = () => undefined
  await assert.rejects(sync.run('custom'))
  io.resolve = ref => { profile.baseURL = 'https://b.invalid/v1'; return resolve(ref) }
  await assert.rejects(sync.run('custom'), { code: 'SYNC_CONFLICT' })
  assert.equal(stats.calls + stats.writes, 0)
})
test('revision or local model changes during fetch abort the mutation even if references are reused', async () => {
  const { sync, io, stats, profile, descriptor } = fixture()
  io.reply = () => { descriptor.revision++; return Response.json(listing) }
  await assert.rejects(sync.run('custom'), { code: 'SYNC_CONFLICT' })
  io.reply = () => { profile.models[0].name = 'edited'; return Response.json(listing) }
  await assert.rejects(sync.run('custom'), { code: 'SYNC_CONFLICT' })
  assert.equal(stats.writes, 0)
})
test('native revision refusal and unconfirmed persistence are not reported as success', async () => {
  const { sync, settings } = fixture()
  settings.mutate = async () => { throw new Error() }
  await assert.rejects(sync.run('custom'), { code: 'SYNC_CONFLICT' })
  settings.mutate = async () => {}
  await assert.rejects(sync.run('custom'), { code: 'SYNC_CONFLICT' })
})

function mounts(sync) {
  const routes = new Map()
  registerCoreRoutes({ effect: start => start() }, { connection: { fetch: { register: route => routes.set(route.path, route.fetch) } },
    sync, service: { read: () => ({ groups: [] }) }, logger: {} })
  return (path, init) => routes.get(path)(new Request('https://host.invalid' + path, init))
}
test('Host exposes only a provider selector and a minimal receipt, no arbitrary forwarding or error detail', async () => {
  const { sync, io, stats } = fixture(), call = mounts(sync)
  const post = data => call('/api/dsh-the-model-list/sync-provider', { method: 'POST', body: JSON.stringify(data), headers: { 'content-type': 'application/json' } })
  assert.equal((await post({ provider: 'custom', baseURL: 'https://b.invalid/' })).status, 400)
  assert.equal((await post({ provider: 'unknown' })).status, 403)
  assert.equal(stats.calls, 0)
  io.reply = () => { throw new Error(randomUUID()) }
  const response = await post({ provider: 'custom' })
  assert.equal(response.status, 502)
  assert.deepEqual(await response.json(), { ok: false, error: { code: 'provider-sync/failed' } })
})
test('catalog client and Host share a cancellable single-provider contract', async t => {
  const { sync, stats } = fixture(), call = mounts(sync)
  t.mock.method(globalThis, 'fetch', call)
  const catalog = createCatalog({})
  await catalog.load()
  assert.deepEqual(catalog.getSnapshot().syncProviders, sync.list())
  await assert.rejects(catalog.syncProvider('other', AbortSignal.abort()))
  await assert.rejects(catalog.syncProvider('unknown'))
  assert.deepEqual(await catalog.syncProvider('custom'), expected)
  assert.equal(stats.calls, 1)
  assert.equal(catalog.getSnapshot().pending, false)
  catalog.dispose()
})

test('directory errors stay unavailable through the host and client; successful empty reads stay empty', async t => {
  const { llm, sync, stats } = fixture()
  llm.listConfigurableProviders = () => { throw new Error() }
  t.mock.method(globalThis, 'fetch', mounts(sync))
  const catalog = createCatalog({})
  await catalog.load()
  assert.equal(catalog.getSnapshot().syncProviders, null)
  await assert.rejects(catalog.syncProvider('custom'))
  llm.listConfigurableProviders = () => []
  assert.deepEqual(sync.list(), [])
  assert.equal(stats.calls + stats.writes, 0)
  catalog.dispose()
})

test('late optional services and qualified Loader identity preserve the live settings namespace', async () => {
  const { llm, settings, row, entry, directory, descriptor, profile, adapter } = fixture()
  delete profile.apiKeyEnv
  entry.options.id = descriptor.ns = 'llm-pi-ai'
  entry.id = 'include:llm-pi-ai'
  descriptor.applies = 'live'
  directory.length = 1
  directory[0].settingsNs = entry.id
  adapter.profileOf = () => ({ ...profile, defaultInput: ['text'], headers: {} })
  let ready = false
  const sync = createProviderSync({ llm, get settings() { return ready ? settings : undefined },
    configEditor: { configuration: () => [row] }, fetch: async () => Response.json(listing) })
  assert.equal(sync.list(), null)
  ready = true
  assert.deepEqual(sync.list(), [{ id: 'custom', name: 'CUSTOM' }])
  directory[0].settingsNs = descriptor.ns
  settings.describe = options => { assert.equal(options.redactSecrets, true); return [descriptor] }
  settings.mutate = async (ns, [op], rev) => {
    assert.equal(ns, 'llm-pi-ai')
    assert.equal(rev, descriptor.revision)
    assert.deepEqual(op.path, ['providers', 'custom', 'models'])
    profile.models = op.value
    descriptor.revision++
  }
  assert.deepEqual(await sync.run('custom'), expected)
})

test('user-inserted standalone provider uses a flat model path and a distinct settings id', async () => {
  const { sync, directory, descriptor, entry, row, profile, settings } = fixture()
  directory.length = 1
  directory[0].settingsPath = []
  directory[0].settingsNs = descriptor.ns = entry.options.id = 'provider-entry'
  entry.options.name += '/provider'
  entry.options.config = { provider: 'custom', ...profile }
  row.inherited = structuredClone(entry.options.config)
  row.override = {}
  descriptor.value = profile
  assert.deepEqual(sync.list(), [])
  row.inserted = true
  assert.deepEqual(sync.list(), [{ id: 'custom', name: 'CUSTOM' }])
  settings.mutate = async (ns, [op], rev) => {
    assert.equal(ns, 'provider-entry')
    assert.equal(rev, descriptor.revision)
    assert.deepEqual(op.path, ['models'])
    row.override.models = entry.options.config.models = profile.models = op.value
    descriptor.revision++
  }
  assert.deepEqual(await sync.run('custom'), expected)
  entry.options.config.provider = 'wrong'
  assert.deepEqual(sync.list(), [])
})
