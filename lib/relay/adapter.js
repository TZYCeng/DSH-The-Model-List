import { LlmAdapter, LlmError, attributionHeaders } from '@deepseek-ai/dsh-llm'
import { buildRequest } from './request.js'
import { streamMessages } from './stream.js'

function statusCode(status) {
  if (status === 401 || status === 403) return 'AUTH'
  if (status === 429) return 'RATE_LIMIT'
  if (status >= 500) return 'SERVER'
  if (status === 400 || status === 413 || status === 422) return 'INVALID_REQUEST'
  return `HTTP_${status}`
}

export class MessagesRelayAdapter extends LlmAdapter {
  #routes
  #credentials
  #attachments

  constructor(routes, credentials, attachments) {
    super()
    this.#routes = new Map(routes.map(route => [route.provider, route]))
    this.#credentials = credentials
    this.#attachments = attachments
  }

  #route(provider) {
    const route = this.#routes.get(provider)
    if (!route) throw new LlmError('Unknown Messages relay provider', 'NO_ADAPTER')
    return route
  }

  #model(provider, model) {
    const listed = this.#route(provider).models.get(model)
    if (!listed) throw new LlmError('Model is not declared for this Messages relay route', 'INVALID_REQUEST')
    return listed
  }

  providerInfo(provider) {
    return { id: provider, name: this.#route(provider).name }
  }

  async listModels(provider) {
    return [...this.#route(provider).models.values()].map(({ id, name, image }) => ({
      provider, id, name, inputModalities: image ? ['text', 'image'] : ['text'],
    }))
  }

  async resolveModel(provider, model, signal) {
    signal?.throwIfAborted()
    const { id, name, image, contextWindow, maxTokens = 4096 } = this.#model(provider, model)
    return {
      provider, id, name, inputModalities: image ? ['text', 'image'] : ['text'],
      defaultMaxTokens: maxTokens,
      ...(contextWindow === undefined ? {} : { context: { contextWindow } }),
    }
  }

  async *stream(options) {
    const { provider, model, signal } = options
    signal?.throwIfAborted()
    const { endpoint, apiKeyRef, promptCaching } = this.#route(provider)
    const request = await buildRequest(options, this.#model(provider, model), promptCaching, ref =>
      this.#attachments.readImageRequest(ref, this.imageRequestTarget(provider, model, ref), signal),
    )
    signal?.throwIfAborted()
    let credential
    try { credential = await this.#credentials.resolve(apiKeyRef) } catch {
      throw new LlmError('Could not resolve Messages relay API key reference', 'AUTH')
    }
    signal?.throwIfAborted()
    const key = typeof credential?.value === 'string' ? credential.value.trim() : ''
    if (credential === undefined) throw new LlmError('Messages relay API key reference is not configured', 'MISSING_CREDENTIAL')
    if (!/^[!-~]+$/.test(key)) throw new LlmError('Messages relay API key is invalid', 'INVALID_CREDENTIAL')
    let response
    try {
      response = await fetch(endpoint, {
        method: 'POST', redirect: 'manual', credentials: 'omit', signal,
        headers: {
          ...attributionHeaders(),
          'content-type': 'application/json', accept: 'text/event-stream',
          'anthropic-version': '2023-06-01', 'x-api-key': key,
        },
        body: JSON.stringify(request),
      })
    } catch {
      signal?.throwIfAborted()
      throw new LlmError('Messages relay request failed', 'TRANSPORT')
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      throw new LlmError(`Messages relay returned HTTP ${response.status}`, statusCode(response.status), { status: response.status })
    }
    if (!response.body || !/^text\/event-stream(?:\s*;|\s*$)/i.test(response.headers.get('content-type') ?? '')) {
      await response.body?.cancel().catch(() => {})
      throw new LlmError('Messages relay response is not an SSE stream', 'MALFORMED_RESPONSE')
    }
    yield* streamMessages(response.body, new Set(request.tools?.map(tool => tool.name)))
  }
}
