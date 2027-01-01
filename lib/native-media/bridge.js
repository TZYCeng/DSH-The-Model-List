import { AsyncLocalStorage } from 'node:async_hooks'
import { Buffer } from 'node:buffer'
import { createHash, randomUUID } from 'node:crypto'
import { isMainAgent } from '../agent-scope.js'
import { classifyMedia, encodeMedia, MAX_MEDIA_BYTES, MAX_TOTAL_BYTES } from './codec.js'

const INVALID = 'Native media: could not verify this attachment or its request. No media was uploaded.'
const UNSUPPORTED = 'Native media requires a compatible DSH pi-ai OpenAI Chat or Gemini route. Select another model or disable native media.'
const LIMIT = 'Native media accepts at most 16 files, 10 MiB each and 15 MiB in total.'
const requireMatch = (ok, message = INVALID) => { if (!ok) throw new Error(message) }
const direct = msg => msg?.role === 'user' && msg.source?.kind === 'user' && !msg.source.form && typeof msg.id === 'string' && msg.id.length > 0
const matches = (a, b) => a?.attachmentId === b.attachmentId && a.name === b.name && a.bytes === b.bytes
const sameRoute = (a, b) => a.provider === b.provider && a.model === b.model && a.sessionId === b.sessionId && a.signal === b.signal && a.purpose === undefined

// The claimed inbox, not the full history and not a plugin's injected context,
// is the authority for new file occurrences. Keep only reference metadata.
function claimedFiles(messages) {
  const files = []
  for (const message of messages) {
    if (!direct(message)) continue
    for (const [index, block] of message.content.entries()) {
      if (block.type !== 'file') continue
      const ref = block.attachment
      const format = classifyMedia(ref?.name)
      if (!format) continue
      const { attachmentId, name, bytes } = ref
      files.push({ id: message.id, index, format, ref: { attachmentId, name, bytes } })
      if (files.length > 16) return files
    }
  }
  return files
}

function occurrence(messages, file) {
  const candidates = messages.filter(msg => msg.id === file.id)
  requireMatch(candidates.length === 1 && direct(candidates[0]))
  return candidates[0]
}

function verifyFiles(messages, files) {
  let total = 0
  requireMatch(files.length <= 16, LIMIT)
  for (const file of files) {
    const block = occurrence(messages, file).content[file.index]
    requireMatch(block?.type === 'file' && matches(block.attachment, file.ref))
    const { attachmentId, bytes } = file.ref
    requireMatch(typeof attachmentId === 'string' && /^[a-f0-9]{64}$/.test(attachmentId) && Number.isSafeInteger(bytes) && bytes > 0)
    total += bytes
    requireMatch(bytes <= MAX_MEDIA_BYTES && total <= MAX_TOTAL_BYTES, LIMIT)
  }
}

// Replace only the exact projection at the verified position. A literal handle
// in the prompt, history or a tool result can never become a media capability.
function markProjected(options, files, llm) {
  const messages = options.messages.slice()
  for (const file of files) {
    const message = occurrence(messages, file)
    const block = message.content[file.index]
    requireMatch(block?.type === 'text' && block.text === llm.fileRequestText(file.ref))
    const content = message.content.slice()
    content[file.index] = { type: 'text', text: file.marker }
    messages[messages.indexOf(message)] = { ...message, content }
  }
  return { ...options, messages }
}

async function readMedia(store, { ref, format }, api, signal) {
  signal.throwIfAborted()
  const bytes = Buffer.alloc(ref.bytes)
  try {
    let size = 0
    for await (const chunk of store.readFileStream(ref, signal)) {
      signal.throwIfAborted()
      requireMatch(chunk instanceof Uint8Array && chunk.length > 0 && size + chunk.length <= ref.bytes)
      bytes.set(chunk, size)
      size += chunk.length
    }
    signal.throwIfAborted()
    requireMatch(size === ref.bytes && createHash('sha256').update(bytes).digest('hex') === ref.attachmentId)
    return encodeMedia(format, bytes, api, signal)
  } catch {
    // Storage errors can include local paths. Never send those to the SDK.
    throw new Error(signal.aborted ? 'Native media cancelled.' : INVALID)
  } finally { bytes.fill(0) }
}

async function withMedia(payload, api, call, signal) {
  const google = api === 'google-generative-ai'
  const rows = google ? 'contents' : 'messages'
  const parts = google ? 'parts' : 'content'
  requireMatch(Array.isArray(payload?.[rows]))
  const pending = new Map(call.files.map(file => [file.marker, file]))
  const slots = []
  const output = payload[rows].map(row => {
    if (!Array.isArray(row[parts])) return row
    const blocks = row[parts].slice()
    for (const [i, block] of blocks.entries()) {
      const file = pending.get(block?.text)
      if (!file) continue
      requireMatch(row.role === 'user' && (google || block.type === 'text') && !file.found)
      file.found = true
      slots.push({ blocks, i, file })
    }
    return { ...row, [parts]: blocks }
  })
  requireMatch(slots.length === call.files.length && slots.every(({ file }, i) => file === call.files[i]))
  const store = call.scope.get?.('attachments')
  requireMatch(typeof store?.readFileStream === 'function')
  for (const { blocks, i, file } of slots) {
    requireMatch(call.enabled())
    blocks[i] = await readMedia(store, file, api, signal)
  }
  signal.throwIfAborted()
  requireMatch(call.enabled())
  call.converted = true
  return { ...payload, [rows]: output }
}

// In DSH 0.4 the adapter already captured a generation in prepareCall(). The
// per-dispatch facade delegates resolution and transport to that same snapshot.
// Never enumerate or copy the profile, SDK options, headers or service registry.
function forCall(snapshot, call) {
  const models = snapshot?.models
  requireMatch(typeof models?.getModel === 'function' && typeof models.streamSimple === 'function', UNSUPPORTED)
  const facade = {
    getModel: models.getModel.bind(models),
    streamSimple(model, context, options) {
      const api = model?.api
      requireMatch(api === 'openai-completions' || api === 'google-generative-ai', UNSUPPORTED)
      const validModel = target => target?.provider === call.request.provider && target.id === call.request.model && target.api === api
      requireMatch(validModel(model) && call.enabled() && !call.started)
      requireMatch(options && Object.isExtensible(options) && options.onPayload === undefined, UNSUPPORTED)
      call.started = true
      const signal = AbortSignal.any([options.signal, call.signal])
      // This literal belongs only to the current PiAiAdapter invocation.
      options.signal = signal
      options.onPayload = (payload, target) => {
        requireMatch(validModel(target) && !call.converted && call.enabled())
        return withMedia(payload, api, call, signal)
      }
      return models.streamSimple(model, context, options)
    },
  }
  return Object.create(snapshot, { models: { value: facade } })
}

// Only shadow the one official instance while a matching stream is iterated.
// Interleaved sessions are separated by async context. Other adapters, the
// prototype, fetch, model tables and the prepared route are never changed.
function createBridge(runtime) {
  const local = new AsyncLocalStorage()
  const hooked = new Map()
  function acquire(adapter) {
    requireMatch(adapter && Object.getPrototypeOf(adapter) === runtime?.PiAiAdapter?.prototype, UNSUPPORTED)
    let handle = hooked.get(adapter)
    if (!handle) {
      requireMatch(!Object.hasOwn(adapter, 'streamWithSnapshot') && Object.isExtensible(adapter), UNSUPPORTED)
      const original = adapter.streamWithSnapshot
      function streamWithSnapshot(options, snapshot) {
        const call = local.getStore()
        if (!call || call.adapter !== this || !sameRoute(options, call.request)) return original.call(this, options, snapshot)
        requireMatch(!call.bound && call.enabled())
        call.bound = true
        const marked = markProjected(options, call.files, call.scope.llm)
        return original.call(this, { ...marked, signal: call.signal }, forCall(snapshot, call))
      }
      handle = { count: 0, streamWithSnapshot }
      Object.defineProperty(adapter, 'streamWithSnapshot', { configurable: true, writable: true, value: streamWithSnapshot })
      hooked.set(adapter, handle)
    }
    requireMatch(adapter.streamWithSnapshot === handle.streamWithSnapshot, UNSUPPORTED)
    handle.count++
    return () => { if (--handle.count === 0) release(adapter, handle) }
  }
  function release(adapter, handle) {
    if (hooked.get(adapter) !== handle) return
    if (adapter.streamWithSnapshot === handle.streamWithSnapshot) delete adapter.streamWithSnapshot
    hooked.delete(adapter)
  }
  return {
    async * run(call, next) {
      let close, iterator, done = false
      try {
        close = acquire(call.adapter)
        iterator = local.run(call, () => next()[Symbol.asyncIterator]())
        while (true) {
          const item = await local.run(call, () => iterator.next())
          if (item.done) { done = true; break }
          const chunk = item.value
          if (!call.converted && chunk.type === 'finish' && !['error', 'aborted'].includes(chunk.reason?.kind)) {
            yield failure(UNSUPPORTED)
            return
          }
          yield chunk
        }
      } catch (error) {
        if (!close) yield failure(UNSUPPORTED)
        else throw error
      } finally {
        close?.()
        if (!done) await iterator?.return?.()
      }
    },
    clear() { for (const [adapter, handle] of hooked) release(adapter, handle) },
  }
}

const failure = message => ({ type: 'finish', reason: { kind: 'error', failure: { code: 'UNSUPPORTED_CONTENT', message } } })
async function* failed(message) { yield failure(message) }

export function registerMediaBridge({ scope, isEnabled, onDisable }, runtime) {
  const bridge = createBridge(runtime)
  let claims = new WeakMap(), controller = new AbortController(), disposed = false
  const enabled = () => !disposed && isEnabled()
  function reset() {
    claims = new WeakMap()
    controller.abort()
    bridge.clear()
    controller = new AbortController()
  }
  scope.effect(() => {
    const off = onDisable?.(reset)
    return () => { disposed = true; reset(); off?.() }
  }, 'the-model-list: native media cleanup')
  scope.on('agent/pre-step', async ({ agent, messages, modelSelection, signal }, next) => {
    claims.delete(signal)
    const generation = controller
    const files = enabled() && isMainAgent(agent) && agent.session.id && signal && modelSelection ? claimedFiles(messages) : []
    const decision = await next()
    if (files.length && !generation.signal.aborted && !signal.aborted && enabled() && decision.kind === 'enter') {
      // Never promote a rejected/rewritten inbox item just because an older
      // message with the same reference survives in the request history.
      const admitted = files.filter(file => {
        const batch = decision.messages?.filter(msg => msg.id === file.id)
        if (batch?.length !== 1 || !direct(batch[0])) return false
        const block = batch[0].content[file.index]
        return block?.type === 'file' && matches(block.attachment, file.ref)
      })
      const { provider, model } = modelSelection
      if (admitted.length) claims.set(signal, { provider, model, sessionId: agent.session.id, signal, files: admitted })
    }
    return decision
  })
  scope.on('llm/stream', (request, next) => {
    const claim = claims.get(request.signal)
    if (!claim || !enabled() || !sameRoute(request, claim) || request.signal.aborted) return next()
    if (!runtime) return failed(UNSUPPORTED)
    if (!runtime.isAgentLoopRequest(request)) return next()
    // At most one dispatch for this newly claimed batch; a later replay or a
    // background call using the same session must not silently resend it.
    claims.delete(request.signal)
    try { verifyFiles(request.messages, claim.files) }
    catch (error) { return failed(error.message === LIMIT ? LIMIT : INVALID) }
    const adapter = scope.llm.adapters?.get?.(request.provider)?.adapter
    const files = claim.files.map(file => ({ ...file, marker: `[[native-media:${randomUUID()}]]` }))
    const signal = AbortSignal.any([request.signal, controller.signal])
    return bridge.run({ request, scope, adapter, files, signal, enabled: () => !signal.aborted && enabled() }, next)
  })
}
