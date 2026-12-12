/** Public evidence transport is owned by one sweep; a failed mirror never cancels its siblings. */
import { boundedOperation } from './async-operation.js'
import { readResponseText } from './http-body.js'
import { PUBLIC_SOURCES, PUBLIC_BODY_LIMIT, huggingFaceUrl, readModelsDev, readOpenRouter, readHuggingFace, mergePublicSources } from './public-catalog.js'

/**
 * Turn a transport failure into something a user can act on.
 *
 * The common real-world causes here are a dead host, a captive portal, and a
 * TLS-intercepting proxy whose root CA is not trusted — the last one shows up
 * as `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` and reads like a plugin bug unless it
 * is named.
 * @param error - whatever the fetch rejected with.
 * @returns one human sentence.
 */
export function transportMessageOf(error) {
  const code = error?.cause?.code ?? error?.code
  if (typeof code === 'string') {
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'DNS 解析失败（域名不存在或无法解析）'
    if (code === 'ECONNREFUSED') return '连接被拒绝'
    if (code === 'ECONNRESET') return '连接被重置'
    if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') return '连接超时'
    if (code === 'CERT_HAS_EXPIRED') return 'TLS 证书已过期'
    if (code === 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' || code === 'SELF_SIGNED_CERT_IN_CHAIN') {
      return 'TLS 证书链不受信任（可能被本地代理拦截；把该代理的根证书装进系统信任库）'
    }
    if (code.startsWith('ERR_TLS') || code.startsWith('CERT_')) return `TLS 校验失败（${code}）`
  }
  const message = error?.message ?? String(error)
  if (/abort|timeout/i.test(message)) return '请求超时'
  return message
}

const PUBLIC_TIMEOUT_MS = 20_000
const MODELS_DEV_API_TIMEOUT_MS = 30_000
const RETRYABLE_CATALOG_STATUS = new Set([408, 500, 502, 503, 504])
const RETRYABLE_CATALOG_ERRORS = new Set([
  'TIMEOUT', 'ETIMEDOUT', 'ECONNRESET', 'EPIPE', 'EAI_AGAIN', 'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT',
])

function transientCatalogFailure(error, phase) {
  const code = error?.cause?.code ?? error?.code
  if (RETRYABLE_CATALOG_ERRORS.has(code)) return true
  // The underlying fetch can abort independently after headers (e.g. a
  // disconnected proxy). The caller's own abort is checked before retrying.
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError') return true
  return phase === 'body' && /\b(?:terminated|aborted|cancel(?:l)?ed|socket hang up|premature close)\b/i.test(error?.message ?? '')
}

function cancelCatalogBody(response) {
  // A broken stream's cancel hook need not finish before we can report failure.
  void response.body?.cancel?.().catch(() => {})
}

export function createSourceReader({ state, publicReport, publicControllers, publicTimeoutMs, huggingFaceHosts, now, trace, warn, fetchImpl, isDisposed }) {
  /**
   * Fetch one public source; a failure is an empty map, never a throw.
   *
   * Every outcome is recorded in `publicReport` so the panel can say *which*
   * source failed and why. Silence here was the reason "the catalogs return no
   * model data" was indistinguishable from "the catalogs were never read".
   */
  const readPublicSource = async (name, url, parser, signal) => {
    const entry = { name, url, status: 'pending', models: 0 }
    const startedAt = now()
    publicReport.push(entry)
    state.sources = publicReport
    if (signal?.aborted || isDisposed()) {
      entry.status = 'cancelled'
      return new Map()
    }
    const controller = new AbortController()
    const abortFetch = () => controller.abort()
    signal?.addEventListener('abort', abortFetch, { once: true })
    publicControllers.add(controller)
    const modelsDevApi = url === PUBLIC_SOURCES.modelsDevApi
    const timeoutMs = publicTimeoutMs ?? (modelsDevApi ? MODELS_DEV_API_TIMEOUT_MS : PUBLIC_TIMEOUT_MS)
    const maxAttempts = modelsDevApi ? 2 : 1
    try {
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        entry.attempts = attempt
        let phase = 'request'
        let result
        try {
          // Fetch and drain under one deadline and one signal. A deadline is a
          // timeout; only aborting the parent is a user cancellation.
          result = await boundedOperation(async localSignal => {
            const response = await fetchImpl(url, {
              headers: { accept: 'application/json' },
              signal: localSignal,
              redirect: 'error',
            })
            if (localSignal.aborted || !response.ok) {
              cancelCatalogBody(response)
              localSignal.throwIfAborted()
              return { status: response.status }
            }
            phase = 'body'
            const declared = Number(response.headers?.get?.('content-length'))
            if (Number.isFinite(declared) && declared > PUBLIC_BODY_LIMIT) {
              cancelCatalogBody(response)
              throw new Error('response body is too large')
            }
            return { text: await readResponseText(response, PUBLIC_BODY_LIMIT, localSignal) }
          }, { signal: controller.signal, timeoutMs, label: 'public catalog download' })
        } catch (error) {
          controller.signal.throwIfAborted()
          if (error?.message === 'response body is too large') {
            entry.status = 'too-large'
            entry.message = `over ${PUBLIC_BODY_LIMIT} bytes`
            warn(`model-visibility: public catalog ${url} is too large`, error)
            return new Map()
          }
          if (attempt < maxAttempts && transientCatalogFailure(error, phase)) continue
          entry.status = 'failed'
          entry.message = error?.code === 'TIMEOUT'
            ? `${phase}: 请求超时（${timeoutMs} ms）`
            : `${phase}: ${transportMessageOf(error)}`
          warn(`model-visibility: public catalog ${url} unavailable`, error)
          return new Map()
        }
        if (result.text === undefined) {
          if (attempt < maxAttempts && RETRYABLE_CATALOG_STATUS.has(result.status)) continue
          entry.status = 'http'
          entry.message = `HTTP ${result.status}`
          return new Map()
        }
        let body
        try {
          body = JSON.parse(result.text)
        } catch (_error) {
          entry.status = 'bad-json'
          return new Map()
        }
        const facts = parser(body, name)
        entry.models = facts.size
        entry.bytes = Buffer.byteLength(result.text, 'utf8')
        entry.status = facts.size > 0 ? 'ok' : 'empty'
        return facts
      }
    } catch (error) {
      if (controller.signal.aborted) entry.status = 'cancelled'
      else {
        entry.status = 'failed'
        entry.message = transportMessageOf(error)
        warn(`model-visibility: public catalog ${url} unavailable`, error)
      }
      return new Map()
    } finally {
      signal?.removeEventListener('abort', abortFetch)
      publicControllers.delete(controller)
      if (['failed', 'http', 'bad-json', 'too-large'].includes(entry.status)) state.sourceFailures += 1
      trace('catalog', { source: parser === readHuggingFace ? 'huggingface' : name, status: entry.status, count: entry.models, durationMs: now() - startedAt })
    }
  }

  /**
   * Read every public catalog.
   *
   * The provider-free models.dev list supplies canonical metadata; its
   * provider-qualified `api.json` fills native efforts before other catalogs
   * can supply their route-specific options. A failure in one source
   * never removes the others. Hugging Face is tried across its mirrors, so a
   * blocked canonical host does not remove open-weight coverage.
   */
  const publicIndex = async (signal) => {
    const [modelsDevFree, openRouter, huggingFace, modelsDevAll] = await Promise.all([
      readPublicSource('models.dev/models.json', PUBLIC_SOURCES.modelsDevModels, readModelsDev, signal),
      readPublicSource('openrouter', PUBLIC_SOURCES.openRouter, readOpenRouter, signal),
      readHuggingFaceAcrossMirrors(signal),
      readPublicSource('models.dev/api.json', PUBLIC_SOURCES.modelsDevApi, readModelsDev, signal),
    ])
    return mergePublicSources(modelsDevFree, modelsDevAll, openRouter, huggingFace)
  }

  /**
   * Try each Hugging Face host until one returns a usable listing.
   *
   * Only the successful host is reported; the others are recorded as skipped
   * so the panel can show "canonical host blocked, mirror used" instead of a
   * mute failure.
   */
  const readHuggingFaceAcrossMirrors = async (signal) => {
    const tried = []
    for (const host of huggingFaceHosts) {
      if (signal?.aborted || isDisposed()) break
      const before = publicReport.length
      const facts = await readPublicSource(`huggingface ${host.replace(/^https?:\/\//, '')}`, huggingFaceUrl(host), readHuggingFace, signal)
      const entry = publicReport[before]
      tried.push({ host, status: entry?.status ?? 'unknown' })
      if (facts.size > 0) {
        // Collapse the failed attempts into the one that worked, so the source
        // list stays short and the reason the canonical host was skipped is
        // still visible in `message`.
        if (tried.length > 1) {
          const skipped = tried.slice(0, -1).map((item) => item.host.replace(/^https?:\/\//, ''))
          if (entry !== undefined) {
            entry.message = [entry.message, `已回退（${skipped.join(' / ')} 不可用）`]
              .filter(Boolean)
              .join('；')
          }
        }
        return facts
      }
    }
    return new Map()
  }

  return publicIndex
}
