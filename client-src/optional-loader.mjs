import { API, ENTRY, NS } from './constants.mjs'
import { bounded, failureText, mirror, request } from './catalog-resource.mjs'
import { overrideIdentity } from './catalog-store.mjs'
import { originalModel } from './selector-models.mjs'

// Fixed entry names only. Host verifies the installed pack and its digest before
// serving the ESM; neither a manifest URL nor uploaded text is ever executed.
const ids = ['command-mode', 'subagent-descriptions', 'family-picker', 'advisor-mode']
const importClient = url => import(url)

function mountSettings(ctx, id, module, services) {
  const tool = module.createSettings(services)
  const namespace = `${NS}.${id}`
  let unregister, style
  const dispose = () => {
    tool.api.dispose()
    style?.remove()
    unregister?.()
  }
  try {
    unregister = ctx.locale.register(namespace, tool.dict)
    const translate = ctx.locale.bind(namespace)
    style = document.createElement('style')
    style.dataset.plugin = namespace
    style.textContent = `@scope (.mvp_page) {\n${tool.css}\n}`
    document.head.appendChild(style)
    return { tool: { ...tool, id, translate }, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}

// One manifest per connection, independent of whether the Models page or a
// Session menu is open. A management receipt supersedes any outstanding read.
export function createOptionalClients({ ctx, React, visibility, load = request, importer = importClient }) {
  const active = new Map()
  const listeners = new Set()
  let snapshot = { tools: [], errors: [] }, reader, stopped = false, readFailed = false
  const publish = () => {
    if (stopped) return
    const tools = [], errors = readFailed ? [''] : []
    for (const id of ids) {
      const item = active.get(id)
      if (item?.failed) errors.push(id)
      else if (item?.tool) tools.push(item.tool)
    }
    snapshot = { tools, errors }
    for (const fn of listeners) fn()
  }
  function remove(id) {
    const item = active.get(id)
    active.delete(id)
    try { item?.dispose?.() } catch { /* A service may already have gone away. */ }
  }
  async function activate(item, row) {
    const { id, digest } = row
    const current = () => !stopped && active.get(id) === item
    try {
      if (!/^\/(?!\/)/.test(API) || typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) throw new Error('Invalid client entry')
      const module = await bounded(item.controller, 25_000, () => importer(`${API}/features/client/${id}.mjs?v=${digest}`))
      if (!current()) return
      if (id === 'family-picker' || id === 'advisor-mode') {
        const install = id === 'advisor-mode' ? module.installAdvisorPicker : module.installPicker
        if (typeof install !== 'function') throw new Error('Missing picker entry')
        const fiber = ctx.inject(['modelDirectories', 'sessions'], scope => {
          scope.effect(() => {
            if (!current()) return
            try {
              const dispose = install({ scope, React, request: load, visibility, originalModel, row })
              item.failed = false
              publish()
              return dispose
            } catch {
              item.failed = true
              publish()
            }
          }, `${NS}: ${id}`)
        })
        item.dispose = () => fiber.dispose()
      } else {
        Object.assign(item, mountSettings(ctx, id, module, { request: load, mirror, failureText, overrideIdentity }))
      }
      if (!current()) item.dispose()
      else publish()
    } catch {
      if (!current()) return
      item.failed = true
      publish()
    }
  }
  const cancelRead = () => {
    const previous = reader
    reader = undefined
    previous?.abort()
  }
  function update(rows) {
    if (stopped || !Array.isArray(rows)) return
    cancelRead()
    readFailed = false
    for (const id of ids) {
      const row = rows.find(value => value?.id === id)
      const enabled = row?.enabled === true && row.installed === true && (id === 'family-picker' || row.pending !== true)
      const prior = active.get(id)
      if (prior && enabled && prior.digest === row.digest && !prior.failed) continue
      remove(id)
      if (!enabled) continue
      const controller = new AbortController()
      const item = { digest: row.digest, controller, dispose: () => controller.abort() }
      active.set(id, item)
      void activate(item, row)
    }
    publish()
  }
  async function reset() {
    if (stopped) return
    cancelRead()
    for (const id of ids) remove(id)
    readFailed = false
    const controller = reader = new AbortController()
    publish()
    try {
      const result = await bounded(controller, 25_000, signal => load('/features', signal))
      if (reader !== controller) return
      update(result?.features ?? [])
    } catch (error) {
      if (reader !== controller) return
      reader = undefined
      readFailed = error?.status !== 404
      publish()
    }
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    reset, update,
    onModels() {
      for (const tool of snapshot.tools) if (tool.refreshOnModels) void tool.api.invalidate()
    },
    onSettings(namespace) {
      for (const tool of snapshot.tools) {
        if (namespace === undefined || namespace === ENTRY || namespace === tool.namespace) void tool.api.invalidate()
      }
    },
    dispose() {
      stopped = true
      cancelRead()
      listeners.clear()
      for (const id of ids) remove(id)
      snapshot = { tools: [], errors: [] }
    },
  }
}
