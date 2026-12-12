/**
 * Pure helpers that never touch React or the DOM, so `node --test` can call
 * them directly.
 *
 * @module client-src/pure
 */

import { bucketOf, keyOf, kindOf } from './format.mjs'
import { modelFamily } from './model-family.mjs'

// Same decimal K and M units as formatContext. Each known size has exactly one
// bucket: lower bound inclusive, upper bound exclusive. Zero is not a window.
const contextBounds = [[128_000, 'below128k'], [256_000, '128k'], [512_000, '256k'], [1_000_000, '512k']]
export const CONTEXT_RANGES = ['any', ...contextBounds.map(([, key]) => key), '1m', 'unknown']

export function contextRangeOf(tokens) {
  if (!Number.isFinite(tokens) || tokens <= 0) return 'unknown'
  for (const [upper, key] of contextBounds) if (tokens < upper) return key
  return '1m'
}

/** The index knows implicit defaults; the Set fallback supports legacy filter callers. */
export function modelIsHidden(hidden, group, model) {
  return hidden?.hasRoute?.(group.id, model.id, model.kind, model.name) ?? hidden?.has?.(keyOf(group.id, model.id)) ?? false
}

/** Number of one bucket's token sum, guarding partial buckets. */
export function bucketTotalOf(buckets) {
  if (!Array.isArray(buckets)) return 0
  return buckets.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0)
}

/** 1234567 → "1.2M"; 4096 → "4.1K"; 0/undefined → "0". */
export function formatTokens(value) {
  const tokens = Number.isFinite(value) ? value : 0
  if (tokens >= 1_000_000) {
    const millions = Math.round((tokens / 100_000)) / 10
    return Number.isInteger(millions) ? `${millions}M` : millions.toFixed(1) + 'M'
  }
  if (tokens >= 1_000) {
    const thousands = Math.round(tokens / 100) / 10
    return Number.isInteger(thousands) ? `${thousands}K` : thousands.toFixed(1) + 'K'
  }
  return String(tokens)
}

/**
 * Apply the section's filters to one catalog.
 *
 * Mirrors the settings page exactly; the composer filter is a separate,
 * simpler pass (visibility only). Output keeps the groups in order with only
 * models matching all active filters.
 */
export function computeFilteredGroups(groups, {
  filter = 'all', query = '', multimodalOnly = false, reasoningOnly = false, minContext = 0,
  visibility = 'all', hidden, family = '', contextRange = 'any',
} = {}) {
  const normalized = String(query ?? '').trim().toLowerCase()
  const filtered = []
  for (const group of groups ?? []) {
    const models = []
    for (const model of group.models ?? []) {
      if (visibility === 'enabled' || visibility === 'disabled') {
        if (modelIsHidden(hidden, group, model) !== (visibility === 'disabled')) continue
      }
      if (family && family !== 'all' && modelFamily(model.id, model.name) !== family) continue
      if (contextRange !== 'any' && contextRangeOf(model.contextWindow) !== contextRange) continue
      if (filter !== 'all' && bucket(model) !== filter) continue
      if (normalized !== '') {
        const name = String(model.name ?? '').toLowerCase()
        const id = String(model.id ?? '').toLowerCase()
        if (!name.includes(normalized) && !id.includes(normalized)) continue
      }
      if (multimodalOnly && !(Array.isArray(model.inputModalities) && model.inputModalities.includes('image'))) {
        continue
      }
      if (reasoningOnly && model.reasoningSupported !== true && !(model.requestReasoning?.efforts?.length > 0)) continue
      if (minContext > 0 && !(Number.isFinite(model.contextWindow) && model.contextWindow >= minContext)) {
        continue
      }
      models.push(model)
    }
    if (models.length > 0) filtered.push({ ...group, models })
  }
  return filtered
}

function bucket(model) {
  // One implementation lives in `format.mjs` as `bucketOf`; duplicating the
  // logic here would let the filter and its counts drift apart.
  return bucketOf(kindOf(model))
}

/** Counts per kind bucket for the whole list. */
export function countKinds(models) {
  const counts = { chat: 0, image: 0, video: 0, audio: 0, embedding: 0, decision: 0, other: 0 }
  for (const model of models ?? []) counts[bucket(model)] += 1
  return counts
}

/** Trust the enriched Host's task classification. Do not guess from names (a vision-chat model can contain “image”). */
export function checkerModelsOf(group) {
  return group?.verificationExcluded !== true && Array.isArray(group?.models) ? group.models.filter((model) =>
    typeof model?.id === 'string' && model.id.trim() !== '' && kindOf(model) === 'chat') : []
}

export function checkerRoutesOf(groups) {
  return (Array.isArray(groups) ? groups : []).filter((group) =>
    typeof group?.id === 'string' && group.id.trim() !== '' && checkerModelsOf(group).length > 0)
    .map((group) => ({ id: group.id, name: group.name ?? group.id }))
}

/** Listing deduplicates exact IDs across providers and excludes the chosen checker ID on every route. */
export function checkerScopeOf(groups, excludedModel) {
  const routes = Array.isArray(groups) ? groups.filter(group => group?.verificationExcluded !== true) : []
  const ids = new Set()
  for (const route of routes) for (const model of Array.isArray(route?.models) ? route.models : []) {
    if (typeof model?.id === 'string' && model.id !== '' && model.id !== excludedModel) ids.add(model.id)
  }
  return { routes: routes.length, ids: ids.size }
}

/**
 * Compact label + tooltip for one provider probe diagnostic.
 * @returns `{ label, title, failed? }` or null; `failed` marks a route the page
 *   should warn about instead of quietly annotating.
 */
export function probeOf(state, group, t) {
  const list = Array.isArray(state.providers) ? state.providers : []
  const diagnostic = list.find((item) => item && item.id === group.id)
  if (diagnostic === undefined) return null
  const details = [
    diagnostic.host ? 'host: ' + diagnostic.host : null,
    diagnostic.status ? 'status: ' + diagnostic.status : null,
    diagnostic.models ? 'models: ' + diagnostic.models : null,
    diagnostic.capabilities ? 'capabilities: ' + diagnostic.capabilities : null,
    diagnostic.message ? 'message: ' + diagnostic.message : null,
    diagnostic.pricing && diagnostic.pricing !== 'skipped' ? 'pricing: ' + diagnostic.pricing : null,
  ]
    .filter(Boolean)
    .join('\n')
  if (diagnostic.status === 'ok') {
    return {
      label:
        Number(diagnostic.capabilities) > 0
          ? t('group.probeOk', {
              models: diagnostic.models ?? 0,
              caps: diagnostic.capabilities,
            })
          : t('group.probeNoCaps', { models: diagnostic.models ?? 0 }),
      title: details,
    }
  }
  // The listing failed but the pricing endpoint still enumerated the route.
  if (diagnostic.status === 'partial') {
    return {
      label: t('group.probePartial', { models: diagnostic.models ?? 0 }),
      title: details,
    }
  }
  if (diagnostic.status === 'failed' || diagnostic.status === 'unauthorized') {
    return {
      label: t('group.probeFailed'),
      title: details,
      failed: true,
    }
  }
  return { label: t('group.probeSkipped'), title: details }
}
