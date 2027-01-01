import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { OPTIONAL_IDS, MAX_PACK_BYTES } from '../lib/optional-packs.js'

const digest = text => createHash('sha256').update(text).digest('hex')
const id = 'command-mode'
const filename = `${id}-3.5.0.json`
const client = 'export function render(React) { return React }'
const host = 'export const answer = 42'
const pack = (overrides = {}) => JSON.stringify({ schema: 1, version: '3.5.0', id, client, host, ...overrides }) + '\n'

// Exercise both source layouts without shipping fixture code in the main package,
// reading production payloads, changing global fetch or weakening production pins.
async function fixture(t, { releases = { [id]: pack() }, fetchImpl = async () => { throw new Error('unexpected fetch') } } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'tml-packs-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const lib = join(root, 'lib')
  await mkdir(lib)
  for (const name of ['optional-packs.js', 'async-operation.js', 'github-extensions.js']) {
    await copyFile(new URL(`../lib/${name}`, import.meta.url), join(lib, name))
  }
  const pins = Object.fromEntries(Object.entries(releases).map(([key, text]) => [key, digest(text)]))
  await writeFile(join(root, 'package.json'), '{"type":"module"}')
  await writeFile(join(lib, 'pack-index.js'), `export const PACK_DIGESTS = Object.freeze(${JSON.stringify(pins)})`)
  const runtime = await import(pathToFileURL(join(lib, 'optional-packs.js')).href)
  const create = () => runtime.createOptionalPacks({ file: join(root, 'features.json'), fetchImpl })
  const local = join(root, 'dist', 'feature-packs')
  const dir = join(root, 'feature-packs')
  return { create, packs: create(), runtime, root, local, dir, file: join(dir, filename) }
}

test('only the five static optional IDs are recognized; no storage means no install', async t => {
  assert.deepEqual(OPTIONAL_IDS.toSorted(), ['advisor-mode', 'command-mode', 'family-picker', 'native-media', 'subagent-descriptions'])
  const { runtime, packs } = await fixture(t)
  for (const key of ['../command-mode', 'constructor', '__proto__', [id], null]) {
    assert.equal(runtime.packDigest(key), null)
    assert.equal(packs.has(key), false)
    assert.equal(packs.host(key), null)
    assert.equal(packs.client(key), null)
    await assert.rejects(packs.prepare(key, { content: pack() }), /invalid feature pack/)
    await assert.rejects(packs.remove(key), /invalid feature pack/)
  }
  assert.equal(runtime.packDigest(id), digest(pack()))
  await assert.rejects(runtime.createOptionalPacks().prepare(id, { content: pack() }), /invalid feature pack/)
})

test('offline install, reload, revalidation on every access and removal are independent of feature state', async t => {
  const { create, packs, dir, root, file } = await fixture(t)
  assert.equal(packs.has(id), false)
  await packs.prepare(id, { content: pack() })
  const fresh = create()
  assert.equal(fresh.has(id), true)
  assert.equal(fresh.client(id), client)
  assert.equal(fresh.host(id).answer, 42)
  assert.equal(fresh.host(id), fresh.host(id))
  assert.deepEqual(await readdir(dir), [filename])
  assert.ok(!(await readdir(root)).includes('features.json'))
  await writeFile(file, pack({ host: 'export const answer = 0' }))
  assert.equal(fresh.has(id), false)
  assert.equal(fresh.host(id), null)
  assert.equal(fresh.client(id), null)
  await fresh.remove(id)
  await fresh.remove(id)
  assert.deepEqual(await readdir(dir), [])
  assert.equal(packs.has(id), false)
})

test('preparing or inspecting a pack never executes the Host entry point', async t => {
  const content = pack({ host: `import {writeFileSync} from 'node:fs'; writeFileSync(new URL('../activated', import.meta.url), 'yes'); ${host}` })
  const { packs, dir } = await fixture(t, { releases: { [id]: content } })
  await packs.prepare(id, { content })
  assert.equal(packs.has(id), true)
  assert.equal(packs.client(id), client)
  assert.deepEqual(await readdir(dir), [filename])
  assert.equal(packs.host(id).answer, 42)
  assert.deepEqual((await readdir(dir)).sort(), ['activated', filename])
})

test('client-only and Host-only releases work without stubs for the other side', async t => {
  const releases = {
    'family-picker': pack({ id: 'family-picker', host: undefined }),
    'native-media': pack({ id: 'native-media', client: undefined }),
  }
  const { packs } = await fixture(t, { releases })
  for (const [key, content] of Object.entries(releases)) await packs.prepare(key, { content })
  assert.equal(packs.host('family-picker'), null)
  assert.equal(packs.client('family-picker'), client)
  assert.equal(packs.host('native-media').answer, 42)
  assert.equal(packs.client('native-media'), null)
})

test('invalid local imports and cancellation cannot replace a working install', async t => {
  const { packs, dir } = await fixture(t)
  await packs.prepare(id, { content: pack() })
  for (const content of ['', null, {}, pack().trim(), pack({ client: '' }), '好'.repeat(MAX_PACK_BYTES / 2)]) {
    await assert.rejects(packs.prepare(id, { content }), /invalid feature pack/)
  }
  await assert.rejects(packs.prepare(id, { content: pack(), signal: AbortSignal.abort() }))
  assert.equal(packs.has(id), true)
  assert.deepEqual(await readdir(dir), [filename])
})

test('even matching digests cannot authorize wrong versions, IDs, shapes or oversized files', async t => {
  for (const content of [pack({ version: '3.5.1' }), pack({ schema: 2 }), pack({ id: 'advisor-mode' }),
    pack({ host: null }), pack({ client: ' ' }), pack({ client: '好'.repeat(MAX_PACK_BYTES / 2) })]) {
    const { packs, dir, file } = await fixture(t, { releases: { [id]: content } })
    await assert.rejects(packs.prepare(id, { content }), /invalid feature pack/)
    await mkdir(dir)
    await writeFile(file, content)
    assert.equal(packs.has(id), false)
    assert.equal(packs.host(id), null)
    assert.equal(packs.client(id), null)
  }
})

test('workspace assets are preferred but never trusted merely by location', async t => {
  let requests = 0
  const { local, packs } = await fixture(t, { fetchImpl: async () => { requests++; return new Response(pack()) } })
  await mkdir(local, { recursive: true })
  await writeFile(join(local, filename), pack().trim())
  await assert.rejects(packs.prepare(id), /invalid feature pack/)
  await writeFile(join(local, filename), pack())
  await packs.prepare(id)
  assert.equal(requests, 0)
  assert.equal(packs.has(id), true)
})

test('installed directory cannot be redirected to another location', async t => {
  const { packs, local, dir } = await fixture(t)
  await mkdir(local, { recursive: true })
  await writeFile(join(local, filename), pack())
  await symlink(local, dir, process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(packs.prepare(id), /invalid feature pack/)
  await assert.rejects(packs.remove(id), /invalid feature pack/)
  assert.equal(packs.has(id), false)
  assert.deepEqual(await readdir(local), [filename])
})

test('release fetch always uses the fixed version and repository; only the correct digest can install', async t => {
  const requests = []
  const responses = [new Response(pack().trim()), new Response('', { headers: { 'content-length': MAX_PACK_BYTES + 1 } }),
    new Response(null, { status: 302, headers: { location: 'https://example.org/' } }), new Response(pack())]
  const { packs } = await fixture(t, { fetchImpl: async url => { requests.push(url); return responses.shift() } })
  await assert.rejects(packs.prepare(id), { code: 'EXTENSION_CHECKSUM_MISMATCH' })
  await assert.rejects(packs.prepare(id), { code: 'EXTENSION_TOO_LARGE' })
  await assert.rejects(packs.prepare(id), /unexpected GitHub asset redirect/)
  assert.equal(packs.has(id), false)
  await packs.prepare(id)
  assert.equal(packs.has(id), true)
  assert.deepEqual(requests, Array(4).fill(`https://github.com/TZYCeng/DSH-The-Model-List/releases/download/v3.5.0/${filename}`))
})

test('aborting an in-flight download rejects even if the transport ignores cancellation', async t => {
  const started = Promise.withResolvers()
  const pending = Promise.withResolvers()
  const { packs } = await fixture(t, { fetchImpl: () => { started.resolve(); return pending.promise } })
  const controller = new AbortController()
  const result = packs.prepare(id, { signal: controller.signal })
  await started.promise
  controller.abort()
  await assert.rejects(result, { code: 'CANCELLED' })
  pending.resolve(new Response(pack()))
  assert.equal(packs.has(id), false)
})

test('the builder produces reproducible, separately loadable packs and --check never repairs drift', async t => {
  const { root, local, runtime } = await fixture(t)
  // Only test sources are used here. Resolve the workspace dev tool through a
  // temporary link, not by installing dependencies into the user profile.
  const linkType = process.platform === 'win32' ? 'junction' : 'dir'
  const esbuild = dirname(fileURLToPath(import.meta.resolve('esbuild/package.json')))
  await mkdir(join(root, 'node_modules'))
  await symlink(esbuild, join(root, 'node_modules/esbuild'), linkType)
  const build = join(root, 'scripts/build-packs.mjs')
  const index = join(root, 'lib/pack-index.js')
  await mkdir(dirname(build))
  await copyFile(new URL('../scripts/build-packs.mjs', import.meta.url), build)
  await writeFile(join(root, 'package.json'), '{"type":"module","version":"3.5.0"}')
  for (const entry of ['lib/command-mode.js', 'lib/subagent-descriptions.js', 'lib/advisor/index.js',
    'lib/native-media/index.js', 'client-src/advisor-picker.mjs', 'client-src/optional/family-picker.mjs',
    'client-src/optional/command-mode.mjs', 'client-src/optional/subagent-descriptions.mjs']) {
    const path = join(root, entry)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, entry.startsWith('lib/') ? host : client)
  }
  const run = (...args) => spawnSync(process.execPath, [build, ...args], { stdio: 'inherit' }).status
  assert.equal(run(), 0)
  const expected = await readFile(index, 'utf8')
  assert.equal(run('--check'), 0)
  assert.equal(run(), 0)
  assert.equal(await readFile(index, 'utf8'), expected)
  const { PACK_DIGESTS } = await import(`${pathToFileURL(index).href}?generated`)
  assert.deepEqual(Object.keys(PACK_DIGESTS), OPTIONAL_IDS)
  assert.equal((await readdir(local)).length, 5)
  for (const key of OPTIONAL_IDS) {
    const bytes = await readFile(join(local, `${key}-3.5.0.json`))
    assert.equal(digest(bytes), PACK_DIGESTS[key])
    const item = JSON.parse(bytes)
    assert.equal(item.id, key)
    assert.equal(item.version, '3.5.0')
    assert.equal(typeof item.host === 'string', key !== 'family-picker')
    assert.equal(typeof item.client === 'string', key !== 'native-media')
    assert.ok(!bytes.includes(root))
  }
  // The original isolated runtime still has its previous pin and must refuse the changed artifact.
  const previous = runtime.createOptionalPacks({ file: join(root, 'features.json') })
  await assert.rejects(previous.prepare(id), /invalid feature pack/)
  const asset = join(local, filename)
  await writeFile(asset, 'stale')
  assert.equal(spawnSync(process.execPath, [build, '--check'], { stdio: 'ignore' }).status, 1)
  assert.equal(await readFile(asset, 'utf8'), 'stale')
  assert.equal(await readFile(index, 'utf8'), expected)
})
