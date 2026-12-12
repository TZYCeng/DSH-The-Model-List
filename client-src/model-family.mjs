/** Presentation only. Never use a guessed family or normalized label as a request or storage ID. */
export const OTHER_FAMILY = 'Other'

// Match model tokens, not arbitrary substrings (e.g. "proxygpt" or "llamafile").
// Try the model part of the ID before the display name; never consult the route's provider.
const families = [
  ['Claude', /claude|克劳德/],
  ['GPT', /(?:chat[- ]?)?gpt|codex|o[134](?!\d)/],
  ['Kimi', /kimi|moonshot|月之暗面/],
  ['DeepSeek', /deep[- ]?seek|深度求索/],
  ['Gemini', /gemini|双子座/],
  ['Qwen', /qwen|qwq|qvq|通义千问|千问/],
  ['GLM', /(?:chat[- ]?)?glm|智谱/],
  ['Grok', /grok/],
  ['MiniMax', /mini[- ]?max|海螺/],
  ['Llama', /(?:code[- ]?)?llama/],
  ['Mistral', /mistral|mixtral|codestral|ministral|magistral/],
  ['Gemma', /gemma/],
  ['Doubao', /doubao|豆包/],
  ['ERNIE', /ernie|文心/],
  ['Hunyuan', /hunyuan|混元/],
  ['Yi', /yi/],
  ['Phi', /phi/],
  ['Command', /command[- ](?:r|a)/],
  ['BGE', /bge/],
  ['FLUX', /flux/],
  ['Stable Diffusion', /stable[- ]diffusion|sdxl/],
  ['DALL·E', /dall[- ·]?e/],
  ['Seedream', /seedream/],
  ['Seedance', /seedance/],
  ['Sora', /sora/],
  ['Veo', /veo/],
  ['Imagen', /imagen/],
  ['Whisper', /whisper/],
  // Common short model names; only use these after explicit family identifiers.
  ['Claude', /sonnet|haiku|opus/],
].map(([label, token]) => [label, new RegExp('(?:^|[^a-z0-9])(?:' + token.source + ')(?![a-z])', 'i')])

function modelPart(value) {
  if (typeof value !== 'string') return ''
  const normalized = value.normalize('NFKC').trim()
  return normalized.slice(normalized.lastIndexOf('/') + 1).trim()
}

function recognize(text) {
  if (text) for (const [label, pattern] of families) if (pattern.test(text)) return label
}

/** Stable, locale-independent display label; callers can localize OTHER_FAMILY. */
export function modelFamily(id, name) {
  return recognize(modelPart(id)) ?? recognize(modelPart(name)) ?? OTHER_FAMILY
}

/** A comparison label only. Keep unrecognized IDs, dates, tiers and route suffixes distinct. */
export function familyModelLabel(id) {
  const leaf = modelPart(id)
  return recognize(leaf) ? leaf.toLowerCase() : id
}
