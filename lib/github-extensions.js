import { createHash } from 'node:crypto'

const ID = /^[a-z][a-z0-9-]{1,63}$/
const VERSION = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/
const SHA256 = /^[0-9a-f]{64}$/i
const GITHUB_HOSTS = new Set(['github.com', 'raw.githubusercontent.com'])
const MAX_MANIFEST_BYTES = 256 * 1024
const MAX_ASSET_BYTES = 16 * 1024 * 1024

function required(value, field) {
  if (typeof value !== 'string' || value.trim() === '') throw new TypeError(`extension ${field} is required`)
  return value.trim()
}

function githubRepository(value) {
  const raw = required(value, 'repository').replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '')
  const parts = raw.split('/')
  if (parts.length !== 2 || !parts.every(part => /^[A-Za-z0-9_.-]+$/.test(part))) throw new TypeError('extension repository must be owner/name on GitHub')
  return `${parts[0]}/${parts[1]}`
}

export function validateExtensionManifest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('extension manifest must be an object')
  const id = required(input.id, 'id')
  if (!ID.test(id)) throw new TypeError(`invalid extension id: ${id}`)
  const version = required(input.version, 'version').replace(/^v/, '')
  if (!VERSION.test(version)) throw new TypeError(`invalid extension version: ${version}`)
  const asset = required(input.asset, 'asset')
  if (asset.includes('/') || asset.includes('\\') || asset.includes('..')) throw new TypeError('extension asset must be a file name')
  const sha256 = required(input.sha256, 'sha256').toLowerCase()
  if (!SHA256.test(sha256)) throw new TypeError('extension sha256 must be 64 hexadecimal characters')
  const engines = input.engines && typeof input.engines === 'object' ? input.engines : {}
  return Object.freeze({
    id, version, repository: githubRepository(input.repository), asset, sha256,
    coreApi: Number.isSafeInteger(input.coreApi) && input.coreApi > 0 ? input.coreApi : 1,
    engines: Object.freeze({ dsh: typeof engines.dsh === 'string' ? engines.dsh : '*' }),
    dependencies: Object.freeze(Array.isArray(input.dependencies) ? input.dependencies.filter(value => typeof value === 'string') : []),
    optional: input.optional !== false,
  })
}

export function githubReleaseAssetUrl(manifest) {
  const item = validateExtensionManifest(manifest)
  return `https://github.com/${item.repository}/releases/download/v${item.version}/${encodeURIComponent(item.asset)}`
}

function checkedUrl(value) {
  const url = new URL(required(value, 'indexUrl'))
  if (url.protocol !== 'https:' || !GITHUB_HOSTS.has(url.hostname.toLowerCase()) || url.username || url.password) throw new TypeError('extension index must be an HTTPS GitHub URL')
  return url
}

async function readBytes(response, maxBytes, signal) {
  const length = Number(response.headers?.get?.('content-length'))
  if (Number.isFinite(length) && length > maxBytes) throw Object.assign(new Error('extension payload is too large'), { code: 'EXTENSION_TOO_LARGE' })
  if (response.body?.getReader) {
    const reader = response.body.getReader()
    const chunks = []
    let size = 0
    try {
      for (;;) {
        signal?.throwIfAborted()
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > maxBytes) throw Object.assign(new Error('extension payload is too large'), { code: 'EXTENSION_TOO_LARGE' })
        chunks.push(value)
      }
    } catch (error) {
      await reader.cancel().catch(() => {})
      throw error
    } finally { reader.releaseLock() }
    const result = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.byteLength }
    return result
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength > maxBytes) throw Object.assign(new Error('extension payload is too large'), { code: 'EXTENSION_TOO_LARGE' })
  signal?.throwIfAborted?.()
  return bytes
}

export async function downloadExtension(manifest, { fetchImpl = globalThis.fetch, signal, maxBytes = MAX_ASSET_BYTES } = {}) {
  const item = validateExtensionManifest(manifest)
  if (typeof fetchImpl !== 'function') throw new Error('fetch is unavailable')
  const url = githubReleaseAssetUrl(item)
  let response = await fetchImpl(url, { method: 'GET', redirect: 'manual', signal, headers: { accept: 'application/octet-stream' } })
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers?.get?.('location')
    await response.body?.cancel?.()
    const target = new URL(location || '', url)
    if (target.protocol !== 'https:' || target.host !== 'release-assets.githubusercontent.com' || target.username || target.password) {
      throw new TypeError('unexpected GitHub asset redirect')
    }
    response = await fetchImpl(target.href, { method: 'GET', redirect: 'error', signal, headers: { accept: 'application/octet-stream' } })
  }
  if (!response?.ok) throw Object.assign(new Error(`extension download failed (${response?.status ?? 0})`), { code: 'EXTENSION_DOWNLOAD_FAILED', status: response?.status })
  const bytes = await readBytes(response, maxBytes, signal)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (sha256 !== item.sha256) throw Object.assign(new Error('extension checksum mismatch'), { code: 'EXTENSION_CHECKSUM_MISMATCH' })
  return Object.freeze({ manifest: item, url, bytes, sha256 })
}

export function createExtensionCatalog({ fetchImpl = globalThis.fetch } = {}) {
  return Object.freeze({
    async loadIndex(indexUrl, { signal } = {}) {
      if (typeof fetchImpl !== 'function') throw new Error('fetch is unavailable')
      const url = checkedUrl(indexUrl)
      const response = await fetchImpl(url, { method: 'GET', redirect: 'error', signal, headers: { accept: 'application/json' } })
      if (!response?.ok) throw Object.assign(new Error(`extension index failed (${response?.status ?? 0})`), { code: 'EXTENSION_INDEX_FAILED', status: response?.status })
      const bytes = await readBytes(response, MAX_MANIFEST_BYTES, signal)
      let value
      try { value = JSON.parse(new TextDecoder().decode(bytes)) } catch { throw Object.assign(new Error('extension index is not valid JSON'), { code: 'EXTENSION_INDEX_INVALID' }) }
      const rows = Array.isArray(value) ? value : value?.extensions
      if (!Array.isArray(rows)) throw Object.assign(new Error('extension index must contain an extensions array'), { code: 'EXTENSION_INDEX_INVALID' })
      return rows.map(validateExtensionManifest)
    },
    download: (manifest, options) => downloadExtension(manifest, { ...options, fetchImpl }),
  })
}
