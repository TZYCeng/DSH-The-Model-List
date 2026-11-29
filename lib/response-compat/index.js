import { normalizeStream } from './normalize.js'

export { normalizeStream }

const noop = () => {}

export function registerResponseCompat(ctx, config = {}) {
  if (config.enabled === false || (config.reasoningTags === false && config.structuredJson === false)) return noop
  return ctx.on('llm/stream', (options, next) => normalizeStream(next(), options, config))
}
