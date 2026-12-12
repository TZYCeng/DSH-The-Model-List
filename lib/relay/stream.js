import { LlmError } from '@deepseek-ai/dsh-llm'

const MAX_FRAME = 4 * 1024 * 1024
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const invalid = () => new LlmError('Invalid or unsupported Messages event stream', 'MALFORMED_RESPONSE')

// SSE headers and UTF-8 text can split across fetch reads, including CRLF.
async function* events(body) {
  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let buffer = ''
  let name = ''
  let data = []
  let length = 0
  let drained = false
  try {
    for (;;) {
      const item = await reader.read()
      const eof = item.done
      try {
        buffer += eof ? decoder.decode() : decoder.decode(item.value, { stream: true })
      } catch {
        throw invalid()
      }
      let match
      let offset = 0
      const lineBreak = /\r\n|\r|\n/g
      while ((match = lineBreak.exec(buffer)) !== null) {
        if (match[0] === '\r' && lineBreak.lastIndex === buffer.length && !eof) break
        const line = buffer.slice(offset, match.index)
        offset = lineBreak.lastIndex
        length += line.length + 1
        if (length > MAX_FRAME) throw invalid()
        if (line === '') {
          const frame = data.length ? { name, data: data.join('\n') } : undefined
          name = ''
          data = []
          length = 0
          if (frame) yield frame
        } else if (line.startsWith('event:')) name = line.slice(6).replace(/^ /, '')
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
      }
      buffer = buffer.slice(offset)
      if (buffer.length + length > MAX_FRAME) throw invalid()
      if (eof) {
        drained = true
        return
      }
    }
  } finally {
    if (!drained) await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

const counts = {
  input_tokens: 'inputTokens', output_tokens: 'outputTokens',
  cache_read_input_tokens: 'cacheReadTokens', cache_creation_input_tokens: 'cacheWriteTokens',
}

function mergeUsage(usage, wire) {
  if (wire === undefined) return
  if (!object(wire)) throw invalid()
  // Messages usage fields are cumulative snapshots; start normally carries
  // input counters and later deltas update output. Keep absent fields intact.
  for (const [source, target] of Object.entries(counts)) {
    const value = wire[source]
    if (value === undefined || value === null) continue
    if (!Number.isSafeInteger(value) || value < 0) throw invalid()
    usage[target] = value
  }
}

function finalUsage(usage) {
  const { inputTokens = 0, outputTokens = 0, cacheReadTokens, cacheWriteTokens } = usage
  // Messages and DSH both expose disjoint input, cache-read and cache-write
  // counters. Only the total includes each of the three.
  const totalTokens = inputTokens + (cacheReadTokens ?? 0) + (cacheWriteTokens ?? 0) + outputTokens
  return { ...usage, inputTokens, outputTokens,
    ...(usage.inputTokens !== undefined && usage.outputTokens !== undefined && Number.isSafeInteger(totalTokens) ? { totalTokens } : {}),
  }
}

function* usageChunks(usage) {
  if (Object.keys(usage).length) yield { type: 'usage', usage: finalUsage(usage) }
}

function stopKind(reason) {
  switch (reason) {
    case 'end_turn': case 'stop_sequence': return 'stop'
    case 'tool_use': return 'tool-calls'
    case 'max_tokens': case 'model_context_window_exceeded': return 'max-tokens'
    default: throw invalid()
  }
}

const errorCodes = new Map([
  ['authentication_error', 'AUTH'], ['permission_error', 'AUTH'], ['rate_limit_error', 'RATE_LIMIT'],
  ['overloaded_error', 'SERVER'], ['api_error', 'SERVER'],
  ['invalid_request_error', 'INVALID_REQUEST'],
])

export async function* streamMessages(body, allowedTools) {
  const blocks = []
  const toolIds = new Set()
  const usage = {}
  let started = false
  let active
  let reason
  for await (const frame of events(body)) {
    let event
    try { event = JSON.parse(frame.data) } catch { throw invalid() }
    if (!object(event) || typeof event.type !== 'string' || (frame.name && frame.name !== event.type)) throw invalid()
    if (event.type === 'ping') continue
    if (event.type === 'error') {
      throw new LlmError('Messages provider reported a streaming error', errorCodes.get(event.error?.type) ?? 'MALFORMED_RESPONSE')
    }
    if (event.type === 'message_start') {
      if (started || !Array.isArray(event.message?.content) || event.message.content.length) throw invalid()
      started = true
      mergeUsage(usage, event.message.usage)
      continue
    }
    if (!started) throw invalid()
    switch (event.type) {
      case 'content_block_start': {
        const { index, content_block: wire } = event
        if (active || reason || index !== blocks.length || !object(wire)) throw invalid()
        const blockType = { text: 'text', thinking: 'reasoning', redacted_thinking: 'reasoning', tool_use: 'tool-call' }[wire.type]
        if (!['text', 'reasoning', 'tool-call'].includes(blockType)) throw invalid()
        const state = { blockType, text: '', json: '', replay: null }
        if (wire.type === 'tool_use') {
          const { id, name, input } = wire
          if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(id) || toolIds.has(id) || !allowedTools.has(name) || !object(input)
            || (wire.caller !== undefined && wire.caller?.type !== 'direct')) throw invalid()
          toolIds.add(id)
          Object.assign(state, { id, name, initialInput: input })
        } else if (wire.type === 'redacted_thinking') {
          if (typeof wire.data !== 'string' || !wire.data) throw invalid()
          state.replay = { type: 'redacted_thinking', data: wire.data }
        } else {
          state.text = wire.type === 'text' ? wire.text : wire.thinking
          if (typeof state.text !== 'string') throw invalid()
          if (wire.type === 'thinking') {
            if (wire.signature !== undefined && typeof wire.signature !== 'string') throw invalid()
            state.replay = { type: 'thinking', signature: wire.signature ?? '' }
          }
        }
        active = state
        yield { type: 'block-start', index, blockType }
        if (blockType === 'tool-call') yield { type: 'tool-call-delta', index, id: state.id, name: state.name, argumentsDelta: '' }
        else if (state.text) yield { type: blockType === 'text' ? 'text-delta' : 'reasoning-delta', index, text: state.text }
        break
      }
      case 'content_block_delta': {
        const { index, delta } = event
        if (!active || index !== blocks.length || !object(delta)) throw invalid()
        if (active.blockType === 'text' && delta.type === 'text_delta' && typeof delta.text === 'string') {
          active.text += delta.text
          yield { type: 'text-delta', index, text: delta.text }
        } else if (active.replay?.type === 'thinking' && delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
          active.text += delta.thinking
          yield { type: 'reasoning-delta', index, text: delta.thinking }
        } else if (active.replay?.type === 'thinking' && delta.type === 'signature_delta' && typeof delta.signature === 'string') {
          active.replay.signature += delta.signature
        } else if (active.blockType === 'tool-call' && delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
          active.json += delta.partial_json
          yield { type: 'tool-call-delta', index, id: active.id, argumentsDelta: delta.partial_json }
        } else throw invalid()
        break
      }
      case 'content_block_stop': {
        const { index } = event
        if (!active || index !== blocks.length) throw invalid()
        const block = active.blockType === 'tool-call'
          ? { type: 'tool-call', id: active.id, name: active.name, arguments: active.json || JSON.stringify(active.initialInput) }
          : { type: active.blockType, text: active.text }
        blocks.push({ block, replay: active.replay })
        active = undefined
        yield { type: 'block-end', index, block }
        break
      }
      case 'message_delta': {
        if (active || !object(event.delta)) throw invalid()
        mergeUsage(usage, event.usage)
        if (event.delta.stop_reason === 'refusal') {
          yield* usageChunks(usage)
          throw new LlmError('Messages provider refused the request', 'CONTENT_REFUSED')
        }
        if (event.delta.stop_reason != null) {
          const next = stopKind(event.delta.stop_reason)
          if (reason && reason !== next) throw invalid()
          reason = next
        }
        break
      }
      case 'message_stop': {
        if (active || !reason) throw invalid()
        if (reason === 'tool-calls' ? !toolIds.size : reason !== 'max-tokens' && toolIds.size) throw invalid()
        if (reason === 'tool-calls') {
          for (const { block } of blocks) {
            if (block.type !== 'tool-call') continue
            let args
            try { args = JSON.parse(block.arguments) } catch { throw invalid() }
            if (!object(args)) throw invalid()
          }
        }
        yield* usageChunks(usage)
        yield {
          type: 'finish', reason: { kind: reason },
          ...(blocks.some(({ replay }) => replay) ? {
            replayState: { response: { format: 'tml-messages-v1' }, blocks: blocks.map(({ replay }) => replay) },
          } : {}),
        }
        return
      }
      // Future event types are permitted by Messages SSE. Unknown content
      // blocks and deltas still reject so their semantics are never changed.
      default: break
    }
  }
  throw invalid()
}
