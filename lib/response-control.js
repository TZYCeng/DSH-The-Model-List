import { readFileSync } from 'node:fs'

const RELAY = 'dsh-cc-relay'
const UNKNOWN = 'relay-status-unknown'
const CHECK_TIMEOUT_MS = 2500
const channels = new Map()

// The two independent Cordis entries may mount in either order, or on their own.
// A standalone response entry needs only this preference, never the downloaded guide.
function storedPreference(file) {
  if (!file) return true
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    return data?.schema !== 1 || data.responseEnabled !== false
  } catch { return true }
}

async function inspectRelay(service) {
  let timer
  try {
    const timeout = new Promise(resolve => { timer = setTimeout(resolve, CHECK_TIMEOUT_MS) })
    const result = await Promise.race([service.listBundles({ names: [RELAY] }), timeout])
    if (!Array.isArray(result?.rows)) return UNKNOWN
    const matches = result.rows.filter(row => row?.name === RELAY)
    if (matches.some(row => row.installed === true)) return RELAY
    return matches.every(row => row.installed === false) ? null : UNKNOWN
  } finally { clearTimeout(timer) }
}

/** An old Host may not offer inventory at all. A failure on a supported Host
 * must never silently clear a conflict. Deduplicate GETs but let events supersede
 * an outstanding read; only the newest result can change the stream gate. */
function watchRelay(ctx) {
  let block = UNKNOWN
  let supported = false
  let pending
  function check(invalidate = false) {
    if (pending && !invalidate) return pending
    if (invalidate) block = UNKNOWN
    const query = async () => {
      const service = ctx.get?.('pluginManager')
      if (!service && !supported) return null
      if (typeof service?.listBundles !== 'function') return UNKNOWN
      supported = true
      return inspectRelay(service)
    }
    const request = query().catch(() => UNKNOWN).then(result => {
      if (pending !== request) return
      block = result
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
  return { check, reason: () => block }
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
  const blockedReason = () => {
    const handler = owner()
    return handler.relay.reason() ?? (handler.processing ? null : 'response-disabled')
  }
  return {
    blockedReason,
    refresh: () => owner().relay.check(),
    enabled: () => channel.preference && !blockedReason(),
    setPreference: enabled => { channel.preference = enabled },
  }
}
