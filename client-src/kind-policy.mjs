import { normalizeModelId } from '../lib/model-id.js'
/** Browser and Host share the same fallback classification. */
const IMAGE_WORDS = /(^|[-_./\s])(image|imagen|images|dall-?e|flux|sdxl|stable-?diffusion|midjourney|mj|seedream|ideogram|recraft|nano-?banana|photon|drawing|text2image|txt2img)([-_./\s]|$)/
const VIDEO_WORDS = /(^|[-_./\s])(video|sora|veo|kling|hailuo|seedance|pika|runway|vidu|jimeng|wan2|wanx|ltx|mochi|movie|text2video|txt2video)([-_./\s]|$)/
const EMBED_WORDS = /(^|[-_./\s])(embed|embedding|embeddings|bge|gte|e5|voyage|jina|nv-embed|text-embedding)([-_./\s]|$)/
const RERANK_WORDS = /(^|[-_./\s])(rerank|reranker|reranking)([-_./\s]|$)/
const AUDIO_WORDS = /(^|[-_./\s])(tts|speech|asr|whisper|transcribe|transcription|audio|voice|speech-to-text|text-to-speech)([-_./\s]|$)/
const LYRIA_WORD = /(^|[-_./\s])lyria([-_./\s]|$)/
const CLASSIFIER_WORDS = /(^|[-_./\s])(guard|safety|moderation|classifier|censor|content-safety|prompt-guard)([-_./\s]|$)/
const TRANSLATION_WORDS = /(^|[-_./\s])(translate|translation|translator)([-_./\s]|$)/


function nonChatKindOfName(text) {
  // The task matters more than the media it processes (e.g. bge-reranker,
  // image-embedding, or video-classification).
  if (RERANK_WORDS.test(text)) return 'rerank'
  if (EMBED_WORDS.test(text)) return 'embedding'
  if (CLASSIFIER_WORDS.test(text)) return 'classifier'
  if (TRANSLATION_WORDS.test(text)) return 'translation'
  // TypeSafe Jev (System One) is a typed decision model, not a chat model.
  if (/^jev(?:[-_\s]+\d+(?:[.\s]\d+)*)(?:[-_\s]+free)?$/.test(text) || /^(?:jev|decision|decision[-_\s]+(?:making|model))$/.test(text)) return 'decision'
  if (VIDEO_WORDS.test(text)) return 'video'
  if (IMAGE_WORDS.test(text)) return 'image'
  if (AUDIO_WORDS.test(text)) return 'audio'
  return undefined
}

/** Coarse non-chat kind from the model ID, excluding the provider namespace. */
export function inferIdentifierKind(id, { protectedDisplay = false } = {}) {
  const name = normalizeModelId(id).split(':', 1)[0]
  return nonChatKindOfName(name) ?? (protectedDisplay && LYRIA_WORD.test(name) ? 'audio' : undefined)
}

/** Coarse kind from the ID first and the display name as a fallback. */
export function inferModelKind(id, name = '') {
  return inferIdentifierKind(id) ?? nonChatKindOfName(String(name ?? '').toLowerCase()) ??
    (String(id ?? '').trim() || String(name ?? '').trim() ? 'chat' : undefined)
}


const autoHidden = new Set(['image','video','embedding','audio'])
export function hiddenByDefault(id, kind, name) {
  return autoHidden.has(kind ?? inferModelKind(id, name))
}
