const FEATURE_ID = /^[a-z][a-z0-9-]{1,63}$/

function text(value, field) {
  if (typeof value !== 'string' || value.trim() === '') throw new TypeError(`feature ${field} must be a non-empty string`)
  return value.trim()
}

function featureId(value) {
  const id = text(value, 'id')
  if (!FEATURE_ID.test(id)) throw new TypeError(`invalid feature id: ${id}`)
  return id
}

export function normalizeFeatureDefinition(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('feature definition must be an object')
  const id = featureId(input.id)
  const requires = Array.isArray(input.requires) ? [...new Set(input.requires.map(featureId))] : []
  const definition = {
    ...input,
    id,
    group: text(input.group ?? 'core', 'group'),
    source: text(input.source ?? 'bundled', 'source'),
    requires: Object.freeze(requires),
    defaultEnabled: input.defaultEnabled !== false,
    removable: input.removable !== false,
    // A required installation can still expose a switch (response compatibility).
    locked: input.locked ?? input.removable === false,
  }
  if (input.activate !== undefined && typeof input.activate !== 'function') throw new TypeError(`feature ${id} activate must be a function`)
  return Object.freeze(definition)
}

/** Resolve prerequisites in dependency order before changing live state. */
export function resolveFeatureSelection(definitions, selected) {
  const byId = new Map(definitions.map(item => [item.id, item]))
  const enabled = new Set()
  const pending = new Set()
  const include = id => {
    if (enabled.has(id)) return
    const item = byId.get(id)
    if (!item) throw new Error(`unknown feature: ${id}`)
    if (pending.has(id)) throw new Error(`feature dependency cycle: ${[...pending, id].join(' -> ')}`)
    pending.add(id)
    for (const dependency of item.requires) include(dependency)
    pending.delete(id)
    enabled.add(id)
  }
  for (const item of definitions) if (item.locked ?? item.removable === false) include(item.id)
  for (const id of selected) if (byId.has(id)) include(id)
  return [...enabled]
}

function disposerOf(value) {
  if (typeof value === 'function') return value
  if (value && typeof value.dispose === 'function') return () => value.dispose()
  return () => {}
}

/** Lifecycle registry for bundled and optional feature packs. */
export function createFeatureRegistry({ logger = console } = {}) {
  const definitions = new Map()
  const active = new Map()
  let disposed = false

  const register = input => {
    if (disposed) throw new Error('feature registry is disposed')
    const definition = normalizeFeatureDefinition(input)
    if (definitions.has(definition.id)) throw new Error(`feature already registered: ${definition.id}`)
    definitions.set(definition.id, definition)
    return () => {
      if (active.has(definition.id) || definitions.get(definition.id) !== definition) return false
      return definitions.delete(definition.id)
    }
  }

  const definitionOf = id => definitions.get(featureId(id))
  const manifest = selected => {
    const items = [...definitions.values()]
    const ids = selected === undefined ? items.filter(item => item.defaultEnabled).map(item => item.id)
      : Array.isArray(selected) ? selected.map(featureId) : []
    const requested = new Set(resolveFeatureSelection(items, ids))
    return [...definitions.values()].map(item => Object.freeze({
      id: item.id, group: item.group, source: item.source, version: item.version,
      enabled: requested.has(item.id), defaultEnabled: item.defaultEnabled, removable: item.removable,
      requires: item.requires,
    }))
  }

  const activate = async (id, context = {}, stack = []) => {
    if (disposed) throw new Error('feature registry is disposed')
    const key = featureId(id)
    if (active.has(key)) return active.get(key).handle
    const definition = definitions.get(key)
    if (!definition) throw new Error(`unknown feature: ${key}`)
    if (stack.includes(key)) throw new Error(`feature dependency cycle: ${[...stack, key].join(' -> ')}`)
    for (const dependency of definition.requires) await activate(dependency, context, [...stack, key])
    const result = typeof definition.activate === 'function' ? await definition.activate(context) : undefined
    const record = { handle: { id: key, definition, result }, dispose: disposerOf(result) }
    active.set(key, record)
    return record.handle
  }

  const deactivate = async id => {
    const key = featureId(id)
    const record = active.get(key)
    if (!record) return false
    active.delete(key)
    try { await record.dispose() } catch (error) { logger?.warn?.(`feature ${key} disposal failed`, error) }
    return true
  }

  const dispose = async () => {
    if (disposed) return
    for (const key of [...active.keys()].reverse()) await deactivate(key)
    disposed = true
    definitions.clear()
  }

  return Object.freeze({ register, definitionOf, manifest, activate, deactivate, dispose,
    list: () => [...definitions.values()].map(item => item),
    active: () => [...active.keys()],
  })
}
