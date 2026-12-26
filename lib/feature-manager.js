import { readFileSync } from 'node:fs'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { changeFeatureSelection, createFeatureManifest, normalizeFeatureSelection } from './feature-catalog.js'
import { GUIDE_ID, decodeGuide, downloadGuide } from './feature-pack.js'

function load(file, initial) {
  const fallback = { selected: initial, guide: null, writable: !!file }
  if (!file) return fallback
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (data?.schema !== 1 || !Array.isArray(data.selected) || !data.selected.every(id => typeof id === 'string')) {
      return { ...fallback, writable: false }
    }
    return { selected: normalizeFeatureSelection(data.selected), guide: decodeGuide(data.guide), writable: true }
  } catch (error) {
    return error?.code === 'ENOENT' ? fallback : { ...fallback, writable: false }
  }
}

async function save(file, selected, guide) {
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    const body = JSON.stringify({ schema: 1, selected, guide: guide?.content ?? null })
    await writeFile(temp, body + '\n', { flag: 'wx', mode: 0o600 })
    await rename(temp, file)
  } finally {
    await unlink(temp).catch(() => {})
  }
}

/** Running Host handlers stay pinned to their startup selection until reload. */
export function createFeatureManager({ selected, file, download = downloadGuide } = {}) {
  const initial = normalizeFeatureSelection(selected)
  const state = load(file, initial)
  const running = createFeatureManifest(state.selected)
  const runningIds = new Set(running.features.filter(item => item.enabled).map(item => item.id))
  let tail = Promise.resolve()
  const update = operation => {
    const next = tail.then(async () => {
      if (!state.writable) throw new Error('feature state unavailable')
      const { selected, guide } = await operation()
      await save(file, selected, guide)
      Object.assign(state, { selected, guide })
      return status()
    })
    tail = next.catch(() => {})
    return next
  }

  function status() {
    const features = createFeatureManifest(state.selected).features
    return {
      features, writable: state.writable,
      pending: features.some(item => item.enabled !== runningIds.has(item.id)),
      guide: state.guide?.entries ?? null,
    }
  }

  const change = ({ id, enabled } = {}) => update(() => {
    if (id === GUIDE_ID && enabled === false) return { selected: state.selected, guide: null }
    return { selected: changeFeatureSelection(state.selected, id, enabled), guide: state.guide }
  })

  const install = ({ id } = {}, { signal } = {}) => update(async () => {
    if (id !== GUIDE_ID) throw new TypeError('unknown feature pack')
    const guide = state.guide ?? decodeGuide(await download({ signal }))
    if (!guide) throw new Error('invalid feature pack')
    return { selected: state.selected, guide }
  })

  return Object.freeze({ manifest: () => running, status, change, install })
}
