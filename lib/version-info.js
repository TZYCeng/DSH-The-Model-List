import manifest from '../package.json' with { type: 'json' }
import { boundedOperation } from './async-operation.js'
import { readResponseText } from './http-body.js'

const DIST_TAGS = `https://registry.npmjs.org/-/package/${encodeURIComponent(manifest.name)}/dist-tags`
const NUMERIC = /^\d+$/
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

function parseVersion(value) {
  if (typeof value !== 'string' || value.length > 128) return null
  const match = SEMVER.exec(value)
  if (!match || match[0] !== value) return null
  const prerelease = match[4]?.split('.') ?? []
  if (prerelease.some(id => NUMERIC.test(id) && id.length > 1 && id.startsWith('0'))) return null
  return { core: match.slice(1, 4), prerelease }
}

const order = (a, b) => a === b ? 0 : a < b ? -1 : 1
const numberOrder = (a, b) => order(a.length, b.length) || order(a, b)

function compareVersions(a, b) {
  for (const [index, id] of a.core.entries()) {
    const result = numberOrder(id, b.core[index])
    if (result) return result
  }
  const left = a.prerelease, right = b.prerelease
  if (!left.length || !right.length) return order(!left.length, !right.length)
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const x = left[i], y = right[i]
    const xn = NUMERIC.test(x), yn = NUMERIC.test(y)
    const result = xn && yn ? numberOrder(x, y) : xn !== yn ? (xn ? -1 : 1) : order(x, y)
    if (result) return result
  }
  return order(left.length, right.length)
}

/** Local reads never check the network. Explicit checks share one bounded fetch. */
export function createVersionInfo({ fetchImpl = globalThis.fetch, timeoutMs = 5000, current = manifest.version } = {}) {
  const lifetime = new AbortController()
  const base = { current, package: manifest.name, source: 'local', latest: null, comparison: null, error: null }
  const fromRegistry = { ...base, source: 'npm' }
  let inflight

  const lookup = async (signal) => {
    const response = await fetchImpl(DIST_TAGS, { signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { accept: 'application/json' } })
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      return { ...fromRegistry, error: 'unavailable' }
    }
    const latest = JSON.parse(await readResponseText(response, 16 * 1024, signal))?.latest
    const installed = parseVersion(current), published = parseVersion(latest)
    if (!installed || !published) return { ...fromRegistry, error: 'invalid-version' }
    const comparison = compareVersions(installed, published)
    return { ...fromRegistry, latest, comparison: comparison < 0 ? 'update-available' : comparison > 0 ? 'local-newer' : 'up-to-date' }
  }

  const read = async ({ check = false } = {}) => {
    if (!check) return { ...base }
    if (!inflight) {
      inflight = boundedOperation(lookup, { signal: lifetime.signal, timeoutMs, label: 'npm version check' })
        .catch(error => ({ ...fromRegistry, error: error?.code === 'TIMEOUT' ? 'timeout' : 'unavailable' }))
        .finally(() => { inflight = undefined })
    }
    return inflight
  }
  return { read, dispose: () => lifetime.abort() }
}
