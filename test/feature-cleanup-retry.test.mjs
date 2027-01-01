import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { FAMILY_PICKER_ID as id } from '../lib/feature-catalog.js'
import { createFeatureManager } from '../lib/feature-manager.js'

async function fixture(t) {
  const dir = await mkdtemp(join(import.meta.dirname, '.cleanup-retry-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'state.json')
  const stored = new Set()
  const packs = {
    has: key => stored.has(key),
    prepare: async key => { stored.add(key) },
    remove: async key => { stored.delete(key) },
    client: () => 'picker',
  }
  const open = () => createFeatureManager({ file, packs })
  return { open, packs, file, stored }
}

test('revoke before cleanup and retry a failed uninstall after restart', async t => {
  const { open, packs } = await fixture(t)
  const manager = open()
  await manager.install({ id })
  assert.equal(manager.isEnabled(id), true)
  let stopped = 0
  manager.onDisable(id, () => { stopped++ })
  const remove = packs.remove
  let duringCleanup
  packs.remove = async () => {
    duringCleanup = [manager.isEnabled(id), manager.client(id), stopped]
    throw new Error('busy')
  }
  await assert.rejects(manager.uninstall({ id }), /busy/)
  assert.deepEqual(duringCleanup, [false, null, 1])
  assert.equal(packs.has(id), true)
  let retries = 0
  packs.remove = async () => { retries++; throw new Error('busy') }
  const restarted = open()
  assert.equal(restarted.isEnabled(id), false)
  await assert.rejects(restarted.change({ id, enabled: true }))
  assert.equal(retries, 1)
  assert.equal(packs.has(id), true)
  packs.remove = remove
  await restarted.uninstall({ id })
  assert.equal(packs.has(id), false)
  assert.equal(open().isEnabled(id), false)
})

for (const existing of [false, true]) {
  test(`failed state commit preserves prior pack presence: ${existing}`, async t => {
    const { open, packs, file, stored } = await fixture(t)
    if (existing) stored.add(id)
    const manager = open()
    // A directory at the destination makes atomic rename fail on all platforms.
    await mkdir(file)
    await assert.rejects(manager.install({ id }), error => !!error.code && error.syscall === 'rename')
    assert.equal(packs.has(id), existing)
    assert.equal(manager.isEnabled(id), false)
  })
}

test('abort after preparation also discards the newly written pack', async t => {
  const { open, packs } = await fixture(t)
  const controller = new AbortController()
  const prepare = packs.prepare
  packs.prepare = async key => { await prepare(key); controller.abort() }
  const manager = open()
  await assert.rejects(manager.install({ id }, { signal: controller.signal }), { name: 'AbortError' })
  assert.equal(packs.has(id), false)
  assert.equal(manager.isEnabled(id), false)
})

test('startup retries leftover bytes before queued reinstall', async t => {
  const { open, packs } = await fixture(t)
  const manager = open()
  await manager.install({ id })
  const remove = packs.remove
  packs.remove = async () => { throw new Error('busy') }
  await assert.rejects(manager.uninstall({ id }), /busy/)
  let cleaned = false
  packs.remove = async key => {
    await remove(key)
    cleaned = true
  }
  const restarted = open()
  assert.equal(restarted.isEnabled(id), false)
  await restarted.install({ id })
  assert.equal(cleaned, true)
  assert.equal(packs.has(id), true)
  assert.equal(restarted.isEnabled(id), true)
})
