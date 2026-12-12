/**
 * Model-kind matching and family heuristics.
 *
 * The adapter contract only carries `inputModalities`, and for a custom relay
 * that field is usually the provider's `defaultInput` (text) rather than a fact
 * about the model. When neither the adapter nor a verified learned fact knows
 * better, this module answers from conservative name rules for model families
 * whose capabilities are common knowledge (Claude, GPT-4o+, Gemini, Grok 4+,
 * VL/vision variants).
 *
 * Everything returned here is *inferred*: callers must label it as such so the
 * page never presents a guess as an adapter declaration.
 *
 * @module lib/capability-catalog
 */

export { inferIdentifierKind, inferModelKind } from '../client-src/kind-policy.mjs'

export { MODEL_KINDS } from '../client-src/model-kinds.mjs'

const VISION_WORDS = /(^|[-_./\s])(vl|vision|visual|omni|multimodal|mm)([-_./\s]|$)|llava|pixtral|internvl|molmo|idefics|qwen[\d.]*-?vl|glm-[\d.]+v|kimi-.*-vl/

/** Modalities inferred from a chat model family; never claims text-only. */
export function inferInputModalities(id, name = '') {
  const text = `${String(id ?? '')} ${String(name ?? '')}`.toLowerCase()
  if (VISION_WORDS.test(text)) return ['text', 'image']
  if (/claude|fable|opus|sonnet|haiku/.test(text)) return ['text', 'image']
  if (/gpt-4o|gpt-4\.1|gpt-5|gpt-6|chatgpt/.test(text)) return ['text', 'image']
  if (/gemini/.test(text)) return ['text', 'image']
  if (/grok-[3-9]/.test(text)) return ['text', 'image']
  if (/llama-4|llama-3\.2-vision/.test(text)) return ['text', 'image']
  return undefined
}

/** Map a recognized model task declaration to the catalog vocabulary. */
export function kindOfType(type) {
  if (typeof type !== 'string') return undefined
  switch (type.trim().toLowerCase()) {
    case 'chat': case 'text': case 'completion': case 'language': return 'chat'
    case 'image': case 'image-generation': case 'imagegeneration': return 'image'
    case 'video': case 'video-generation': case 'videogeneration': return 'video'
    case 'embedding': case 'embeddings': case 'embed': return 'embedding'
    case 'rerank': case 'reranker': case 'reranking': return 'rerank'
    case 'audio': case 'speech': case 'tts': case 'transcription': return 'audio'
    case 'classifier': case 'moderation': case 'guard': case 'safety': return 'classifier'
    case 'translation': case 'translate': return 'translation'
    case 'decision': case 'decision-making': case 'decision-model': return 'decision'
    default: return undefined
  }
}

/** Kinds that produce assets instead of conversation turns. */
export function isGenerationKind(kind) {
  return kind === 'image' || kind === 'video' || kind === 'audio'
}

/** True when the kind should hide reasoning/context/text tags. */
export function isNonChatKind(kind) {
  return kind !== undefined && kind !== 'chat'
}
