import { readFileSync } from 'node:fs'

const RELAY = 'dsh-cc-relay'
const UNKNOWN = 'relay-status-unknown'
const CHECK_TIMEOUT_MS = 2500
const channels = new Map()

// The two independent Cordis entries may mount in either order, or on their own.
// A standalone response entry needs only this preference, never the downloaded guide.
function storedPreference(file) {
  if (!file) return
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (data?.schema === 1 && typeof data.responseEnabled === 'boolean') return data.responseEnabled
  } catch { /* No saved choice: use the inventory default. */ }
}

// The in-process manager returns an array. Older adapters wrap it in { rows }.
const inventoryRows = result => Array.isArray(result) ? result : result?.rows

async function relayStatus(service) {
  let fallback = UNKNOWN
  if (typeof service.listBundles === 'function') {
    try {
      const rows = inventoryRows(await service.listBundles({ names: [RELAY] }))
      if (Array.isArray(rows)) {
        const matches = rows.filter(row => row?.name === RELAY)
        if (matches.some(row => row.installed === true)) return RELAY
        if (matches.every(row => row.installed === false)) fallback = null
      }
    } catch { /* Try the plugin inventory when bundle lookup fails. */ }
  }
  // A directly configured plugin may have a runtime entry but no bundle.
  if (typeof service.listPlugins === 'function') {
    try {
      const rows = inventoryRows(await service.listPlugins())
      if (Array.isArray(rows)) {
        const found = rows.some(row => row?.moduleName === RELAY || row?.patchId === RELAY
          || (typeof row?.moduleName === 'string' && row.moduleName.startsWith(`${RELAY}/`)))
        return found ? RELAY : null
      }
    } catch { /* Keep the bundle result if it was conclusive. */ }
  }
  return fallback
}

async function inspectRelay(service) {
  let timer
  try {
    const timeout = new Promise(resolve => { timer = setTimeout(resolve, CHECK_TIMEOUT_MS, UNKNOWN) })
    return await Promise.race([relayStatus(service), timeout])
  } finally { clearTimeout(timer) }
}

/** Deduplicate GETs but let events supersede an outstanding read. Inventory
 * sets the automatic default only; it never changes a saved manual choice. */
function watchRelay(ctx) {
  let warning = UNKNOWN
  let supported = false
  let pending
  function check(invalidate = false) {
    if (pending && !invalidate) return pending
    if (invalidate) warning = UNKNOWN
    const query = async () => {
      const service = ctx.get?.('pluginManager')
      if (!service) return supported ? UNKNOWN : null
      supported = true
      return inspectRelay(service)
    }
    const request = query().catch(() => UNKNOWN).then(result => {
      if (pending !== request) return
      warning = result
      pending = undefined
    })
    pending = request
    return request
  }
  const invalidate = () => { void check(true) }
  for (const name of ['plugin-manager/changed', 'app-boot/config-reload']) {
    try { ctx.on?.(name, invalidate) } catch { /* Older Cordis host. */ }
  }
  void check()
  // This optional injection does not hold up the llm listener or other modules.
  ctx.inject?.(['pluginManager'], () => { if (!pending || !supported) invalidate() })
  return { check, reason: () => warning }
}

/** Keep effects on their owning entry's scope, not on whichever entry loaded
 * first. The processing entry's inventory is authoritative while it is mounted. */
export function connectResponseControl(ctx, file, { processing = false } = {}) {
  const key = file ?? ctx.root ?? ctx
  let channel = channels.get(key)
  if (!channel) {
    channel = { preference: storedPreference(file), clients: new Set() }
    channels.set(key, channel)
  }
  const client = { processing, relay: watchRelay(ctx) }
  channel.clients.add(client)
  ctx.effect?.(() => () => {
    channel.clients.delete(client)
    if (!channel.clients.size) channels.delete(key)
  }, 'the-model-list: response control')

  const owner = () => [...channel.clients].find(item => item.processing) ?? client
  const blockedReason = () => owner().processing ? null : 'response-disabled'
  const warningReason = () => owner().relay.reason()
  return {
    blockedReason,
    warningReason,
    refresh: () => owner().relay.check(),
    enabled: () => !blockedReason() && (channel.preference ?? !warningReason()),
    setPreference: enabled => { channel.preference = enabled },
  }
}
