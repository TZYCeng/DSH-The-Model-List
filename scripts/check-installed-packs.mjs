// Run against an offline npm installation, not the checkout (which contains every pack).
// node scripts/check-installed-packs.mjs <installed-package-directory> [feature-pack-directory]
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

if (!process.argv[2]) throw new Error('An isolated installed package directory is required')
const root = resolve(process.argv[2])
const assets = resolve(process.argv[3] ?? join(import.meta.dirname, '../dist/feature-packs'))
const fromPackage = file => import(pathToFileURL(join(root, file)).href)
const defaults = ['model-catalog', 'capability-verifier', 'bulk-efforts', 'official-auxiliary-model', 'response-compat']
const optional = ['family-picker', 'command-mode', 'subagent-descriptions', 'advisor-mode', 'native-media']
for (const name of ['lib/advisor', 'lib/native-media', 'lib/command-mode.js', 'lib/subagent-descriptions.js',
  'lib/agent-scope.js', 'client-src/optional', 'dist/feature-packs']) {
  assert.ok(!existsSync(join(root, name)), `Unexpected optional code in main package: ${name}`)
}
for (const name of ['index.js', 'relay-host.js', 'response-host.js']) await fromPackage(name)
const { createFeatureManifest, changeFeatureSelection } = await fromPackage('lib/feature-catalog.js')
const { OPTIONAL_IDS, createOptionalPacks } = await fromPackage('lib/optional-packs.js')
assert.deepEqual(new Set(OPTIONAL_IDS), new Set(optional))
const initial = createFeatureManifest().features
const ids = (rows, key) => rows.filter(row => row[key]).map(row => row.id).sort()
for (const field of ['installed', 'enabled', 'defaultEnabled']) assert.deepEqual(ids(initial, field), [...defaults].sort())
const dir = await mkdtemp(join(tmpdir(), 'tml-installed-'))
let network = 0
const open = () => createOptionalPacks({
  file: join(dir, 'features.json'),
  fetchImpl() { network++; throw new Error('Unexpected download') },
})
try {
  const packs = open()
  const assertInstalled = expected => {
    const afterRestart = open()
    assert.deepEqual(optional.filter(afterRestart.has), expected)
    for (const id of optional) {
      assert.equal(Boolean(afterRestart.host(id)), expected.includes(id) && id !== 'family-picker', `Host: ${id}`)
      assert.equal(Boolean(afterRestart.client(id)), expected.includes(id) && id !== 'native-media', `Client: ${id}`)
    }
  }
  assertInstalled([])
  const install = async id => {
    const item = initial.find(row => row.id === id)
    const content = await readFile(join(assets, `${id}-${item.version}.json`), 'utf8')
    await packs.prepare(id, { content })
  }
  for (const id of optional) {
    await install(id)
    assertInstalled([id])
    const selected = changeFeatureSelection(defaults, id, true)
    const rows = createFeatureManifest(selected, { installedPacks: optional.filter(packs.has) }).features
    assert.deepEqual(ids(rows, 'enabled'), [...defaults, id].sort())
    await packs.remove(id)
    assertInstalled([])
    assert.deepEqual(ids(createFeatureManifest(selected).features, 'enabled'), [...defaults].sort())
  }
  for (const id of optional) await install(id)
  assertInstalled(optional)
  for (const [i, id] of optional.entries()) {
    await packs.remove(id)
    assertInstalled(optional.slice(i + 1))
  }
  assert.deepEqual(await readdir(join(dir, 'feature-packs')), [])
  assert.equal(network, 0)
  console.log('OK: 3 Host entries; 5 defaults; 5 isolated installs; combined install and removal; 0 downloads')
} finally {
  await rm(dir, { recursive: true, force: true })
}
