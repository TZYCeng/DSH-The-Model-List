import { createRequire } from 'node:module'
import { isAbsolute, join } from 'node:path'
import { registerMediaBridge } from './bridge.js'

// Only the installation's concrete adapter qualifies. Do not infer protocol or
// trust from a provider name, a base URL, or an adapter's constructor name.
function installedRuntime() {
  const root = process.env.DSH_INSTALL_DIR
  if (!root || !isAbsolute(root)) return null
  try {
    const load = createRequire(join(root, 'package.json'))
    const { PiAiAdapter } = load('@deepseek-ai/dsh-llm-pi-ai')
    const { isAgentLoopRequest } = load('@deepseek-ai/dsh-llm')
    if (typeof PiAiAdapter?.prototype?.streamWithSnapshot !== 'function' || typeof isAgentLoopRequest !== 'function') return null
    return { PiAiAdapter, isAgentLoopRequest }
  } catch { return null }
}

export function registerNativeMedia(options) {
  registerMediaBridge(options, installedRuntime())
}
