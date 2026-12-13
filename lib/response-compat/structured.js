// Adapted from dsh-cc-relay v0.4.0. See ../../README.md and LICENSE.

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value, type = 'text') => typeof value === 'string' && value ? [{ type, text: value }] : []
const log = value => [{ type: 'text', text: value }]
const valid = value => typeof value === 'string' && value.length > 0
// Keep tool names as a display label. No executable blocks or tool arguments leave this parser.
const toolObservation = name => log(`工具记录（外部响应，仅供查看）：${JSON.stringify(name)}\n`)
const failed = (message, details, blocks = [], kind = 'error') => ({
  blocks,
  finish: {
    kind,
    failure: {
      code: valid(details?.code) ? details.code : kind === 'aborted' ? 'ABORTED' : 'EXTERNAL_AGENT_ERROR',
      message: valid(details?.message) ? details.message : message,
    },
  },
})

function parseRecords(source) {
  try { return [JSON.parse(source)] } catch {}
  const lines = source.split(/\r?\n/).filter(line => line.trim())
  if (!lines.length) return undefined
  try {
    if (lines.some(line => line.startsWith('data:') || line.startsWith('event:'))) {
      const records = []
      for (const frame of source.split(/\r?\n\r?\n/)) {
        const data = []
        for (const line of frame.split(/\r?\n/)) {
          if (!line.trim() || line.startsWith(':') || line.startsWith('event:') || line.startsWith('id:') || line.startsWith('retry:')) continue
          if (!line.startsWith('data:')) return undefined
          data.push(line.slice(5).trimStart())
        }
        if (!data.length) continue
        const value = data.join('\n')
        if (value !== '[DONE]') records.push(JSON.parse(value))
      }
      return records.length ? records : undefined
    }
    return lines.map(line => JSON.parse(line))
  } catch { return undefined }
}

function anthropicContent(content) {
  if (!Array.isArray(content)) return undefined
  const blocks = []
  for (const block of content) {
    if (!object(block)) return undefined
    if (block.type === 'text' && typeof block.text === 'string') blocks.push(...text(block.text))
    else if (block.type === 'thinking' && typeof block.thinking === 'string') blocks.push(...text(block.thinking, 'reasoning'))
    else if (block.type === 'redacted_thinking') continue
    else if (block.type === 'tool_use' && valid(block.name)) blocks.push(...toolObservation(block.name))
    else return undefined
  }
  return blocks
}

function responseContent(items, { truncated = false } = {}) {
  if (!Array.isArray(items)) return undefined
  const blocks = []
  for (const item of items) {
    if (!object(item)) return undefined
    if (item.type === 'message' && item.role === 'assistant' && Array.isArray(item.content)) {
      for (const part of item.content) {
        if (part.type === 'output_text' && typeof part.text === 'string') blocks.push(...text(part.text))
        else if (part.type === 'refusal' && typeof part.refusal === 'string') blocks.push(...text(part.refusal))
        else return undefined
      }
    } else if (item.type === 'reasoning' && Array.isArray(item.summary)) {
      if (item.summary.some(part => part.type !== 'summary_text' || typeof part.text !== 'string')) return undefined
      blocks.push(...text(item.summary.map(part => part.text).join('\n'), 'reasoning'))
    } else if (item.type === 'function_call') {
      // A token limit can interrupt a call after earlier items have completed.
      if (item.status !== 'completed') {
        if (truncated) continue
        return undefined
      }
      if (!valid(item.id) || !valid(item.name)) return undefined
      blocks.push(...toolObservation(item.name))
    } else return undefined
  }
  return blocks
}

function completedResponse(response) {
  if (!object(response) || !valid(response.id) || !['response', undefined].includes(response.object)) return undefined
  if (response.status === 'cancelled') return failed('外部模型响应已取消。', response.error, [], 'aborted')
  if (response.status === 'incomplete' && response.incomplete_details?.reason === 'max_output_tokens') {
    const blocks = responseContent(response.output, { truncated: true })
    return { blocks: blocks ?? [], finish: { kind: 'max-tokens' } }
  }
  if (['failed', 'incomplete'].includes(response.status)) return failed('外部模型响应未完整结束。', response.error)
  if (response.status !== 'completed') return undefined
  const blocks = responseContent(response.output)
  return blocks && { blocks }
}

function claudeRecords(records) {
  const blocks = [], seen = new Set(), stream = new Map()
  const streamedMessages = new Set(records.filter(record => record.type === 'stream_event' && record.event?.type === 'message_start').map(record => record.event.message?.id).filter(Boolean))
  let streaming = false, messageOpen = false, complete = false
  const append = (key, value) => { if (!seen.has(key)) { blocks.push(...value); seen.add(key) } }
  for (const [index, record] of records.entries()) {
    if (!object(record)) return undefined
    if (record.type === 'system' && valid(record.subtype)) continue
    if (record.type === 'stream_event' && object(record.event)) {
      const event = record.event
      if (event.type === 'ping') continue
      if (event.type === 'message_start') {
        if (messageOpen) return undefined
        messageOpen = true
        streaming = true
        continue
      }
      if (!messageOpen) return undefined
      if (event.type === 'content_block_start') {
        const b = event.content_block
        if (!object(b) || !Number.isSafeInteger(event.index) || stream.has(event.index)) return undefined
        stream.set(event.index, { ...b, text: b.text ?? '', thinking: b.thinking ?? '' })
      } else if (event.type === 'content_block_delta') {
        const b = stream.get(event.index), d = event.delta
        if (!b || !object(d)) return undefined
        if (d.type === 'text_delta' && typeof d.text === 'string') b.text += d.text
        else if (d.type === 'thinking_delta' && typeof d.thinking === 'string') b.thinking += d.thinking
        else if (!['signature_delta', 'input_json_delta'].includes(d.type)) return undefined
      } else if (event.type === 'content_block_stop') {
        const b = stream.get(event.index)
        if (!b) return undefined
        const result = anthropicContent([b])
        if (!result) return undefined
        blocks.push(...result); stream.delete(event.index)
      } else if (event.type === 'message_stop') {
        if (stream.size) return undefined
        messageOpen = false
        complete = true
      } else if (event.type !== 'message_delta') return undefined
    } else if (record.type === 'assistant' && record.message?.role === 'assistant') {
      // SDK partial streams and assistant envelopes describe the same output.
      if (streamedMessages.has(record.message.id) || streaming && !streamedMessages.size) continue
      const result = anthropicContent(record.message.content)
      if (!result) return undefined
      append(record.uuid ?? JSON.stringify(record.message), result)
      complete = true
    } else if (record.type === 'user' && Array.isArray(record.message?.content)) {
      if (record.message.content.some(item => item.type !== 'tool_result')) return undefined
      for (const item of record.message.content) {
        const body = typeof item.content === 'string' ? item.content : Array.isArray(item.content) && item.content.every(part => part.type === 'text') ? item.content.map(part => part.text).join('\n') : ''
        blocks.push(...log(`工具结果（外部客户端）${item.is_error ? '：失败' : ''}\n${body}\n`))
      }
    } else if (record.type === 'result' && valid(record.subtype)) {
      if (index !== records.length - 1) return undefined
      if (record.is_error || record.subtype !== 'success') return failed('外部 Claude Code 运行失败。', record.error, blocks)
      complete = true
      if (typeof record.result === 'string' && !blocks.some(block => block.type === 'text' && block.text === record.result)) blocks.push(...text(record.result))
      if (record.structured_output !== undefined) blocks.push(...text(JSON.stringify(record.structured_output, null, 2)))
    } else return undefined
  }
  return complete && !messageOpen ? { blocks } : undefined
}

function responsesRecords(records) {
  const terminalTypes = ['response.completed', 'response.done', 'response.failed', 'response.incomplete', 'response.cancelled']
  const terminal = records.at(-1)
  if (!terminalTypes.includes(terminal.type)) return undefined
  if (records.slice(0, -1).some(record => typeof record.type !== 'string' || !record.type.startsWith('response.') || terminalTypes.includes(record.type))) return undefined
  const ids = new Set(records.map(record => record.response?.id).filter(Boolean))
  if (ids.size > 1) return undefined
  if (['response.completed', 'response.done'].includes(terminal.type)) return completedResponse(terminal.response)
  if (terminal.type === 'response.cancelled') return failed('外部模型响应已取消。', terminal.response?.error, [], 'aborted')
  if (terminal.type === 'response.incomplete' && terminal.response?.status === 'incomplete') return completedResponse(terminal.response)
  return failed('外部模型响应未完整结束。', terminal.response?.error)
}

function anthropicStream(records) {
  const states = new Map(), content = []
  let started = false, ended = false, stop
  for (const event of records) {
    if (!object(event)) return undefined
    if (event.type === 'ping') continue
    if (event.type === 'error') return failed('外部 Anthropic 响应失败。', event.error)
    if (event.type === 'message_start') { if (started) return undefined; started = true }
    else if (event.type === 'content_block_start') {
      if (!started || !Number.isSafeInteger(event.index) || states.has(event.index) || !object(event.content_block)) return undefined
      states.set(event.index, { ...event.content_block, text: event.content_block.text ?? '', thinking: event.content_block.thinking ?? '' })
    } else if (event.type === 'content_block_delta') {
      const state = states.get(event.index), delta = event.delta
      if (!state || state.closed || !object(delta)) return undefined
      if (delta.type === 'text_delta' && state.type === 'text' && typeof delta.text === 'string') state.text += delta.text
      else if (delta.type === 'thinking_delta' && state.type === 'thinking' && typeof delta.thinking === 'string') state.thinking += delta.thinking
      else if (delta.type === 'input_json_delta' && state.type === 'tool_use' && typeof delta.partial_json === 'string') continue
      else if (delta.type !== 'signature_delta') return undefined
    } else if (event.type === 'content_block_stop') {
      const state = states.get(event.index)
      if (!state || state.closed) return undefined
      state.closed = true
      content.push(state)
    } else if (event.type === 'message_delta') stop = event.delta?.stop_reason ?? stop
    else if (event.type === 'message_stop') ended = true
    else return undefined
  }
  if (!started || !ended || [...states.values()].some(state => !state.closed)) return undefined
  if (!['end_turn', 'stop_sequence', 'tool_use', 'max_tokens'].includes(stop)) return undefined
  const blocks = anthropicContent(content)
  if (!blocks) return undefined
  return { blocks, finish: stop === 'max_tokens' ? { kind: 'max-tokens' } : undefined }
}

function chatRecords(records) {
  const output = [], calls = new Map()
  let full = false, stop
  for (const record of records) {
    if (!object(record) || !['chat.completion', 'chat.completion.chunk'].includes(record.object) || !Array.isArray(record.choices)) return undefined
    if (!record.choices.length) continue
    if (record.choices.length !== 1 || (record.choices[0].index ?? 0) !== 0) return undefined
    const choice = record.choices[0], message = choice.message ?? choice.delta
    if (!object(message) || message.role && message.role !== 'assistant') return undefined
    if (message.content != null && typeof message.content !== 'string') return undefined
    output.push(...text(message.reasoning_content ?? message.reasoning, 'reasoning'), ...text(message.content))
    for (const call of message.tool_calls ?? []) {
      if (call.type && call.type !== 'function') return undefined
      const key = call.index ?? calls.size
      const fragment = call.function?.name
      if (fragment !== undefined && typeof fragment !== 'string') return undefined
      calls.set(key, (calls.get(key) ?? '') + (fragment ?? ''))
    }
    stop = choice.finish_reason ?? stop
    full ||= record.object === 'chat.completion'
  }
  if (!full && !stop) return undefined
  if (calls.size && stop !== 'tool_calls') return undefined
  for (const name of calls.values()) {
    if (!valid(name)) return undefined
    output.push(...toolObservation(name))
  }
  return { blocks: output, finish: stop === 'length' ? { kind: 'max-tokens' } : undefined }
}

// Only complete, unquoted protocol envelopes qualify. Unknown JSON and Markdown
// examples are returned unchanged by the caller. No metadata mutates credentials.
function decode(raw) {
  const records = parseRecords(raw.trim())
  if (!records?.length || !records.every(object)) return undefined
  const first = records[0]
  let result, source
  if (records.length === 1 && first.type === 'message' && first.role === 'assistant' && valid(first.id) && ['end_turn', 'stop_sequence', 'tool_use', 'max_tokens'].includes(first.stop_reason)) {
    source = 'anthropic'
    const blocks = anthropicContent(first.content)
    if (blocks) {
      result = { blocks, finish: first.stop_reason === 'max_tokens' ? { kind: 'max-tokens' } : undefined }
    }
  } else if (records.length === 1 && (first.object === 'response' || first.type === 'response')) {
    source = 'openaiResponses'
    result = completedResponse(first)
  } else if (['system', 'assistant', 'stream_event', 'user', 'result'].includes(first.type)) {
    source = 'claudeCode'
    result = claudeRecords(records)
  } else if (first.type?.startsWith('response.')) {
    source = 'openaiResponses'
    result = responsesRecords(records)
  } else if (['message_start', 'ping'].includes(first.type) || first.type === 'error' && valid(first.error?.type)) {
    source = 'anthropic'
    result = anthropicStream(records)
  } else if (['chat.completion', 'chat.completion.chunk'].includes(first.object)) {
    source = 'openaiChat'
    result = chatRecords(records)
  }
  if (!result || !result.finish && !result.blocks.length) return undefined
  return { ...result, source }
}

export function decodeStructured(source) {
  try { return decode(source) } catch { return undefined }
}
