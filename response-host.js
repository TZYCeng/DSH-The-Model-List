import z from '@deepseek-ai/schemastery'
import { normalizeStream } from './lib/response-compat/index.js'
import { profileDataFile } from './lib/profile-store.js'
import { connectResponseControl } from './lib/response-control.js'

export const Config = z.object({
  enabled: z.boolean().default(true).description('Separate explicitly marked reasoning and unwrap supported response envelopes.'),
  reasoningTags: z.boolean().default(true).description('Recognize paired leading thinking tags.'),
  structuredJson: z.boolean().default(true).description('Recognize complete supported protocol responses.'),
  allowJsonToolCalls: z.boolean().default(false).description('仅显式启用时将完整 JSON 中匹配本次声明和参数约束的工具调用转换为原生事件。'),
  maxStructuredChars: z.number().min(1024).max(16 * 1024 * 1024).default(2 * 1024 * 1024),
})

export function apply(ctx, config = {}) {
  let file
  try { file = profileDataFile('features.json', { importLegacy: false }) }
  catch { ctx.logger?.warn?.('Response preferences unavailable; using configured defaults.') }
  const configured = config.enabled !== false && !(config.reasoningTags === false && config.structuredJson === false)
  if (!configured) return
  ctx.inject(['llm'], scope => {
    // Report availability only while this entry has a live stream handler.
    const control = connectResponseControl(scope, file, { processing: true })
    // Choose once per stream. Never transform a suspended stream, or switch a
    // stream already in flight to another decoder halfway through a response.
    scope.on('llm/stream', (options, next) => control.enabled() ? normalizeStream(next(), options, config) : next())
  })
}
