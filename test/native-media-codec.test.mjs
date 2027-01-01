import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import test from 'node:test'
import { classifyMedia, encodeMedia, MAX_MEDIA_BYTES, MAX_TOTAL_BYTES } from '../lib/native-media/codec.js'

// Minimal synthetic containers only. No file, decoder, network or provider is used.
function wave(size = 46) {
  const b = Buffer.alloc(size)
  b.write('RIFF')
  b.writeUInt32LE(size - 8, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(8000, 24)
  b.writeUInt32LE(16000, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(size - 44, 40)
  return b
}

function mp3() {
  const frame = Buffer.alloc(417)
  frame.set([0xff, 0xfb, 0x90, 0x00]) // MPEG-1 Layer III, 128 kbps, 44100 Hz
  return Buffer.concat([Buffer.from('49443304000000000000', 'hex'), frame, frame])
}

function box(type, body) {
  const header = Buffer.alloc(8)
  header.writeUInt32BE(8 + body.length)
  header.write(type, 4)
  return Buffer.concat([header, body])
}

function mp4(handler = 'vide') {
  const hdlr = Buffer.alloc(24)
  hdlr.write(handler, 8)
  return Buffer.concat([
    box('ftyp', Buffer.from('isom0000mp42')),
    box('mdat', Buffer.of(1)),
    box('moov', box('trak', box('mdia', box('hdlr', hdlr)))),
  ])
}

function webm() {
  // EBML header with DocType; unknown-sized Segment; video TrackEntry; Cluster with SimpleBlock.
  return Buffer.from('1a45dfa3874282847765626d18538067ff1654ae6b85ae838381011f43b67587a3858100008000', 'hex')
}

const samples = [
  ['wav', wave(), 'audio/wav'], ['mp3', mp3(), 'audio/mpeg'],
  ['mp4', mp4(), 'video/mp4'], ['webm', webm(), 'video/webm'],
]

for (const [format, bytes, mimeType] of samples) {
  test(`${format}: preserve exact bytes and native protocol block shape`, () => {
    const data = bytes.toString('base64')
    assert.equal(classifyMedia(`片段.02.${format.toUpperCase()}`), format)
    const openai = mimeType.startsWith('audio/')
      ? { type: 'input_audio', input_audio: { data, format } }
      : { type: 'video_url', video_url: { url: `data:${mimeType};base64,${data}` } }
    assert.deepEqual(encodeMedia(format, bytes), openai)
    assert.deepEqual(encodeMedia(format, bytes, 'google-generative-ai'), { inlineData: { mimeType, data } })
    assert.equal(bytes.toString('base64'), data)
  })

  test(`${format}: reject cross-format renames, empty and truncated input`, () => {
    for (const [other] of samples) {
      if (other !== format) assert.throws(() => encodeMedia(other, bytes), TypeError)
    }
    for (let len = 0; len < bytes.length; len++) {
      if (format === 'mp3' && len === 427) continue // one complete frame after ID3
      assert.throws(() => encodeMedia(format, bytes.subarray(0, len)), TypeError)
    }
  })
}

test('filename classification does not resolve paths, streams, URIs or hidden suffixes', () => {
  for (const name of [null, 123, '', '.wav', '...mp3', 'f.webm.txt', 'f.mkv', 'f.mp4 ', 'f.wav\n',
    'f\0.wav', 'a/b.wav', 'a\\b.wav', 'f:stream.wav', 'file:///clip.wav', 'f?fmt=.mp4', 'f\u202egnp.mp4']) {
    assert.equal(classifyMedia(name), null)
  }
})

test('reject signature-only or malformed audio and non-Layer-III MP3', () => {
  const noData = wave(44)
  assert.throws(() => encodeMedia('wav', noData), TypeError)
  const wrongSize = wave()
  wrongSize.writeUInt32LE(0xffffffff, 40)
  assert.throws(() => encodeMedia('wav', wrongSize), TypeError)
  for (const [index, value] of [[6, 128], [11, 0xfd], [12, 0xfc], [12, 0x9c]]) {
    const bad = mp3()
    bad[index] = value
    assert.throws(() => encodeMedia('mp3', bad), TypeError)
  }
})

test('reject audio-only ISO BMFF, wrong brands and box length overflows', () => {
  assert.throws(() => encodeMedia('mp4', mp4('soun')), TypeError)
  const image = mp4()
  image.write('avif0000mif1', 8)
  assert.throws(() => encodeMedia('mp4', image), TypeError)
  const malformed = mp4()
  malformed.writeUInt32BE(1, 20)
  assert.throws(() => encodeMedia('mp4', malformed), TypeError)
})

test('reject other EBML types, non-video tracks and invalid element sizes', () => {
  for (const [index, value] of [[8, 0x78], [26, 2], [4, 0], [4, 0xff], [16, 0xfe]]) {
    const bad = webm()
    bad[index] = value
    assert.throws(() => encodeMedia('webm', bad), TypeError)
  }
})

test('bound empty-chunk walks and reject inconsistent PCM metadata', () => {
  const padded = Buffer.concat([wave(), Buffer.alloc(100_000 * 8)])
  padded.writeUInt32LE(padded.length - 8, 4)
  assert.throws(() => encodeMedia('wav', padded), TypeError)
  const inconsistent = wave()
  inconsistent.writeUInt32LE(1, 28)
  assert.throws(() => encodeMedia('wav', inconsistent), TypeError)
})

test('accept raw MPEG frames and extended-size ISO boxes', () => {
  assert.equal(encodeMedia('mp3', mp3().subarray(10)).type, 'input_audio')
  const movie = mp4()
  const extended = Buffer.concat([movie.subarray(0, 28), Buffer.alloc(8), movie.subarray(28)])
  extended.writeUInt32BE(1, 20)
  extended.writeUInt32BE(17, 32)
  assert.equal(encodeMedia('mp4', extended).type, 'video_url')
})

test('limits apply to raw bytes and allow the exact per-file boundary', () => {
  assert.equal(MAX_MEDIA_BYTES, 10 * 1024 * 1024)
  assert.equal(MAX_TOTAL_BYTES, 15 * 1024 * 1024)
  assert.equal(encodeMedia('wav', wave(MAX_MEDIA_BYTES)).input_audio.data.length, 4 * Math.ceil(MAX_MEDIA_BYTES / 3))
  assert.throws(() => encodeMedia('wav', wave(MAX_MEDIA_BYTES + 1)), RangeError)
})

test('do not silently switch protocol or stringify non-byte input; honor cancellation', () => {
  assert.throws(() => encodeMedia('wav', wave(), 'openai-responses'), TypeError)
  assert.throws(() => encodeMedia('wav', 'not raw bytes'), TypeError)
  assert.throws(() => encodeMedia('toString', wave()), TypeError)
  assert.throws(() => encodeMedia('wav', wave(), undefined, AbortSignal.abort()), { name: 'AbortError' })
})
