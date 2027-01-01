import { Buffer } from 'node:buffer'

// Raw bytes, before base64 expansion. The caller budgets the whole batch before reading.
export const MAX_MEDIA_BYTES = 10 * 1024 * 1024
export const MAX_TOTAL_BYTES = 15 * 1024 * 1024

const mimeTypes = new Map([
  ['wav', 'audio/wav'], ['mp3', 'audio/mpeg'],
  ['mp4', 'video/mp4'], ['webm', 'video/webm'],
])

// Only a display name is accepted here, never a path, URI, or Windows alternate stream.
export function classifyMedia(name) {
  if (typeof name !== 'string' || name.trim() !== name || /[\\/:*?"<>|\p{Cc}\p{Cf}]/u.test(name)) return null
  const dot = name.lastIndexOf('.')
  if (dot < 1 || !/[^.\s]/u.test(name.slice(0, dot))) return null
  const format = name.slice(dot + 1).toLowerCase()
  return mimeTypes.has(format) ? format : null
}

// Validate framing and track kind, not compressed samples. Never echo input in errors.
function check(valid) {
  if (!valid) throw new TypeError('Invalid or mismatched native media')
}

// Bound synchronous work even when a small file is filled with empty chunks.
function parserBudget() {
  let remaining = 100_000
  return () => check(--remaining >= 0)
}

function checkWave(b, visit) {
  check(b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.readUInt32LE(4) === b.length - 8 && b.toString('latin1', 8, 12) === 'WAVE')
  let alignment = 0
  let hasData = false
  for (let p = 12; p < b.length;) {
    visit()
    check(p + 8 <= b.length)
    const id = b.toString('latin1', p, p + 4)
    const size = b.readUInt32LE(p + 4)
    p += 8
    check(p + size <= b.length)
    if (id === 'fmt ') {
      check(!alignment && size >= 16 && b.readUInt16LE(p) && b.readUInt16LE(p + 2) && b.readUInt32LE(p + 4))
      alignment = b.readUInt16LE(p + 12)
      check(alignment)
      if (b.readUInt16LE(p) === 1) { // PCM
        const bits = b.readUInt16LE(p + 14)
        check(alignment === b.readUInt16LE(p + 2) * Math.ceil(bits / 8))
        check(b.readUInt32LE(p + 8) === b.readUInt32LE(p + 4) * alignment)
      }
    } else if (id === 'data') {
      check(alignment && size >= alignment)
      hasData = true
    }
    p += size + (size & 1) // RIFF chunks are word-aligned.
  }
  check(hasData)
}

// An ID3 tag by itself does not establish that a file contains Layer III audio.
function checkMp3(b) {
  let p = 0
  if (b.toString('latin1', 0, 3) === 'ID3') {
    check(b.length >= 10 && b[3] >= 2 && b[3] <= 4)
    for (let i = 6; i < 10; i++) {
      check(b[i] < 128)
      p = p * 128 + b[i]
    }
    p += b[3] === 4 && (b[5] & 16) ? 20 : 10
  }
  const end = b.length >= 128 && b.toString('latin1', b.length - 128, b.length - 125) === 'TAG' ? b.length - 128 : b.length
  check(p < end)
  const v1Rates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
  const v2Rates = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
  while (p < end) {
    check(p + 4 <= end && b[p] === 255 && (b[p + 1] & 0xe6) === 0xe2)
    const version = (b[p + 1] >> 3) & 3
    const kbps = (version === 3 ? v1Rates : v2Rates)[b[p + 2] >> 4]
    const hz = [44100, 48000, 32000][(b[p + 2] >> 2) & 3] / [4, 0, 2, 1][version]
    check(version !== 1 && kbps && hz)
    p += Math.floor((version === 3 ? 144000 : 72000) * kbps / hz) + ((b[p + 2] >> 1) & 1)
  }
  check(p === end)
}

// ISO BMFF also wraps audio-only files and still images. Require an actual video handler.
function* boxes(b, start, end, visit) {
  for (let p = start; p < end;) {
    visit()
    check(p + 8 <= end)
    let size = b.readUInt32BE(p) || end - p
    const id = b.toString('latin1', p + 4, p + 8)
    let header = 8
    if (size === 1) {
      header = 16
      check(p + header <= end && b.readUInt32BE(p + 8) === 0)
      size = b.readUInt32BE(p + 12)
    }
    check(size >= header && p + size <= end)
    yield [id, p + header, p + size]
    p += size
  }
}

function checkMp4(b, visit) {
  const scan = (start, end) => boxes(b, start, end, visit)
  let branded = false
  let video = false
  let data = false
  for (const [id, start, end] of scan(0, b.length)) {
    if (id === 'ftyp') {
      check(start <= 16 && end - start >= 8 && (end - start) % 4 === 0)
      for (let p = start; p < end; p += 4) {
        visit()
        if (p !== start + 4 && /^(?:isom|iso\d|mp4[12]|avc1|M4V |dash|MSNV)$/.test(b.toString('latin1', p, p + 4))) {
          branded = true
          break
        }
      }
    } else if (id === 'mdat' && end > start) data = true
    else if (id === 'moov') {
      for (const [track, a, z] of scan(start, end)) {
        if (track !== 'trak') continue
        for (const [media, i, j] of scan(a, z)) {
          if (media !== 'mdia') continue
          for (const [handler, x, y] of scan(i, j)) {
            if (handler === 'hdlr' && y - x >= 12 && b.toString('latin1', x + 8, x + 12) === 'vide') video = true
          }
        }
      }
    }
  }
  check(branded && video && data)
}

// EBML variable-width element IDs retain their marker bit; sizes do not.
function* elements(b, start, end, visit) {
  let p = start
  function vint(isId) {
    check(p < end && b[p])
    const width = Math.clz32(b[p]) - 23
    check(width <= (isId ? 4 : 8) && p + width <= end)
    const mask = 255 >> width
    let value = b[p++] & (isId ? 255 : mask)
    let unknown = !isId && value === mask
    for (let i = 1; i < width; i++) {
      if (b[p] !== 255) unknown = false
      value = value * 256 + b[p++]
    }
    return unknown ? -1 : value
  }
  while (p < end) {
    visit()
    const id = vint(true)
    const size = vint(false)
    if (size === -1) check(id === 0x18538067 || id === 0x1f43b675) // streaming Segment / Cluster
    const next = size === -1 ? end : p + size
    check(next <= end)
    yield [id, p, next]
    p = next
  }
}

function checkWebm(b, visit) {
  const scan = (start, end) => elements(b, start, end, visit)
  check(b.length >= 5 && b.readUInt32BE(0) === 0x1a45dfa3)
  let webm = false
  let video = false
  let data = false
  for (const [id, start, end] of scan(0, b.length)) {
    if (id === 0x1a45dfa3) {
      for (const [field, a, z] of scan(start, end)) {
        if (field === 0x4282) webm = z - a === 4 && b.toString('latin1', a, z) === 'webm'
      }
    } else if (id === 0x18538067) {
      for (const [field, a, z] of scan(start, end)) {
        if (field === 0x1654ae6b) { // Tracks / TrackEntry / TrackType
          for (const [entry, i, j] of scan(a, z)) {
            if (entry !== 0xae) continue
            for (const [type, x, y] of scan(i, j)) {
              if (type === 0x83 && y > x && y - x <= 4 && b.readUIntBE(x, y - x) === 1) video = true
            }
          }
        } else if (field === 0x1f43b675) { // Cluster / SimpleBlock or BlockGroup / Block
          for (const [block, i, j] of scan(a, z)) {
            if (block === 0xa3 && j - i > 4) data = true
            if (block === 0xa0) {
              for (const [child, x, y] of scan(i, j)) if (child === 0xa1 && y - x > 4) data = true
            }
            if (data) break
          }
        }
      }
    }
  }
  check(webm && video && data)
}

const validators = new Map([['wav', checkWave], ['mp3', checkMp3], ['mp4', checkMp4], ['webm', checkWebm]])

export function encodeMedia(format, bytes, api = 'openai-completions', signal) {
  signal?.throwIfAborted()
  check(api === 'openai-completions' || api === 'google-generative-ai')
  check(Buffer.isBuffer(bytes) && bytes.length && validators.has(format))
  if (bytes.length > MAX_MEDIA_BYTES) throw new RangeError('Native media exceeds file size limit')
  validators.get(format)(bytes, parserBudget())
  signal?.throwIfAborted()
  const mimeType = mimeTypes.get(format)
  const data = bytes.toString('base64')
  if (api === 'google-generative-ai') return { inlineData: { mimeType, data } }
  if (format === 'wav' || format === 'mp3') return { type: 'input_audio', input_audio: { data, format } }
  return { type: 'video_url', video_url: { url: `data:${mimeType};base64,${data}` } }
}
