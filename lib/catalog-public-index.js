/** Mutable parser rows own their search index. Never retain arbitrary input maps. */
import { exactModelIdentity, modelIdParts, publicModelSearchKeyTiers, publicModelSearchVendor } from './model-id.js'

export function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

export const validFact = (fact) => fact !== null && typeof fact === 'object' && !Array.isArray(fact)
export const validIndexedFact = (id, fact) => validFact(fact) && (fact.id === undefined || exactModelIdentity(fact.id) === id)

const indexes = new WeakMap()
export const factlessIds = new WeakMap()

/** Index parser output once per generation, without caching arbitrary caller maps. */
export class PublicRows extends Map {
  set(key, value) {
    indexes.delete(this)
    factlessIds.get(this)?.delete(key)
    return super.set(key, value)
  }

  delete(key) {
    indexes.delete(this)
    factlessIds.get(this)?.delete(key)
    return super.delete(key)
  }

  clear() {
    indexes.delete(this)
    factlessIds.delete(this)
    super.clear()
  }
}

export function firstFact(out, id, fact, name) {
  if (id === undefined || out.has(id)) return
  if (fact !== undefined) {
    out.set(id, fact)
    return
  }
  // An advertised identity can veto a seemingly unique alias even when it
  // declares no capabilities. Don't count it as an ingested fact.
  let ids = factlessIds.get(out)
  if (ids === undefined) factlessIds.set(out, ids = new Map())
  if (!ids.has(id)) ids.set(id, name)
  else if (ids.get(id) !== name) ids.set(id, undefined)
  indexes.delete(out)
}

// Catalog route IDs remain distinct for exact matches. A models.dev gateway
// may advertise a canonical upstream ID; use that link for search only when
// its own canonical/native row is present. Never merge the gateway's settings
// into that row. Arbitrary Hub owner names are not rebranded by display text.
export function publicIndex(rows) {
  const existing = indexes.get(rows)
  if (existing !== undefined) return existing
  const folded = new Map()
  const lookups = new Map()
  const qualifiedLeaves = new Map()
  const add = (index, key, id) => {
    if (!key) return
    let ids = index.get(key)
    if (ids === undefined) index.set(key, ids = new Set())
    ids.add(id)
  }
  function indexSpelling(id, spelling, weight) {
    if (!nonEmpty(spelling)) return
    const { strict, spelling: normalized, stripped } = publicModelSearchKeyTiers(spelling)
    const addKey = (key, rank) => {
      if (!key) return
      let candidates = lookups.get(key)
      if (!candidates) lookups.set(key, candidates = new Map())
      candidates.set(id, Math.min(candidates.get(id) ?? Infinity, rank + weight))
    }
    addKey(strict, 0)
    addKey(normalized, 1)
    stripped.forEach((key, index) => addKey(key, 4 + index))
  }
  function addIdentity(id, displayName, fact) {
    if (typeof id !== 'string' || exactModelIdentity(id) !== id) return
    const { namespace, name } = modelIdParts(id)
    add(folded, id.toLowerCase(), id)
    const canonical = fact?.canonicalModelId
    if (canonical && canonical !== id && validIndexedFact(canonical, rows.get(canonical))) return
    // When a rolling OpenRouter slug has an exact live sibling, the batch or
    // free variant is still exact-addressable but is not a second dated alias.
    const slug = fact?.canonicalSlug
    const base = id.replace(/:(?:batch|free|fast)$/i, '')
    const baseFact = rows.get(base)
    if (namespace) add(qualifiedLeaves, name, id)
    indexSpelling(id, id, 0)
    const display = nonEmpty(displayName)?.replace(/^[a-z][a-z0-9 .-]{0,28}:\s+/i, '')
    const displayScope = display && modelIdParts(display).namespace
    if (!displayScope || publicModelSearchVendor(display) === publicModelSearchVendor(id)) indexSpelling(id, display, 2)
    if (slug && publicModelSearchVendor(slug) === publicModelSearchVendor(id) && (base === id || baseFact?.canonicalSlug !== slug)) {
      indexSpelling(id, slug, 0)
    }
  }
  for (const [id, fact] of rows) if (validIndexedFact(id, fact)) addIdentity(id, fact.name, fact)
  for (const [id, name] of factlessIds.get(rows) ?? []) addIdentity(id, name)
  const result = { folded, lookups, qualifiedLeaves }
  if (rows instanceof PublicRows) indexes.set(rows, result)
  return result
}
