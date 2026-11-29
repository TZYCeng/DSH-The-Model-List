import z from '@deepseek-ai/schemastery'
import { registerResponseCompat } from './lib/response-compat/index.js'

export const Config = z.object({
  enabled: z.boolean().default(true).description('Separate explicitly marked reasoning and unwrap supported response envelopes.'),
  reasoningTags: z.boolean().default(true).description('Recognize paired leading thinking tags.'),
  structuredJson: z.boolean().default(true).description('Recognize complete supported protocol responses.'),
  maxStructuredChars: z.number().min(1024).max(16 * 1024 * 1024).default(2 * 1024 * 1024),
})

export function apply(ctx, config) {
  ctx.inject(['llm'], scope => {
    // Cordis owns the listener on the injected scope and disposes it on unload.
    registerResponseCompat(scope, config)
  })
}
