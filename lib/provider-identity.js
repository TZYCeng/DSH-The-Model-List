const PACKAGE = 'dsh-our-free-model'
const PATCH_ID = 'our-free-model'
// The installed adapter registers these two routes before its first catalog
// update. A live directory/Loader owner takes precedence over this fallback.
const LEGACY_ROUTES = [PACKAGE, PATCH_ID, 'our-free-model-region']

// Never infer route ownership from a model's name. A custom gateway may serve GPT and Claude.
const officialIds = new Set(['deepseek-account','deepseek-api','openai-account','openai','openai-codex','anthropic','deepseek','google','google-gemini-cli','google-antigravity','google-vertex','github-copilot','azure-openai-responses','amazon-bedrock','xai','moonshotai','moonshotai-cn','zai','zai-coding-cn','minimax','minimax-cn','mistral','qwen-portal'])
const officialHosts = new Set(['api.openai.com','chatgpt.com','api.anthropic.com','api.deepseek.com','generativelanguage.googleapis.com','aiplatform.googleapis.com','api.githubcopilot.com','api.x.ai','api.moonshot.ai','api.moonshot.cn','api.z.ai','open.bigmodel.cn','api.minimax.io','api.minimaxi.com','api.mistral.ai','dashscope.aliyuncs.com','dashscope-intl.aliyuncs.com'])
const firstParty = /^@deepseek-ai\/dsh-llm-(?:deepseek|openai(?:-codex)?|anthropic|gemini|google|copilot|subscription|codex)(?:-|$)/
function officialRoute(row, owner, raw) {
  if (firstParty.test(owner ?? '')) return true
  const id = row.provider.toLowerCase()
  const profile = raw?.providers?.[row.provider]
  const url = profile?.baseURL ?? row.baseURL
  if (typeof url === 'string' && url) {
    try { return officialHosts.has(new URL(url).hostname.toLowerCase().replace(/\.$/,'')) } catch { return false }
  }
  return officialIds.has(id) && (row.declared !== true || id.endsWith('-account'))
}

function entryNames(configEditor) {
  const names = new Map(), configs = new Map()
  try {
    const entries = typeof configEditor?.entries === 'function' ? configEditor.entries()
      : configEditor?.configuration?.()?.map(row => row.entry)
    for (const { options } of entries ?? []) {
      if (typeof options?.id !== 'string') continue
      if (options.config) configs.set(options.id, options.config)
      names.set(options.id, names.has(options.id) ? null : options.name ?? null)
    }
  } catch { /* Optional provenance may be unavailable on older Hosts. */ }
  return { names, configs }
}

/** Reads only local registry metadata. Never invoke the plugin's discovery
 * handler: its model listing refresh can contact the upstream providers. */
export function readOurFreeModelRoutes(llm, configEditor, directory) {
  const { names, configs } = entryNames(configEditor)
  if (directory === undefined) {
    try { directory = llm?.listConfigurableProviders?.() } catch { /* Optional on older Hosts. */ }
  }
  const adapters = llm?.adapters
  const routes = new Set()
  const byProvider = new Map()
  const ownedAdapters = new Set()
  const otherAdapters = new Set()
  for (const row of Array.isArray(directory) ? directory : []) {
    const provider = row?.provider
    const ns = row?.settingsNs
    if (typeof provider !== 'string' || !provider || typeof ns !== 'string') continue
    const name = names.get(ns)
    const own = names.has(ns) ? name === PACKAGE : ns === PATCH_ID || ns === `include:${PATCH_ID}`
    const adapter = adapters?.get?.(provider)?.adapter
    byProvider.set(provider, own)
    if (officialRoute(row, name, configs.get(ns))) routes.add(provider)
    if (own) {
      routes.add(provider)
      if (adapter) ownedAdapters.add(adapter)
    } else if (name !== undefined && name !== null && adapter) {
      otherAdapters.add(adapter)
    }
  }
  // The package itself and its known routes are an exact, bounded fallback.
  // Never let spelling overrule a different declared owner or adapter.
  for (const provider of officialIds) if (!byProvider.has(provider) && (adapters?.has?.(provider) || provider.endsWith('-account'))) routes.add(provider)
  for (const provider of LEGACY_ROUTES) {
    if (byProvider.has(provider)) continue
    const adapter = adapters?.get?.(provider)?.adapter
    if (adapter && (otherAdapters.has(adapter) || ownedAdapters.size && !ownedAdapters.has(adapter))) continue
    routes.add(provider)
  }
  // 2.8.6 declares only the main configurable route. Additional routes are
  // registered/replaced on that same live adapter instance; names can change.
  if (adapters instanceof Map) {
    for (const [provider, registration] of adapters) {
      if (!byProvider.has(provider) && ownedAdapters.has(registration?.adapter) && !otherAdapters.has(registration.adapter)) routes.add(provider)
    }
  }
  return routes
}
