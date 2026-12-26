import { TaggedText } from './tagged-text.js'
import { decodeStructured } from './structured.js'

const DEFAULT_LIMIT = 2 * 1024 * 1024
const MAX_CHUNKS = 16_384
const tags = ['<thinking>', '<thinking)', '<think>', '<analysis>', '<reasoning>']
const protocolPrefixes = ['{', 'data:', 'event:', ':', 'id:', 'retry:']

function classifyPrefix(text, prefixes, foldCase = false) {
  const trimmed = text.trimStart()
  const sample = foldCase ? trimmed.slice(0, 12).toLowerCase() : trimmed
  if (!sample) return 'wait'
  if (prefixes.some(prefix => sample.startsWith(prefix))) return 'candidate'
  if (prefixes.some(prefix => prefix.startsWith(sample))) return 'wait'
  return 'plain'
}

function* blockChunks(blocks, firstIndex, allocate = () => ++firstIndex) {
  let index = firstIndex
  for (const [position, block] of blocks.entries()) {
    if (position) index = allocate()
    yield { type: 'block-start', index, blockType: block.type }
    if (block.type === 'tool-call') yield { type: 'tool-call-delta', index, id: block.id, name: block.name, argumentsDelta: block.arguments }
    else if (block.text) yield { type: block.type === 'reasoning' ? 'reasoning-delta' : 'text-delta', index, text: block.text }
    yield { type: 'block-end', index, block }
  }
}

function splitTags(raw) {
  // Some commentary streams send just a broken control marker before a tool call.
  if (/^<thinking[)>]$/i.test(raw.trim())) return [{ type: 'reasoning', text: '[…]' }]
  const blocks = []
  const lexer = new TaggedText((type, text) => {
    const previous = blocks.at(-1)
    if (previous?.type === type) previous.text += text
    else blocks.push({ type, text })
  })
  lexer.push(raw, true)
  // A truncated leading thinking wrapper must not replay its payload as prose.
  if (lexer.reasoning === 'thinking' && /^<thinking>/i.test(raw.trimStart()) && blocks.every(b => b.type === 'reasoning' || !b.text.trim())) {
    return blocks.filter(b => b.type === 'reasoning')
  }
  if (!lexer.converted || lexer.reasoning !== null || !blocks.some(block => block.type === 'reasoning' && block.text.trim())) return undefined
  return blocks
}

function removeReplay(chunk, reason = chunk.reason) {
  const { replayState, ...rest } = chunk
  return { ...rest, reason }
}

function isTextStart(chunk) {
  return chunk.type === 'block-start' && chunk.blockType === 'text'
}

// Hold a candidate until its authoritative block-end. Keep interleaved native
// events in order and allocate their indexes only after the split is known.
async function* taggedStream(source, options, limit) {
  let pending, changed = false, nextFree = 0
  const indexMap = new Map(), active = new Map()
  const remap = chunk => {
    if (!Number.isSafeInteger(chunk.index)) return chunk
    const original = chunk.index
    if (!indexMap.has(original)) {
      indexMap.set(original, changed ? Math.max(nextFree, original) : original)
      nextFree = Math.max(nextFree, indexMap.get(original) + 1)
    }
    const index = indexMap.get(original)
    return index === original ? chunk : { ...chunk, index }
  }
  const originalChunks = function* () {
    for (const item of pending.chunks) yield remap(item)
    pending = undefined
  }
  try {
    for await (const chunk of source) {
      if (pending && chunk.type === 'finish') yield* originalChunks()
      if (pending && 'index' in chunk && chunk.index !== pending.index) {
        if (chunk.type === 'block-start') active.set(chunk.index, chunk.blockType)
        if (chunk.type === 'block-end') active.delete(chunk.index)
        // Never hold a second text stream or delay tools for an empty candidate.
        if (pending.text.trim() && !isTextStart(chunk)) {
          pending.chunks.push(chunk)
          pending.extra += (chunk.text?.length ?? 0) + (chunk.argumentsDelta?.length ?? 0) + (chunk.block?.text?.length ?? 0) + (chunk.block?.arguments?.length ?? 0)
          if (pending.chunks.length > MAX_CHUNKS || pending.text.length + pending.extra > limit) yield* originalChunks()
          continue
        }
        yield* originalChunks()
      }
      if (pending) {
        pending.chunks.push(chunk)
        if (chunk.type === 'text-delta') {
          pending.text += chunk.text
          if (pending.text.length + pending.extra > limit || classifyPrefix(pending.text, tags, true) === 'plain') yield* originalChunks()
        } else if (chunk.type === 'block-end') {
          const raw = chunk.block?.type === 'text' ? chunk.block.text : undefined
          const blocks = !options.signal?.aborted && typeof raw === 'string' && raw.length <= limit &&
            (raw.startsWith(pending.text) || raw.trim() === pending.text.trim()) && classifyPrefix(raw, tags, true) === 'candidate'
            ? splitTags(raw)
            : undefined
          if (blocks) {
            const { index } = remap(chunk)
            changed = true
            const trailing = pending.chunks.filter(item => item.index !== pending.index)
            pending = undefined
            yield* blockChunks(blocks, index, () => nextFree++)
            for (const item of trailing) yield remap(item)
          } else yield* originalChunks()
          active.delete(chunk.index)
        }
        if (pending?.chunks.length > MAX_CHUNKS) yield* originalChunks()
        continue
      }
      // An already-open reasoning block can surround an entire commentary block.
      if (isTextStart(chunk) && [...active.values()].every(type => type === 'reasoning') && !options.signal?.aborted) {
        pending = { index: chunk.index, chunks: [chunk], text: '', extra: 0 }
        active.set(chunk.index, chunk.blockType)
      } else {
        if (chunk.type === 'block-start') active.set(chunk.index, chunk.blockType)
        if (chunk.type === 'block-end') active.delete(chunk.index)
        const successfulFinish = chunk.type === 'finish' && ['stop', 'tool-calls', 'max-tokens'].includes(chunk.reason.kind)
        yield changed && successfulFinish ? removeReplay(chunk) : remap(chunk)
      }
    }
  } catch (error) {
    if (pending) yield* originalChunks()
    throw error
  }
  if (pending) yield* originalChunks()
}

function externalReason(decoded, original) {
  if (decoded.failure) return { kind: 'error', failure: { code: 'UPSTREAM_ERROR', message: decoded.failure } }
  if (decoded.finish) return typeof decoded.finish === 'string' ? { kind: decoded.finish } : decoded.finish
  return decoded.blocks.some(block => block.type === 'tool-call') ? { kind: 'tool-calls' } : original
}

// Embedded protocols are decoded atomically. Ordinary text, unknown chunks,
// native reasoning and native tools leave the original chunks in place.
async function* structuredStream(source, options, limit, allowCalls) {
  let buffered = [], raw = '', pending, passthrough = false
  const flush = function* () {
    yield* buffered
    buffered = []
    raw = ''
    pending = undefined
    passthrough = true
  }
  try {
    for await (const chunk of source) {
      if (passthrough) { yield chunk; continue }
      buffered.push(chunk)
      if (isTextStart(chunk) && !pending) {
        pending = { index: chunk.index, text: '' }
      } else if (chunk.type === 'text-delta' && pending?.index === chunk.index) {
        pending.text += chunk.text
      } else if (chunk.type === 'block-end' && pending?.index === chunk.index && chunk.block?.type === 'text' && typeof chunk.block.text === 'string' && chunk.block.text.startsWith(pending.text)) {
        raw += chunk.block.text
        pending = undefined
      } else if (chunk.type === 'finish') {
        const decoded = !pending && chunk.reason.kind === 'stop' && !options.signal?.aborted ? decodeStructured(raw, allowCalls ? options.tools ?? [] : null) : undefined
        if (!decoded) { yield* flush(); continue }
        const metadata = buffered.filter(item => item.type === 'usage')
        buffered = []
        passthrough = true
        yield* blockChunks(decoded.blocks, 0)
        yield* metadata
        yield removeReplay(chunk, externalReason(decoded, chunk.reason))
        continue
      } else if (chunk.type !== 'usage') {
        yield* flush()
        continue
      }
      const text = raw + (pending?.text ?? '')
      if (text.length > limit || buffered.length > MAX_CHUNKS || classifyPrefix(text, protocolPrefixes) === 'plain') yield* flush()
    }
  } catch (error) {
    yield* buffered
    throw error
  }
  yield* buffered
}

export function normalizeStream(source, options = {}, config = {}) {
  // The native Messages relay handles its own typed SSE blocks.
  if (config.enabled === false || typeof options.provider === 'string' && options.provider.startsWith('tml-relay-')) return source
  const limit = Number.isSafeInteger(config.maxStructuredChars) && config.maxStructuredChars > 0 ? config.maxStructuredChars : DEFAULT_LIMIT
  const tagged = config.reasoningTags === false ? source : taggedStream(source, options, limit)
  return config.structuredJson === false ? tagged : structuredStream(tagged, options, limit, config.allowJsonToolCalls === true)
}
