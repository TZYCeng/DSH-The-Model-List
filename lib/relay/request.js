import { LlmError } from '@deepseek-ai/dsh-llm'

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const mediaTypes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
const toolName = /^[a-zA-Z0-9_-]{1,64}$/
const toolId = /^[a-zA-Z0-9_-]+$/

function unsupported(detail) {
  throw new LlmError(`Messages relay does not support ${detail}`, 'INVALID_REQUEST')
}

function textBlock(block) {
  if (typeof block.text !== 'string') unsupported('non-string text')
  return { type: 'text', text: block.text }
}

function toolInput(value) {
  let parsed
  try { parsed = JSON.parse(value) } catch { unsupported('tool history with invalid input JSON') }
  if (!object(parsed)) unsupported('tool history with non-object input')
  return parsed
}

function nativeReasoning(message, position, options) {
  const { source } = message
  // Signatures belong to the exact model route. Reasoning from a different
  // route is not part of its portable conversation text.
  if (source?.provider !== options.provider || source?.model !== options.model) return undefined
  const replay = source.replayState
  if (replay?.response?.format !== 'tml-messages-v1') return undefined
  const item = replay.blocks?.[position]
  if (item?.type === 'redacted_thinking' && typeof item.data === 'string' && item.data) {
    return { type: 'redacted_thinking', data: item.data }
  }
  if (item?.type === 'thinking' && typeof item.signature === 'string' && item.signature) {
    return { type: 'thinking', thinking: message.content[position].text, signature: item.signature }
  }
  // Partial/interrupted reasoning has no complete native block to replay.
  return undefined
}

export async function buildRequest(options, model, promptCaching, readImage) {
  const { maxTokens = model.maxTokens ?? 4096, temperature, stop } = options
  if (options.reasoningEffort !== undefined) unsupported('explicit reasoning effort')
  if (!Number.isSafeInteger(maxTokens) || maxTokens <= 0) unsupported('invalid maxTokens')
  if (temperature !== undefined && (!Number.isFinite(temperature) || temperature < 0 || temperature > 1)) unsupported('temperature outside 0–1')
  if (stop !== undefined && (!Array.isArray(stop) || stop.some(s => typeof s !== 'string' || s.length === 0))) unsupported('invalid stop sequences')
  if (options.system !== undefined && typeof options.system !== 'string') unsupported('non-string system prompt')
  if (options.tools !== undefined && !Array.isArray(options.tools)) unsupported('invalid tool declarations')
  if (options.tools === undefined && options.toolHistory?.updates?.length) unsupported('tool history without current declarations')
  if (!Array.isArray(options.messages)) unsupported('invalid message list')

  const seenTools = new Set()
  const tools = (options.tools ?? options.toolHistory?.tools ?? []).map(tool => {
    if (!object(tool) || tool.deferLoading !== undefined || typeof tool.name !== 'string' || !toolName.test(tool.name)
      || seenTools.has(tool.name) || typeof tool.description !== 'string' || !object(tool.parameters)
      || tool.parameters.type !== 'object') unsupported('invalid or deferred tool declaration')
    seenTools.add(tool.name)
    return { name: tool.name, description: tool.description, input_schema: tool.parameters }
  })
  const system = options.system ? [{ type: 'text', text: options.system }] : []
  const messages = []
  const calls = new Set()
  const awaiting = new Set()
  let beganConversation = false
  let priorRole
  for (const message of options.messages) {
    const { role, content } = message
    options.signal?.throwIfAborted()
    if (!Array.isArray(content)) unsupported('invalid message content')
    if (role === 'system' || role === 'developer') {
      if (beganConversation || content.some(block => block.type !== 'text')) unsupported('non-leading or non-text system/developer message')
      system.push(...content.map(textBlock).filter(block => block.text !== ''))
      continue
    }
    beganConversation = true
    if (role === 'tool') {
      if (!awaiting.delete(message.toolCallId)) unsupported('unmatched or duplicate tool result')
      const parts = []
      for (const block of content) {
        const part = await userBlock(block, model, readImage)
        if (part.type !== 'text' || part.text !== '') parts.push(part)
      }
      append(messages, 'user', [{ type: 'tool_result', tool_use_id: message.toolCallId, content: parts,
        ...(message.isError === true ? { is_error: true } : {}) }])
      priorRole = role
      continue
    }
    if (role !== 'user' && role !== 'assistant') unsupported('unknown message role')
    if (awaiting.size && !(role === 'assistant' && priorRole === 'assistant')) unsupported('missing immediate tool results')
    const parts = []
    for (const [index, block] of content.entries()) {
      if (role === 'user') {
        parts.push(await userBlock(block, model, readImage))
      } else if (block.type === 'text') {
        if (block.text !== '') parts.push(textBlock(block))
      } else if (block.type === 'tool-call') {
        if (typeof block.id !== 'string' || !toolId.test(block.id) || calls.has(block.id)
          || typeof block.name !== 'string' || !toolName.test(block.name)) unsupported('invalid or repeated historical tool call')
        calls.add(block.id)
        awaiting.add(block.id)
        parts.push({ type: 'tool_use', id: block.id, name: block.name, input: toolInput(block.arguments) })
      } else if (block.type === 'reasoning') {
        if (typeof block.text !== 'string') unsupported('non-string reasoning')
        const native = nativeReasoning(message, index, options)
        if (native) parts.push(native)
      } else unsupported('assistant block type')
    }
    append(messages, role, parts)
    priorRole = role
  }
  if (awaiting.size) unsupported('tool calls without results')
  if (messages[0]?.role !== 'user' || messages.at(-1)?.role !== 'user') unsupported('a request without an initial and final user turn (assistant prefill)')

  if (promptCaching) {
    // Only stable prefixes. The Messages API supports at most four explicit
    // breakpoints; this adapter uses at most two independent of history length.
    for (const prefix of [tools, system]) {
      if (prefix.length) prefix.at(-1).cache_control = { type: 'ephemeral' }
    }
  }
  return {
    model: options.model,
    max_tokens: maxTokens,
    stream: true,
    ...(tools.length ? { tools } : {}),
    ...(system.length ? { system } : {}),
    messages,
    ...(temperature === undefined ? {} : { temperature }),
    ...(stop?.length ? { stop_sequences: [...stop] } : {}),
  }
}

function append(messages, role, content) {
  if (!content.length) return
  const previous = messages.at(-1)
  if (previous?.role === role) previous.content.push(...content)
  else messages.push({ role, content })
}

async function userBlock(block, model, readImage) {
  if (block.type === 'text') return textBlock(block)
  if (block.type !== 'image' || block.offloaded || !model.image || !object(block.attachment)) unsupported('user or tool-result block type / image modality')
  const image = await readImage(block.attachment)
  if (!mediaTypes.has(image?.mediaType) || !(image.data instanceof Uint8Array) || !image.data.length) unsupported('invalid projected image')
  return { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: Buffer.from(image.data).toString('base64') } }
}
