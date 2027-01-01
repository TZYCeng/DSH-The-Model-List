import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, readSync,
  rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { boundedOperation } from './async-operation.js'
import { downloadExtension } from './github-extensions.js'
import { PACK_DIGESTS } from './pack-index.js'

export const MAX_PACK_BYTES = 2 * 1024 * 1024
export const OPTIONAL_IDS = Object.freeze(Object.keys(PACK_DIGESTS))
const version = '3.5.1'
const repository = 'TZYCeng/DSH-The-Model-List'
const localDir = resolve(import.meta.dirname, '../dist/feature-packs')
const requireModule = createRequire(import.meta.url)
const filename = id => `${id}-${version}.json`

export function packDigest(id) {
  return OPTIONAL_IDS.includes(id) && /^[a-f0-9]{64}$/.test(PACK_DIGESTS[id]) ? PACK_DIGESTS[id] : null
}

function invalid() {
  throw new Error('invalid feature pack')
}

// Check the exact transport bytes before parsing, including for already installed packs.
function verify(id, bytes) {
  if (bytes.length > MAX_PACK_BYTES || createHash('sha256').update(bytes).digest('hex') !== packDigest(id)) invalid()
  const pack = JSON.parse(bytes.toString('utf8'))
  const module = source => typeof source === 'string' && source.trim().length > 0
  if (pack?.id !== id || pack.version !== version || pack.schema !== 1 ||
      !(id === 'family-picker' ? pack.host === undefined : module(pack.host)) ||
      !(id === 'native-media' ? pack.client === undefined : module(pack.client))) invalid()
  return pack
}

function checkDirectory(dir) {
  const stat = lstatSync(dir)
  if (!stat.isDirectory() || stat.isSymbolicLink()) invalid()
}

// Avoid unbounded readFileSync, even if a file grows between stat and read.
function readPack(dir, id) {
  checkDirectory(dir)
  const path = join(dir, filename(id))
  if (!lstatSync(path).isFile()) invalid()
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || !stat.size || stat.size > MAX_PACK_BYTES) invalid()
    const bytes = Buffer.alloc(stat.size + 1)
    let offset = 0
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset)
      if (!count) break
      offset += count
    }
    if (offset !== stat.size) invalid()
    return bytes.subarray(0, offset)
  } finally { closeSync(fd) }
}

async function source(id, content, signal, fetchImpl) {
  if (content !== undefined) {
    if (typeof content !== 'string' || Buffer.byteLength(content) > MAX_PACK_BYTES) invalid()
    return Buffer.from(content)
  }
  // A malformed workspace asset fails closed; only a missing asset permits download.
  try { return readPack(localDir, id) } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const manifest = { id, version, repository, asset: filename(id), sha256: packDigest(id) }
  const asset = await boundedOperation(abort => downloadExtension(manifest, {
    signal: abort, maxBytes: MAX_PACK_BYTES, fetchImpl,
  }), { signal, timeoutMs: 30_000, label: 'feature pack download' })
  return Buffer.from(asset.bytes)
}

// Node 24 / Desktop support synchronous require(ESM). Never load a pre-existing
// extracted module: materialize only verified bytes in a fresh private directory.
function loadModule(dir, source) {
  const temp = mkdtempSync(join(dir, '.load-'))
  const path = join(temp, 'host.mjs')
  try {
    writeFileSync(path, source, { mode: 0o600, flag: 'wx' })
    return requireModule(path)
  } finally {
    try { unlinkSync(path) } finally { rmdirSync(temp) }
  }
}

export function createOptionalPacks({ file, fetchImpl } = {}) {
  const dir = file && resolve(dirname(file), 'feature-packs')
  const modules = new Map()
  const installed = id => {
    if (!dir || !packDigest(id)) return null
    try { return verify(id, readPack(dir, id)) } catch { return null }
  }

  async function prepare(id, { content, signal } = {}) {
    if (!dir || !packDigest(id)) invalid()
    signal?.throwIfAborted()
    const bytes = await source(id, content, signal, fetchImpl)
    verify(id, bytes)
    signal?.throwIfAborted()
    // Both copies must match the pinned digest. Keep the existing file intact.
    if (installed(id)) return
    await mkdir(dir, { recursive: true, mode: 0o700 })
    checkDirectory(dir)
    const target = join(dir, filename(id))
    const temp = `${target}.${randomUUID()}.tmp`
    try {
      await writeFile(temp, bytes, { flag: 'wx', mode: 0o600, signal })
      signal?.throwIfAborted()
      await rename(temp, target)
    } finally { await unlink(temp).catch(() => {}) }
  }

  function host(id) {
    const pack = installed(id)
    if (!pack?.host) return null
    try {
      if (!modules.has(id)) modules.set(id, loadModule(dir, pack.host))
      return modules.get(id)
    } catch { return null }
  }

  async function remove(id) {
    if (!dir || !packDigest(id)) invalid()
    try {
      checkDirectory(dir)
      await unlink(join(dir, filename(id)))
    } catch (error) { if (error.code !== 'ENOENT') throw error }
    modules.delete(id)
  }

  return Object.freeze({ prepare, has: id => !!installed(id), host, client: id => installed(id)?.client ?? null, remove })
}
