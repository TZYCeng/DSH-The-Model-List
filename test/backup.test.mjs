import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerBackupRoutes } from '../lib/backup.js'
import { decodeBackup, encodeBackup, MAX_BACKUP_BYTES } from '../lib/backup-csv.js'
import { listBackups, readBackup, saveBackup } from '../lib/backup-files.js'
import { createOverrideStore } from '../lib/model-overrides.js'
import { editHiddenRoutes, hiddenIndex } from '../client-src/visibility-codec.mjs'
import { storageRoot } from '../lib/profile-store.js'
import { toModelListCsv } from '../lib/export-csv.js'

const dir = path.dirname(fileURLToPath(import.meta.url))
const api = 'http://localhost/api/dsh-the-model-list/backups'
const ns = 'include:llm-pi-ai', plugin = 'the-model-list'
const row = (model, config = {}, extra = {}) => ({ provider: 'p', model, config, manual: null, hidden: false, ...extra })
const csv = (...rows) => encodeBackup({ rows, hidden: [] })
const safeHome = t => {
  const current = fs.mkdtempSync(path.join(dir, 'backup-test-'))
  const old = { DSH_HOME: process.env.DSH_HOME, DSH_PROFILE_DIR: process.env.DSH_PROFILE_DIR }
  process.env.DSH_HOME = current
  process.env.DSH_PROFILE_DIR = path.join(current, 'test-profile')
  t.after(() => {
    for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    assert.equal(path.dirname(path.resolve(current)), dir)
    assert.match(path.basename(current), /^backup-test-[a-z0-9]+$/i)
    fs.rmSync(current, { recursive: true, force: true })
  })
  return current
}

function fixture(t) {
  const root = safeHome(t)
  const overrides = createOverrideStore({ file: path.join(root, 'test-overrides.json') })
  const source = { providers: {
    p: { baseURL: 'https://secret.example/v1', apiKeyEnv: 'IGNORE_ME', api: 'openai-completions', models: [
      { id: 'a/b', contextWindow: 64000, input: ['text', 'image'], reasoningEfforts: { off: null, high: 'custom-high' }, maxTokens: 9000, compat: { supportsStore: true } },
      { id: 'blank' }, { id: 'blocked', contextWindow: { __jsExpr: 'privateExpression' } },
    ] },
    'p/a': { models: [{ id: 'b', reasoningEfforts: false }] },
    empty: { models: [] }, official: { models: [{ id: 'o' }] }, ofm: { models: [{ id: 'f' }] },
  } }
  const local = { hidden: ['other/m'] }
  const rev = { [ns]: 4, [plugin]: 2 }
  const directory = Object.keys(source.providers).map(provider => ({ provider, settingsNs: provider === 'ofm' ? 'our-free-model' : ns,
    settingsPath: ['providers', provider], declared: provider !== 'official' }))
  const llm = { listConfigurableProviders: () => directory }
  const catalog = { groups: Object.entries(source.providers).map(([id, p]) => ({ id, models: p.models.map(({ id }) => ({ id, warning: 'secretDiagnostic' })) })) }
  catalog.groups[0].models.push({ id: 'inventory', contextWindow: 5555, sources: { context: 'inference' } })
  const registered = [], writes = []
  const configEditor = { configuration: () => [[ns, source, '@deepseek-ai/dsh-llm-pi-ai'], [plugin, local, plugin], ['our-free-model', {}, 'dsh-our-free-model']]
    .map(([id, config, name]) => ({ entry: { options: { id, name, config } }, override: config })) }
  const settings = {
    describe(options) {
      assert.deepEqual(options, { redactSecrets: true })
      const value = structuredClone(source)
      for (const p of Object.values(value.providers)) for (const m of p.models) {
        m.input ??= []
        if (m.contextWindow?.__jsExpr) m.contextWindow = 99999
      }
      return [{ ns, revision: rev[ns], value }, { ns: plugin, revision: rev[plugin], value: structuredClone(local) }]
    },
    async mutate(id, ops, revision) {
      assert.equal(rev[id], revision)
      assert.ok(listBackups().some(file => file.automatic), 'snapshot must precede any mutation')
      writes.push({ id, ops })
      for (const op of ops) {
        const obj = op.path.slice(0, -1).reduce((p, k) => p[k], id === ns ? source : local)
        const key = op.path.at(-1)
        if (op.op === 'unset') delete obj[key]
        else obj[key] = structuredClone(op.value)
      }
      rev[id]++
    },
  }
  const counts = { refresh: 0, learned: 0 }
  let dispose
  registerBackupRoutes({ effect: fn => { dispose = fn() }, llm }, {
    connection: { fetch: { register: route => { registered.push(route); return () => {} } } },
    settings, configEditor, overrides, service: { peek: () => catalog }, namespace: plugin, liveList: () => local.hidden,
    learnedService: { invalidate: () => counts.learned++ }, refreshAfterWrite: () => counts.refresh++,
  })
  const [route] = registered
  assert.equal(route.path, new URL(api).pathname)
  const call = (body, suffix = '') => route.fetch(new Request(api + suffix, body ? { method: 'POST', body: JSON.stringify(body) } : {}))
  const post = async body => (await call(body)).json()
  const preview = async text => (await post({ action: 'preview', csv: text })).value
  const restore = async token => post({ action: 'restore', token, confirm: true })
  return { root, catalog, directory, source, local, settings, overrides, writes, rev, counts, post, call, restore, preview, dispose }
}

test('versioned CSV round-trips quoted multiline IDs, formula prefixes, literal apostrophes and exact wire values', () => {
  const rows = ['q,"uote\r\nnext', '=1+2', '+x', '-x', '@x', "'=1", "''x", '模型/二', '＝1'].map(model => row(model,
    { input: [], reasoningEfforts: { off: null, high: 'high,"x"\nline' } }, { manual: { efforts: ['custom'], defaultEffort: 'custom' } }))
  const snapshot = { rows, hidden: ['mv2:allow:["p","m"]', 'p/q'] }
  const text = encodeBackup(snapshot)
  assert.match(text, /,p,'=1\+2,/)
  assert.match(text, /,p,''=1,/)
  assert.deepEqual(decodeBackup(text), snapshot)
  assert.deepEqual(decodeBackup(csv(row('m', { reasoningEfforts: false })).trimEnd().replaceAll('\r\n', '\n')).rows[0].config, { reasoningEfforts: false })
  assert.ok(toModelListCsv({ groups: [] }).startsWith('provider,model,hidden,'))
})

test('strict CSV rejects invalid versions, reports, damaged quotes, duplicate IDs, oversized or untrusted fields', () => {
  const valid = csv(row('a'))
  for (const bad of [valid.replace('1,preferences', '2,preferences'), valid.replace('1,model', '0,model'),
    valid.replace('p,a,', 'p,"a,'), valid.replace('p,a,', 'p,"a"x,'), valid + 'extra', csv(row('a'), row('a')),
    csv(row('a', { apiKey: 'foo' })), csv(row('a', { reasoningEfforts: { high: { __jsExpr: 'x' } } })),
    csv(row('a', { reasoningEfforts: { high: null } })), csv(row('a', { input: ['audio'] })), csv(row('a', { contextWindow: -1 })),
    csv(row('a', {}, { manual: { provider: 'another', kind: 'chat' } })), csv(row('a', {}, { provider: '__proto__' })),
    csv(row('a', {}, { provider: 'https://endpoint.example' })), toModelListCsv({ groups: [] }), 'x'.repeat(MAX_BACKUP_BYTES + 1)]) {
    assert.throws(() => decodeBackup(bad), e => !!e.backupError)
  }
})

test('Host create/list/download backups contain only live declarations + sanitized labels, never provider secrets or inferred values', async t => {
  const f = fixture(t)
  f.overrides.upsert({ provider: 'p', model: 'a/b', efforts: ['high'], referencePrefill: true, kind: 'chat', defaultEffort: 'high', input: ['audio'] })
  const created = await f.post({ action: 'create' })
  assert.equal(created.ok, true)
  const { file } = created.value
  assert.match(file.name, /^the-model-list-backup-\d{8}-\d{6}-\d{3}-7-models-[\da-f]{8}\.csv$/)
  assert.equal(created.value.configured, 3)
  assert.deepEqual((await (await f.call()).json()).value.files, [file])
  const resp = await f.call(null, '?download=' + file.name)
  assert.equal(resp.headers.get('content-disposition'), `attachment; filename="${file.name}"`)
  const text = await resp.text()
  assert.doesNotMatch(text, /IGNORE_ME|privateExpression|apiKeyEnv|99999|5555|secret|compat|updatedAt|revision|baseURL/i)
  const snapshot = decodeBackup(text)
  assert.deepEqual(snapshot.hidden, ['other/m'])
  assert.deepEqual(snapshot.rows.find(r => r.model === 'a/b').manual,
    { kind: 'chat', input: ['audio'], efforts: ['high'], defaultEffort: 'high', referencePrefill: true })
  assert.deepEqual(snapshot.rows.filter(r => r.config === null).map(r => r.model).sort(), ['blocked', 'f', 'inventory', 'o'])
  assert.equal(f.writes.length, 0)
})

test('restore saved backup after drift: exact slash routes, explicit unset, false/null mappings, labels and visibility', async t => {
  const f = fixture(t)
  const route = { provider: 'p', model: 'a/b' }
  f.local.hidden = editHiddenRoutes(f.local.hidden, [route], false)
  f.overrides.upsert({ ...route, kind: 'chat', defaultEffort: 'high' })
  const { name } = (await f.post({ action: 'create' })).value.file
  const first = f.source.providers.p.models[0]
  first.input = ['text']; first.contextWindow = 20; first.reasoningEfforts = false
  f.source.providers.p.models[1].contextWindow = 123
  f.source.providers['p/a'].models[0].reasoningEfforts = { low: 'custom-low' }
  f.overrides.remove(route.provider, route.model)
  f.local.hidden = ['other/m', 'unrelated/new']
  const plan = (await f.post({ action: 'preview', name })).value
  assert.equal(plan.totals.update, 3)
  assert.equal(plan.totals.manual, 1)
  assert.equal(plan.totals.visibility, 1)
  assert.equal(f.writes.length, 0)
  assert.equal((await f.post({ action: 'restore', token: plan.token })).ok, false)
  assert.equal(f.writes.length, 0)
  const reply = await f.restore(plan.token)
  assert.equal(reply.ok, true)
  assert.deepEqual(reply.value.failures, [])
  assert.equal(reply.value.applied, 3)
  assert.equal(reply.value.safety.automatic, true)
  assert.equal(readBackup(reply.value.safety.name).rows.find(r => r.model === 'a/b').config.contextWindow, 20)
  assert.equal(first.contextWindow, 64000)
  assert.deepEqual(first.input, ['text', 'image'])
  assert.deepEqual(first.reasoningEfforts, { off: null, high: 'custom-high' })
  assert.equal(first.maxTokens, 9000)
  assert.deepEqual(first.compat, { supportsStore: true })
  assert.equal(f.source.providers.p.models[1].contextWindow, undefined)
  assert.equal(f.source.providers['p/a'].models[0].reasoningEfforts, false)
  assert.equal(f.overrides.get('p', 'a/b').defaultEffort, 'high')
  assert.equal(hiddenIndex(f.local.hidden).hasRoute('p', 'a/b'), true)
  assert.equal(hiddenIndex(f.local.hidden).hasRoute('p/a', 'b'), false)
  assert.ok(f.local.hidden.includes('unrelated/new'))
  assert.deepEqual(f.counts, { refresh: 1, learned: 1 })
  assert.equal((await f.restore(plan.token)).error.code, 'backup/stale')
  assert.equal((await f.post({ action: 'preview', name })).value.token, null)
})

test('migration appends only missing configured models to existing custom providers, with no guessed catalog facts', async t => {
  const f = fixture(t)
  const plan = await f.preview(csv(row('a', {}, { provider: 'empty', manual: { input: ['video'] }, hidden: true }),
    row('b', { contextWindow: 100 }, { provider: 'empty' }), row('c', null, { provider: 'empty' }),
    row('o', { contextWindow: 1 }, { provider: 'official', hidden: true }), row('f', {}, { provider: 'ofm' }),
    row('a', {}, { provider: 'missing' }), row('blocked', { contextWindow: 2 })))
  assert.equal(plan.totals.add, 2)
  assert.equal(plan.skipped.length, 5)
  const { value } = await f.restore(plan.token)
  assert.deepEqual(value.failures, [])
  assert.deepEqual(f.source.providers.empty.models, [{ id: 'a' }, { id: 'b', contextWindow: 100 }])
  assert.equal(f.source.providers.official.models[0].contextWindow, undefined)
  assert.deepEqual(f.overrides.get('empty', 'a').input, ['video'])
  assert.ok(f.local.hidden.includes('empty/a'))
  assert.ok(!f.local.hidden.includes('official/o'))
  assert.deepEqual(f.writes[0].ops.map(op => op.path), [['providers', 'empty', 'models', '0'], ['providers', 'empty', 'models', '1']])
})

test('stale settings, manual revisions, owner, changed file and disposed mounts cannot authorize restore', async t => {
  const f = fixture(t)
  const source = csv(row('blank', { contextWindow: 100 }))
  let plan = await f.preview(source)
  f.rev[ns]++
  assert.equal((await f.restore(plan.token)).error.code, 'backup/stale')
  plan = await f.preview(source)
  f.overrides.upsert({ provider: 'p', model: 'blank', kind: 'chat' })
  assert.equal((await f.restore(plan.token)).error.code, 'backup/stale')
  plan = await f.preview(source)
  f.directory[0].declared = false
  assert.equal((await f.restore(plan.token)).error.code, 'backup/stale')
  f.directory[0].declared = true
  const { name } = saveBackup(decodeBackup(source))
  plan = (await f.post({ action: 'preview', name })).value
  fs.writeFileSync(path.join(storageRoot().current, 'backups', name), csv(row('blank', { contextWindow: 300 })))
  assert.equal((await f.restore(plan.token)).error.code, 'backup/stale')
  plan = await f.preview(source)
  f.dispose()
  assert.equal((await f.restore(plan.token)).ok, false)
  assert.equal(f.writes.length, 0)
  assert.equal(listBackups().length, 1)
})

test('safety backup failure blocks writes; unverifiable writes report partial results, never raw exceptions', async t => {
  const f = fixture(t)
  const source = csv(row('blank', { contextWindow: 50 }, { hidden: true, manual: { contextWindow: 100 } }))
  const plan = await f.preview(source)
  fs.mkdirSync(storageRoot().current, { recursive: true })
  const dirPath = path.join(storageRoot().current, 'backups')
  const otherDir = path.join(f.root, 'unrelated')
  fs.mkdirSync(otherDir)
  fs.symlinkSync(otherDir, dirPath, 'junction')
  assert.equal((await f.restore(plan.token)).error.code, 'backup/safety')
  assert.equal(f.writes.length, 0)
  assert.deepEqual(fs.readdirSync(otherDir), [])
  assert.equal(fs.realpathSync(dirPath), fs.realpathSync(otherDir))
  assert.ok(fs.lstatSync(dirPath).isSymbolicLink())
  fs.unlinkSync(dirPath)
  const second = await f.preview(source)
  f.settings.mutate = async () => { throw new Error('secret diagnostic') }
  const failed = await f.restore(second.token)
  assert.equal(failed.value.applied, 0)
  assert.equal(failed.value.failures[0].code, 'unverified')
  assert.doesNotMatch(JSON.stringify(failed), /secret/)
  assert.equal(f.overrides.get('p', 'blank'), undefined)
  assert.deepEqual(f.local.hidden, ['other/m'])
})

test('explicitly shown non-chat models retain visibility across migration with the active menu codec', async t => {
  const f = fixture(t)
  const image = { provider: 'empty', model: 'demo-image', kind: 'image' }
  const shown = editHiddenRoutes([], [image], true)
  const upload = encodeBackup({ hidden: shown, rows: [row(image.model, {}, { provider: image.provider, manual: { kind: image.kind } })] })
  const preview = await f.preview(upload)
  assert.equal(preview.totals.visibility, Number(hiddenIndex([]).hasRoute(image.provider, image.model, image.kind)))
  const applied = (await f.restore(preview.token)).value
  assert.equal(applied.applied, 1)
  assert.deepEqual(f.local.hidden, ['other/m', ...shown])
  assert.equal(hiddenIndex(f.local.hidden).hasRoute(image.provider, image.model, image.kind), false)
  const saved = await f.post({ action: 'create' })
  assert.deepEqual(readBackup(saved.value.file.name).hidden, f.local.hidden)
})

test('a local compare-and-commit failure is isolated and partial results name the exact failed row', async t => {
  const f = fixture(t)
  const plan = await f.preview(csv(row('blank', {}, { manual: { kind: 'chat' }, hidden: true }),
    row('b', { reasoningEfforts: false }, { provider: 'p/a', manual: { kind: 'chat' } })))
  const commit = f.overrides.compareAndCommit
  f.overrides.compareAndCommit = (entry, revision) => entry.model === 'blank' ? { ok: false } : commit(entry, revision)
  const { value } = await f.restore(plan.token)
  assert.equal(value.applied, 1)
  assert.deepEqual(value.failures, [{ provider: 'p', model: 'blank', code: 'manual' }])
  assert.equal(f.overrides.get('p/a', 'b').kind, 'chat')
  assert.deepEqual(f.local.hidden, ['other/m'])
})

test('restricted filenames, hard links, malformed backups and unrecognized actions cannot expose paths or overwrite files', async t => {
  const f = fixture(t)
  const file = (await f.post({ action: 'create' })).value.file
  for (const name of ['../fake.csv', 'D:\\fake.csv', file.name + '\n', file.name + ':meta', 'fake.csv']) {
    assert.equal((await f.post({ action: 'preview', name })).ok, false)
    assert.equal((await f.call(null, '?download=' + encodeURIComponent(name))).status, 400)
  }
  assert.equal((await f.post({ action: 'open', path: 'arbitrary' })).ok, false)
  assert.equal((await f.post({ action: 'create', name: file.name })).ok, false)
  const filename = path.join(storageRoot().current, 'backups', file.name)
  fs.writeFileSync(filename, 'private data')
  assert.doesNotMatch(await (await f.call(null, '?download=' + file.name)).text(), /private data/)
  fs.linkSync(filename, path.join(f.root, 'other-copy'))
  assert.throws(() => readBackup(file.name), /file/)
  assert.equal(f.writes.length, 0)
})
