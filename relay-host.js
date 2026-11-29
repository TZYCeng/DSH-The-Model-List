import Schema from '@deepseek-ai/schemastery'
import { normalizeRoutes } from './lib/relay/config.js'

export const name = 'the-model-list-relay'
export const inject = ['llm', 'credentials', 'attachments']

export const Config = Schema.object({
  // Validate complete route objects in normalizeRoutes so unsupported fields
  // cannot be silently discarded by a coercing object schema.
  routes: Schema.array(Schema.any()).default([]),
})

export async function apply(ctx, config = {}) {
  const routes = normalizeRoutes(config.routes === undefined ? [] : config.routes)
  if (routes.length === 0) return
  const { MessagesRelayAdapter } = await import('./lib/relay/adapter.js')
  const adapter = new MessagesRelayAdapter(routes, ctx.credentials, ctx.attachments)
  ctx.effect(() => ctx.llm.registerAdapter(routes.map(route => route.provider), adapter))
}
