const PACKAGE = 'dsh-our-free-model'
const PATCH_ID = 'our-free-model'
// The installed adapter registers these two routes before its first catalog
// update. A live directory/Loader owner takes precedence over this fallback.
const LEGACY_ROUTES = [PACKAGE, PATCH_ID, 'our-free-model-region']

function entryNames(configEditor) {
  const names = new Map()
  try {
    const entries = typeof configEditor?.entries === 'function' ? configEditor.entries()
      : configEditor?.configuration?.()?.map(row => row.entry)
    for (const { options } of entries ?? []) {
      if (typeof options?.id !== 'string') continue
      names.set(options.id, names.has(options.id) ? null : options.name ?? null)
    }
  } catch { /* Optional provenance may be unavailable on older Hosts. */ }
  return names
}

/** Reads only local registry metadata. Never invoke the plugin's discovery
 * handler: its model listing refresh can contact the upstream providers. */
export function readOurFreeModelRoutes(llm, configEditor, directory) {
  const names = entryNames(configEditor)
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
    if (own) {
      routes.add(provider)
      if (adapter) ownedAdapters.add(adapter)
    } else if (name !== undefined && name !== null && adapter) {
      otherAdapters.add(adapter)
    }
  }
  // The package itself and its known routes are an exact, bounded fallback.
  // Never let spelling overrule a different declared owner or adapter.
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
