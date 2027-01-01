import { readFileSync } from 'node:fs'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  FAMILY_PICKER_ID, FEATURE_DEFINITIONS, RESPONSE_ID, changeFeatureSelection, createFeatureManifest,
  normalizeFeatureSelection, normalizeRemovedFeatures,
} from './feature-catalog.js'
import { GUIDE_ID, decodeGuide, downloadGuide } from './feature-pack.js'
import { OPTIONAL_IDS, createOptionalPacks } from './optional-packs.js'
import { connectResponseControl } from './response-control.js'

const stringList = value => Array.isArray(value) && value.every(id => typeof id === 'string')
const isPack = id => OPTIONAL_IDS.includes(id)
const live = id => id === RESPONSE_ID || id === FAMILY_PICKER_ID

function load(file, initial, packs) {
  const fallback = {
    selected: initial.filter(id => !isPack(id)), installedPacks: [],
    removed: [], guide: null, guideEnabled: false, writable: !!file,
    responseEnabled: initial.includes(RESPONSE_ID) ? undefined : false,
  }
  if (!file) return fallback
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (data?.schema !== 1 || !stringList(data.selected)
        || (data.removed !== undefined && !stringList(data.removed))
        || (data.installedPacks !== undefined && !stringList(data.installedPacks))
        || (data.guideEnabled !== undefined && typeof data.guideEnabled !== 'boolean')
        || (data.responseEnabled !== undefined && typeof data.responseEnabled !== 'boolean')) {
      return { ...fallback, writable: false }
    }
    // Old default selections and familyInstalled never consent to installing external code.
    // The legacy settings fields and saved model descriptions are owned by DSH and stay intact.
    const guide = decodeGuide(data.guide)
    const removed = normalizeRemovedFeatures(data.removed ?? [])
    const installedPacks = OPTIONAL_IDS.filter(id => data.installedPacks?.includes(id) && !removed.includes(id) && packs.has(id))
    const selected = changeFeatureSelection(data.selected, RESPONSE_ID, data.responseEnabled !== false)
      .filter(id => !removed.includes(id) && (!isPack(id) || installedPacks.includes(id)))
    return { selected, removed, installedPacks, guide, guideEnabled: !!guide && data.guideEnabled !== false,
      responseEnabled: data.responseEnabled, writable: true }
  } catch (error) {
    return error?.code === 'ENOENT' ? fallback : { ...fallback, writable: false }
  }
}

async function save(file, { selected, removed, installedPacks, guide, guideEnabled, responseEnabled }) {
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    const body = JSON.stringify({ schema: 1, selected, removed, installedPacks, responseEnabled,
      guide: guide?.content ?? null, guideEnabled })
    await writeFile(temp, body + '\n', { flag: 'wx', mode: 0o600 })
    await rename(temp, file)
  } finally {
    await unlink(temp).catch(() => {})
  }
}

function conflict() {
  throw Object.assign(new Error('feature unavailable'), { code: 'feature-unavailable' })
}

/** Host registration requires reload. A disabled code pack loses authority immediately,
 * even before its registration is disposed. The client-only picker can also start live. */
export function createFeatureManager({ ctx, selected, file, download = downloadGuide, packs = createOptionalPacks({ file }) } = {}) {
  const configured = typeof selected?.get === 'function' ? selected.get() : selected
  const state = load(file, normalizeFeatureSelection(configured), packs)
  const control = ctx && connectResponseControl(ctx, file)
  const syncResponse = () => control?.setPreference(state.responseEnabled)
  syncResponse()
  const hooks = new Map()
  const hostModules = new Map()
  // Verify before activation. An incompatible or corrupt module never prevents core startup.
  for (const id of [...state.installedPacks]) {
    if (live(id) || !state.selected.includes(id)) continue
    let module
    try { module = packs.host(id) } catch { /* A missing implementation can be reinstalled. */ }
    if (module) hostModules.set(id, module)
    else {
      state.installedPacks = state.installedPacks.filter(key => key !== id)
      state.selected = state.selected.filter(key => key !== id)
    }
  }
  const startup = createFeatureManifest(state.selected, state)
  function currentManifest() {
    return createFeatureManifest(state.selected, {
      installedPacks: state.installedPacks,
      removed: state.removed, responseBlock: control?.blockedReason(),
      responseWarning: control?.warningReason(), responseEnabled: control?.enabled(),
    })
  }
  const isEnabled = id => state.installedPacks.includes(id) && state.selected.includes(id) && (live(id) || hostModules.has(id))
  const running = Object.freeze({
    apiVersion: startup.apiVersion,
    get features() {
      const current = currentManifest().features
      return Object.freeze(startup.features.map((row, i) => {
        if (live(row.id)) return current[i]
        if (!isPack(row.id)) return row
        return Object.freeze({ ...current[i], enabled: isEnabled(row.id) })
      }))
    },
  })
  function status() {
    const features = currentManifest().features.map((item, i) => ({
      ...item, pending: isPack(item.id) ? item.enabled !== isEnabled(item.id)
        : !live(item.id) && item.enabled !== startup.features[i].enabled,
    }))
    return {
      features, writable: state.writable, pending: features.some(item => item.pending),
      guide: state.guide?.entries ?? null, guideEnabled: state.guideEnabled,
    }
  }
  const onDisable = (id, listener) => {
    if (!isPack(id) || typeof listener !== 'function') throw new TypeError('invalid module listener')
    if (!hooks.has(id)) hooks.set(id, new Set())
    const listeners = hooks.get(id)
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  // Removed IDs survive a failed unlink. Retry before any queued reinstall,
  // without activating orphaned code or blocking startup on a busy file.
  let tail = Promise.resolve().then(async () => {
    for (const id of state.removed.filter(isPack)) {
      try { await packs.remove(id) } catch { /* Retry on the next startup or uninstall. */ }
    }
  })
  const update = (operation, uninstallId) => {
    const next = tail.then(async () => {
      if (!state.writable) throw new Error('feature state unavailable')
      let addedPack, updated
      try {
        const changes = await operation(id => { addedPack = id })
        updated = { ...state, ...changes }
        await save(file, updated)
      } catch (error) {
        // Only undo a completed preparation before commit, never an existing pack.
        if (addedPack) {
          try { await packs.remove(addedPack) } catch { /* Preserve the original failure. */ }
        }
        throw error
      }
      const removed = state.installedPacks.filter(id => !updated.installedPacks.includes(id))
      if (isPack(uninstallId) && state.removed.includes(uninstallId)) removed.push(uninstallId)
      const stopped = state.installedPacks.filter(id => state.selected.includes(id) && !updated.selected.includes(id))
      Object.assign(state, updated)
      syncResponse()
      for (const id of stopped) {
        for (const listener of [...(hooks.get(id) ?? [])]) {
          try { listener() } catch { /* A broken consumer cannot undo revocation. */ }
        }
      }
      // Revoke before deleting bytes. Even a failed cleanup cannot reactivate a module.
      for (const id of removed) {
        hostModules.delete(id)
        await packs.remove(id)
      }
      return status()
    })
    tail = next.catch(() => {})
    return next
  }
  const change = ({ id, enabled } = {}) => update(() => {
    if (typeof enabled !== 'boolean') throw new TypeError('invalid feature change')
    if (id === GUIDE_ID) {
      if (!state.guide) conflict()
      return { guideEnabled: enabled }
    }
    if (isPack(id) && (!state.installedPacks.includes(id) || (enabled && !packs.has(id)))) conflict()
    if (state.removed.includes(id) || (id === RESPONSE_ID && control?.blockedReason())) conflict()
    const selected = changeFeatureSelection(state.selected, id, enabled)
    return id === RESPONSE_ID ? { selected, responseEnabled: enabled } : { selected }
  })
  function requireRemovable(id) {
    if (!FEATURE_DEFINITIONS.some(item => item.id === id && item.removable)) throw new TypeError('invalid feature pack')
  }
  const install = ({ id } = {}, { signal, content } = {}) => update(async markAdded => {
    if (id === GUIDE_ID) {
      const guide = state.guide ?? decodeGuide(await download({ signal }))
      if (!guide) throw new Error('invalid feature pack')
      return { guide, guideEnabled: true }
    }
    requireRemovable(id)
    let installedPacks = state.installedPacks
    if (isPack(id)) {
      signal?.throwIfAborted()
      const existed = packs.has(id)
      await packs.prepare(id, { content, signal })
      if (!existed) markAdded(id)
      signal?.throwIfAborted()
      if (!packs.has(id)) throw new Error('feature pack unavailable')
      installedPacks = [...new Set([...installedPacks, id])]
    }
    const selected = changeFeatureSelection(state.selected, id, true)
    return { selected, installedPacks, removed: state.removed.filter(key => !selected.includes(key)) }
  })
  const uninstall = ({ id } = {}) => update(() => {
    if (id === GUIDE_ID) return { guide: null, guideEnabled: false }
    requireRemovable(id)
    const removed = normalizeRemovedFeatures([...state.removed, id])
    return { removed, selected: state.selected.filter(key => !removed.includes(key)),
      installedPacks: state.installedPacks.filter(key => !removed.includes(key)) }
  }, id)
  const refresh = async () => {
    await control?.refresh()
    return status()
  }
  return Object.freeze({ manifest: () => running, status, refresh, change, install, uninstall, isEnabled, onDisable,
    host: id => isEnabled(id) ? hostModules.get(id) ?? null : null,
    client: id => isEnabled(id) ? packs.client(id) : null })
}
