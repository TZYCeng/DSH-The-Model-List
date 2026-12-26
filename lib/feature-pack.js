import { createHash } from 'node:crypto'
import { downloadExtension } from './github-extensions.js'

export const GUIDE_ID = 'verification-guide'
// The Host selects both the asset and its digest; no URL or code comes from the client.
export const GUIDE_PACK = Object.freeze({
  id: GUIDE_ID, version: '3.3.0', coreApi: 1,
  repository: 'TZYCeng/DSH-The-Model-List', asset: 'verification-guide.json',
  sha256: 'b4f50a9ad4ddc5bf7e93670821b8fcf9caa80295f269497b2207950d1e16ad49',
  engines: Object.freeze({ dsh: '>=0.4.0-alpha.1' }),
  dependencies: Object.freeze([]), optional: true,
})

export async function downloadGuide({ signal, fetchImpl } = {}) {
  const asset = await downloadExtension(GUIDE_PACK, { signal, fetchImpl, maxBytes: 64 * 1024 })
  return Buffer.from(asset.bytes).toString('utf8')
}

export function decodeGuide(content) {
  if (typeof content !== 'string' || content.length > 64 * 1024) return null
  if (createHash('sha256').update(content).digest('hex') !== GUIDE_PACK.sha256) return null
  const pack = JSON.parse(content)
  if (pack.id !== GUIDE_ID || pack.version !== GUIDE_PACK.version || !Array.isArray(pack.entries)) return null
  return { content, entries: pack.entries }
}
