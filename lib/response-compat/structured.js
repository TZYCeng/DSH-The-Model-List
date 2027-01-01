import { resolveTool } from './tools.js'

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value, type = 'text') => typeof value === 'string' && value ? [{ type, text: value }] : []
const log = value => [{ type: 'text', text: value }]
const valid = value => typeof value === 'string' && value.length > 0

// null is local observation mode. An empty list authorizes no calls.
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
  const normalized = source.replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n').filter(line => line.trim())
  if (!lines.length) return undefined
  try {
    if (lines.some(line => line.startsWith('data:') || line.startsWith('event:'))) {
      const records = []
      let done = false
      for (const frame of normalized.split('\n\n')) {
        const data = []
        for (const line of frame.split('\n')) {
          if (!line.trim() || line.startsWith(':') || line.startsWith('event:') || line.startsWith('id:') || line.startsWith('retry:')) continue
          if (!line.startsWith('data:')) return undefined
          data.push(line.slice(5).trimStart())
        }
        if (!data.length) continue
        if (done) return undefined
        const value = data.join('\n')
        if (value === '[DONE]') done = true
        else records.push(JSON.parse(value))
      }
      return records.length ? records : undefined
    }
    return lines.map(line => JSON.parse(line))
  } catch { return undefined }
}

function anthropicContent(content, tools, observational = false) {
  if (!Array.isArray(content)) return undefined
  const blocks = []
  for (const block of content) {
    if (!object(block)) return undefined
    if (block.type === 'text' && typeof block.text === 'string') blocks.push(...text(block.text))
    else if (block.type === 'thinking' && typeof block.thinking === 'string') blocks.push(...text(block.thinking, 'reasoning'))
    else if (block.type === 'redacted_thinking') continue
    else if (block.type === 'tool_use') {
      if (observational || tools === null) { if (!valid(block.name)) return undefined; blocks.push(...toolObservation(block.name)) }
      else {
        const tool = resolveTool({ id: block.id, name: block.name, arguments: block.input }, tools)
        if (!tool) return undefined
        blocks.push(tool)
      }
    } else return undefined
  }
  return blocks
}

function responseContent(items, tools) {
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
      if (tools === null && item.status === 'completed' && valid(item.id) && valid(item.name)) {
        blocks.push(...toolObservation(item.name))
        continue
      }
      if (item.status !== 'completed' || !valid(item.id)) return undefined
      const tool = resolveTool({ id: item.call_id, name: item.name, arguments: item.arguments }, tools)
      if (!tool) return undefined
      blocks.push(tool)
    } else return undefined
  }
  return blocks
}

function completedResponse(response, tools) {
  if (!object(response) || !valid(response.id) || !['response', undefined].includes(response.object)) return undefined
  if (response.status === 'cancelled') return failed('外部模型响应已取消。', response.error, [], 'aborted')
  if (response.status === 'incomplete' && response.incomplete_details?.reason === 'max_output_tokens') {
    const blocks = Array.isArray(response.output) ? responseContent(response.output.filter(item => item?.type !== 'function_call'), null) : undefined
    return { blocks: blocks ?? [], finish: { kind: 'max-tokens' } }
  }
  if (['failed', 'incomplete'].includes(response.status)) return failed('外部模型响应未完整结束。', response.error)
  if (response.status !== 'completed') return undefined
  const blocks = responseContent(response.output, tools)
  return blocks && { blocks }
}

function claudeRecords(records) {
  const blocks = [], seen = new Set(), stream = new Map()
  const streamedMessages = new Set(records.filter(record => record.type === 'stream_event' && record.event?.type === 'message_start').map(record => record.event.message?.id).filter(Boolean))
  let observed = false, streaming = false, complete = false, messageOpen = false
  const append = (key, value) => { if (!seen.has(key)) { blocks.push(...value); seen.add(key) } }
  for (const record of records) {
    if (!object(record)) return undefined
    if (record.type === 'system' && valid(record.subtype)) { observed = true; continue }
    if (record.type === 'stream_event' && object(record.event)) {
      observed = true; streaming = true
      const event = record.event
      if (event.type === 'message_start') {
        if (messageOpen || stream.size) return undefined
        messageOpen = true
        continue
      }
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
        const result = anthropicContent([b], [], true)
        if (!result) return undefined
        blocks.push(...result); stream.delete(event.index)
      } else if (event.type === 'message_stop') {
        if (!messageOpen || stream.size) return undefined
        messageOpen = false
        complete = true
      }
      else if (!['message_delta', 'ping'].includes(event.type)) return undefined
    } else if (record.type === 'assistant' && record.message?.role === 'assistant') {
      observed = true
      // SDK partial streams and assistant envelopes describe the same output.
      if (streamedMessages.has(record.message.id) || streaming && !streamedMessages.size) continue
      const result = anthropicContent(record.message.content, [], true)
      if (!result) return undefined
      append(record.uuid ?? JSON.stringify(record.message), result)
      complete = true
    } else if (record.type === 'user' && Array.isArray(record.message?.content)) {
      observed = true
      if (record.message.content.some(item => item.type !== 'tool_result')) return undefined
      for (const item of record.message.content) {
        const body = typeof item.content === 'string' ? item.content : Array.isArray(item.content) && item.content.every(part => part.type === 'text') ? item.content.map(part => part.text).join('\n') : ''
        blocks.push(...log(`工具结果（外部客户端）${item.is_error ? '：失败' : ''}\n${body}\n`))
      }
    } else if (record.type === 'result' && valid(record.subtype)) {
      observed = true; complete = true
      if (record.is_error || record.subtype !== 'success') return { blocks, failure: '外部 Claude Code 运行失败。' }
      if (typeof record.result === 'string' && !blocks.some(block => block.type === 'text' && block.text === record.result)) blocks.push(...text(record.result))
      if (record.structured_output !== undefined) blocks.push(...text(JSON.stringify(record.structured_output, null, 2)))
    } else return undefined
  }
  return observed && complete && !messageOpen && !stream.size ? { blocks } : undefined
}

function codexRecords(records) {
  const blocks = [], seen = new Set(), pending = new Map()
  let turnOpen = false
  for (const record of records) {
    if (!object(record)) return undefined
    if (record.type === 'thread.started') {
      if (record !== records[0]) return undefined
      continue
    }
    if (record.type === 'turn.started') {
      if (turnOpen || pending.size) return undefined
      turnOpen = true
      continue
    }
    if (record.type === 'turn.cancelled') return failed('外部 Codex 回合已取消。', null, blocks, 'aborted')
    if (record.type === 'turn.failed' || record.type === 'error') return { blocks, failure: '外部 Codex 运行失败。' }
    if (record.type === 'turn.completed') {
      if (pending.size) return undefined
      turnOpen = false
      continue
    }
    if (!['item.started', 'item.updated', 'item.completed'].includes(record.type) || !object(record.item)) return undefined
    const item = record.item
    if (!valid(item.id) || !valid(item.type)) return undefined
    if (pending.has(item.id) && pending.get(item.id) !== item.type) return undefined
    if (record.type !== 'item.completed') {
      if (seen.has(item.id)) return undefined
      pending.set(item.id, item.type)
      continue
    }
    if (seen.has(item.id)) continue
    pending.delete(item.id)
    seen.add(item.id)
    if (item.type === 'agent_message' && typeof item.text === 'string') blocks.push(...text(item.text))
    else if (item.type === 'reasoning' && typeof item.text === 'string') blocks.push(...text(item.text, 'reasoning'))
    else if (item.type === 'command_execution' && typeof item.command === 'string') {
      blocks.push(...log(`命令记录（外部客户端，${item.status ?? 'completed'}，退出码 ${item.exit_code ?? '未知'}）\n${item.command}\n${item.aggregated_output ?? ''}\n`))
    } else if (['file_change', 'mcp_tool_call', 'collab_tool_call', 'web_search', 'todo_list', 'error'].includes(item.type)) {
      blocks.push(...log(`外部客户端记录：${item.type}\n${JSON.stringify(item)}\n`))
    } else return undefined
  }
  return !turnOpen && !pending.size && blocks.length ? { blocks } : undefined
}

function responsesRecords(records, tools) {
  // An item-level done event is not a terminal response. Only the final envelope is authoritative.
  const terminals = records.filter(record => ['response.completed', 'response.done', 'response.failed', 'response.cancelled', 'response.incomplete'].includes(record?.type))
  if (terminals.length !== 1 || records.at(-1) !== terminals[0]) return undefined
  const ids = new Set(records.map(record => record.response?.id).filter(Boolean))
  if (ids.size > 1) return undefined
  for (const record of records) {
    if (!object(record) || typeof record.type !== 'string' || !record.type.startsWith('response.')) return undefined
    if (['response.completed', 'response.done'].includes(record.type)) return completedResponse(record.response, tools)
    if (record.type === 'response.cancelled') return failed('Cancelled', record.response?.error, [], 'aborted')
    if (record.type === 'response.incomplete' && record.response?.status === 'incomplete') return completedResponse(record.response, tools)
    if (['response.failed', 'response.incomplete'].includes(record.type)) return { blocks: [], failure: '外部模型响应未完整结束。' }
    if (record.type === 'response.output_item.done') {
      const result = responseContent([record.item], tools)
      if (!result) return undefined
    } else if (record.type === 'response.output_text.delta' || record.type === 'response.reasoning_summary_text.delta' || record.type === 'response.refusal.delta') {
      if (typeof record.delta !== 'string') return undefined
    } else if (record.type === 'response.refusal.done') {
      if (typeof record.refusal !== 'string') return undefined
    } else if (record.type === 'response.output_text.done' || record.type === 'response.reasoning_summary_text.done') {
      if (typeof record.text !== 'string') return undefined
    } else if (!['response.created', 'response.in_progress', 'response.output_item.added', 'response.content_part.added', 'response.content_part.done', 'response.reasoning_summary_part.added', 'response.reasoning_summary_part.done', 'response.function_call_arguments.delta', 'response.function_call_arguments.done'].includes(record.type)) return undefined
  }
}

function anthropicStream(records, tools) {
  const states = new Map(), content = []
  let started = false, ended = false, stop
  for (const event of records) {
    if (!object(event)) return undefined
    if (event.type === 'ping') continue
    if (ended) return undefined
    if (event.type === 'error') return { blocks: [], failure: '外部 Anthropic 响应失败。' }
    if (event.type === 'message_start') { if (started) return undefined; started = true }
    else if (event.type === 'content_block_start') {
      if (!started || !Number.isSafeInteger(event.index) || states.has(event.index) || !object(event.content_block)) return undefined
      states.set(event.index, { ...event.content_block, json: '', text: event.content_block.text ?? '', thinking: event.content_block.thinking ?? '' })
    } else if (event.type === 'content_block_delta') {
      const state = states.get(event.index), delta = event.delta
      if (!state || state.closed || !object(delta)) return undefined
      if (delta.type === 'text_delta' && state.type === 'text' && typeof delta.text === 'string') state.text += delta.text
      else if (delta.type === 'thinking_delta' && state.type === 'thinking' && typeof delta.thinking === 'string') state.thinking += delta.thinking
      else if (delta.type === 'input_json_delta' && state.type === 'tool_use' && typeof delta.partial_json === 'string') state.json += delta.partial_json
      else if (delta.type !== 'signature_delta') return undefined
    } else if (event.type === 'content_block_stop') {
      const state = states.get(event.index)
      if (!state || state.closed) return undefined
      state.closed = true
      if (state.type === 'tool_use' && state.json) { try { state.input = JSON.parse(state.json) } catch { return undefined } }
      content.push(state)
    } else if (event.type === 'message_delta') stop = event.delta?.stop_reason ?? stop
    else if (event.type === 'message_stop') ended = true
    else return undefined
  }
  if (!started || !ended || [...states.values()].some(state => !state.closed)) return undefined
  if (!['end_turn', 'stop_sequence', 'tool_use', 'max_tokens'].includes(stop)) return undefined
  const blocks = anthropicContent(content, tools)
  if (!blocks || blocks.some(block => block.type === 'tool-call') && stop !== 'tool_use') return undefined
  return { blocks: stop === 'max_tokens' ? blocks.filter(block => block.type !== 'tool-call') : blocks, finish: stop === 'max_tokens' ? 'max-tokens' : undefined }
}

function chatRecords(records, tools) {
  const output = [], calls = new Map()
  const full = records[0].object === 'chat.completion'
  if (full && records.length !== 1) return undefined
  let id, stop
  // Deltas are fragments of one block, not independent thoughts or paragraphs.
  const append = (type, value) => {
    if (!valid(value)) return
    const last = output.at(-1)
    if (last?.type === type) last.text += value
    else output.push({ type, text: value })
  }
  for (const record of records) {
    if (record.object !== records[0].object || !Array.isArray(record.choices)) return undefined
    if (record.id !== undefined) {
      if (!valid(record.id) || id !== undefined && id !== record.id) return undefined
      id = record.id
    }
    if (!record.choices.length) continue
    if (stop != null || record.choices.length !== 1 || (record.choices[0].index ?? 0) !== 0) return undefined
    const choice = record.choices[0], message = choice.message ?? choice.delta
    if (!object(message) || message.role && message.role !== 'assistant') return undefined
    if (message.content != null && typeof message.content !== 'string') return undefined
    append('reasoning', message.reasoning_content ?? message.reasoning)
    append('text', message.content)
    if (message.refusal != null && typeof message.refusal !== 'string') return undefined
    append('text', message.refusal)
    if (message.function_call != null || message.tool_calls != null && !Array.isArray(message.tool_calls)) return undefined
    for (const call of message.tool_calls ?? []) {
      if (!object(call) || call.type != null && call.type !== 'function') return undefined
      const key = call.index ?? calls.size
      if (!Number.isSafeInteger(key) || key < 0 || full && calls.has(key)) return undefined
      const state = calls.get(key) ?? { id: '', name: '', arguments: '' }
      if (call.id != null) {
        if (!valid(call.id) || state.id && state.id !== call.id) return undefined
        state.id = call.id
      }
      if (call.function != null && !object(call.function)) return undefined
      if (call.function?.name != null && typeof call.function.name !== 'string') return undefined
      if (call.function?.arguments != null && typeof call.function.arguments !== 'string') return undefined
      if (call.function?.name) state.name += call.function.name
      if (call.function?.arguments) state.arguments += call.function.arguments
      calls.set(key, state)
    }
    stop = choice.finish_reason ?? stop
  }
  // A truncated or rejected completion must never dispatch a partial call.
  if (stop === 'length') return { blocks: output, finish: 'max-tokens' }
  if (stop === 'content_filter' || stop === 'error') return failed('外部聊天响应未正常结束。', null, output)
  if (stop === 'cancelled') return failed('外部聊天响应已取消。', null, output, 'aborted')
  if (stop !== 'stop' && stop !== 'tool_calls') return undefined
  if (Boolean(calls.size) !== (stop === 'tool_calls')) return undefined
  for (const call of calls.values()) {
    if (!valid(call.name)) return undefined
    if (tools === null) output.push(...toolObservation(call.name))
    else {
      const tool = resolveTool(call, tools)
      if (!tool) return undefined
      output.push(tool)
    }
  }
  return { blocks: output }
}

// Only complete, unquoted protocol envelopes qualify. Unknown JSON and Markdown
// examples are returned unchanged by the caller. No metadata mutates credentials.
function decode(raw, tools = []) {
  const records = parseRecords(raw.trim())
  if (!records?.length || !records.every(object)) return undefined
  const first = records[0]
  let result, source
  if (records.length === 1 && first.type === 'message' && first.role === 'assistant' && valid(first.id) && ['end_turn', 'stop_sequence', 'tool_use', 'max_tokens'].includes(first.stop_reason)) {
    source = 'anthropic'
    const blocks = anthropicContent(first.content, tools)
    if (blocks) {
      if (blocks.some(block => block.type === 'tool-call') && first.stop_reason !== 'tool_use') return undefined
      result = { blocks, finish: first.stop_reason === 'max_tokens' ? 'max-tokens' : undefined }
    }
  } else if (records.length === 1 && (first.object === 'response' || first.type === 'response')) {
    source = 'openaiResponses'
    result = completedResponse(first, tools)
  } else if (['system', 'assistant', 'stream_event', 'user', 'result'].includes(first.type)) {
    source = 'claudeCode'
    result = claudeRecords(records)
  } else if (['thread.started', 'turn.started', 'turn.completed', 'item.started', 'item.updated', 'item.completed', 'turn.failed', 'turn.cancelled'].includes(first.type)) {
    source = 'codex'
    result = codexRecords(records)
  } else if (first.type?.startsWith('response.')) {
    source = 'openaiResponses'
    result = responsesRecords(records, tools)
  } else if (['message_start', 'content_block_start', 'ping'].includes(first.type)) {
    source = 'anthropic'
    result = anthropicStream(records, tools)
  } else if (['chat.completion', 'chat.completion.chunk'].includes(first.object)) {
    source = 'openaiChat'
    result = chatRecords(records, tools)
  }
  if (!result || !result.failure && !result.finish && !result.blocks.length) return undefined
  // Duplicate IDs make the complete envelope ambiguous. Never replay either call.
  const ids = new Set()
  for (const block of result.blocks) if (block.type === 'tool-call') {
    if (ids.has(block.id)) return undefined
    ids.add(block.id)
  }
  return { ...result, source }
}

export function decodeStructured(source, tools = []) {
  try { return decode(source, tools) } catch { return undefined }
}
