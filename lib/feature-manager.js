import { readFileSync } from 'node:fs'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  FEATURE_DEFINITIONS, RESPONSE_ID, changeFeatureSelection, createFeatureManifest,
  normalizeFeatureSelection, normalizeRemovedFeatures,
} from './feature-catalog.js'
import { GUIDE_ID, decodeGuide, downloadGuide } from './feature-pack.js'
import { connectResponseControl } from './response-control.js'

const stringList = value => Array.isArray(value) && value.every(id => typeof id === 'string')

function load(file, initial) {
  const fallback = {
    selected: initial, removed: [], guide: null, guideEnabled: false, writable: !!file,
    responseEnabled: initial.includes(RESPONSE_ID) ? undefined : false,
  }
  if (!file) return fallback
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (data?.schema !== 1 || !stringList(data.selected)
        || (data.removed !== undefined && !stringList(data.removed))
        || (data.guideEnabled !== undefined && typeof data.guideEnabled !== 'boolean')
        || (data.responseEnabled !== undefined && typeof data.responseEnabled !== 'boolean')) {
      return { ...fallback, writable: false }
    }
    const guide = decodeGuide(data.guide)
    const removed = normalizeRemovedFeatures(data.removed ?? [])
    // Older selections did not control the independent response entry. Only
    // an explicit preference should override the plugin manager's default.
    const selected = changeFeatureSelection(data.selected, RESPONSE_ID, data.responseEnabled !== false)
      .filter(id => !removed.includes(id))
    return { selected, removed, guide, guideEnabled: !!guide && data.guideEnabled !== false,
      responseEnabled: data.responseEnabled, writable: true }
  } catch (error) {
    return error?.code === 'ENOENT' ? fallback : { ...fallback, writable: false }
  }
}

async function save(file, { selected, removed, guide, guideEnabled, responseEnabled }) {
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    const body = JSON.stringify({ schema: 1, selected, removed, responseEnabled,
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

/** Ordinary Host handlers are pinned until reload. The response entry and
 * downloaded guide read live preferences independently of those handlers. */
export function createFeatureManager({ ctx, selected, file, download = downloadGuide } = {}) {
  const configured = typeof selected?.get === 'function' ? selected.get() : selected
  const state = load(file, normalizeFeatureSelection(configured))
  const control = ctx && connectResponseControl(ctx, file)
  const syncResponse = () => control?.setPreference(state.responseEnabled)
  syncResponse()
  const startup = createFeatureManifest(state.selected, state)
  const running = Object.freeze({
    apiVersion: startup.apiVersion,
    get features() {
      const current = responseRow()
      return Object.freeze(startup.features.map(row => row.id === RESPONSE_ID ? current : row))
    },
  })
  function responseRow() {
    return currentManifest().features.find(item => item.id === RESPONSE_ID)
  }
  function currentManifest() {
    return createFeatureManifest(state.selected, {
      removed: state.removed, responseBlock: control?.blockedReason(),
      responseWarning: control?.warningReason(), responseEnabled: control?.enabled(),
    })
  }
  let tail = Promise.resolve()
  const update = operation => {
    const next = tail.then(async () => {
      if (!state.writable) throw new Error('feature state unavailable')
      const updated = { ...state, ...await operation() }
      await save(file, updated)
      Object.assign(state, updated)
      syncResponse()
      return status()
    })
    tail = next.catch(() => {})
    return next
  }

  function status() {
    const features = currentManifest().features.map((item, i) => ({
      ...item, pending: item.id !== RESPONSE_ID && item.enabled !== startup.features[i].enabled,
    }))
    return {
      features, writable: state.writable, pending: features.some(item => item.pending),
      guide: state.guide?.entries ?? null, guideEnabled: state.guideEnabled,
    }
  }

  const change = ({ id, enabled } = {}) => update(() => {
    if (typeof enabled !== 'boolean') throw new TypeError('invalid feature change')
    if (id === GUIDE_ID) {
      if (!state.guide) conflict()
      return { guideEnabled: enabled }
    }
    if (state.removed.includes(id) || (id === RESPONSE_ID && control?.blockedReason())) conflict()
    const selected = changeFeatureSelection(state.selected, id, enabled)
    return id === RESPONSE_ID ? { selected, responseEnabled: enabled } : { selected }
  })

  function requireRemovable(id) {
    if (!FEATURE_DEFINITIONS.some(item => item.id === id && item.removable)) throw new TypeError('invalid feature pack')
  }
  const install = ({ id } = {}, { signal } = {}) => update(async () => {
    if (id === GUIDE_ID) {
      const guide = state.guide ?? decodeGuide(await download({ signal }))
      if (!guide) throw new Error('invalid feature pack')
      return { guide, guideEnabled: true }
    }
    requireRemovable(id)
    const selected = changeFeatureSelection(state.selected, id, true)
    return { selected, removed: state.removed.filter(key => !selected.includes(key)) }
  })

  const uninstall = ({ id } = {}) => update(() => {
    if (id === GUIDE_ID) return { guide: null, guideEnabled: false }
    requireRemovable(id)
    const removed = normalizeRemovedFeatures([...state.removed, id])
    return { removed, selected: state.selected.filter(key => !removed.includes(key)) }
  })

  const refresh = async () => {
    await control?.refresh()
    return status()
  }
  return Object.freeze({ manifest: () => running, status, refresh, change, install, uninstall })
}
