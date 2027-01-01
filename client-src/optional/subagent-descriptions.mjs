import { SubagentDescriptions, SUBAGENT_DICT } from '../subagent-view.mjs'
import { SUBAGENT_CSS } from '../subagent-extras.mjs'

const dict = {
  zh: { ...SUBAGENT_DICT.zh,
    'directory.notesUnavailable': '当前宿主未提供子智能体描述。草稿仍保留在本页。',
  },
  en: { ...SUBAGENT_DICT.en,
    'directory.notesUnavailable': 'This Host does not currently offer subagent notes. Drafts are kept on this page.',
  },
}

const emptySnapshot = () => ({ status: 'idle', snapshot: null, error: null, pending: false })
const snapshotOf = (value) => ({ status: 'ready', snapshot: value })

export function createSubagentDescriptionsApi({ request, mirror, failureText, overrideIdentity, timeoutMs }) {
  const initial = emptySnapshot()
  const path = '/subagent-descriptions'
  const isRevision = value => Number.isSafeInteger(value) && value >= 0
  const changed = () => Object.assign(new Error('The subagent settings changed.'), { status: 409 })
  const decode = value => {
    if (typeof value.instance !== 'string' || !value.instance || !isRevision(value.revision) ||
        (value.nativeRevision !== null && !isRevision(value.nativeRevision)) || !Array.isArray(value.routes) ||
        !['writable', 'enabled', 'nativeAvailable', 'nativeEnabled'].every(key => typeof value[key] === 'boolean') ||
        (value.nativeAvailable && (value.nativeRevision === null || value.nativeEnabled && !value.routes.length)) ||
        (!value.nativeAvailable && (value.routes.length || value.nativeEnabled || value.nativeWritable)) ||
        (Object.hasOwn(value, 'nativeWritable') && typeof value.nativeWritable !== 'boolean') ||
        (Object.hasOwn(value, 'injectIntoPrompt') && typeof value.injectIntoPrompt !== 'boolean')) {
      throw new Error('Malformed subagent settings.')
    }
    const retained = value.retained ?? []
    if (!Array.isArray(retained)) throw new Error('Malformed retained notes.')
    const ids = new Set()
    for (const route of [...value.routes, ...retained]) {
      if (typeof route?.provider !== 'string' || !route.provider || typeof route.model !== 'string' || !route.model ||
          typeof route.description !== 'string') throw new Error('Malformed subagent model.')
      const id = overrideIdentity(route.provider, route.model)
      if (ids.has(id)) throw new Error('Duplicate subagent model.')
      ids.add(id)
    }
    return snapshotOf({ ...value, retained })
  }
  const store = mirror({ name: 'subagent-descriptions', initial, timeoutMs,
    warnOnLost: action => action === 'save', read: async signal => decode(await request(path, signal)) })

  return { ...store, async save(patch, displayed) {
    const state = store.getSnapshot()
    const current = state.snapshot
    if (state.epoch !== displayed?.epoch || !current || current.instance !== displayed.snapshot?.instance ||
        current.revision !== displayed.snapshot?.revision || current.nativeRevision !== displayed.snapshot?.nativeRevision) throw changed()
    if (state.status !== 'ready' || state.refreshing || state.pending || !current.writable) throw new Error('Subagent settings are not ready.')
    const { instance, revision: expectedRevision, nativeRevision: expectedNativeRevision } = current
    const id = row => overrideIdentity(row.provider, row.model)
    const changesModels = Boolean(patch.add?.length || patch.remove?.length)
    if (changesModels && !current.nativeWritable) throw changed()
    const selected = new Set(current.routes.map(id))
    for (const row of patch.remove ?? []) if (!selected.delete(id(row))) throw changed()
    for (const row of patch.add ?? []) {
      if (selected.has(id(row))) throw changed()
      selected.add(id(row))
    }
    const order = [...selected]
    const notes = new Map([...current.routes, ...current.retained].filter(row => row.description).map(row => [id(row), row.description]))
    for (const row of patch.edits ?? []) {
      if (row.description) notes.set(id(row), row.description)
      else notes.delete(id(row))
    }
    const payload = { ...patch, instance, expectedRevision, expectedNativeRevision }
    try {
      return await store.mutate('save', signal => request(path, signal, payload), value => {
        const next = decode(value)
        // Require an exact receipt for the whole allowlist, including retained
        // notes. A route-only save may leave the plugin revision unchanged.
        if (value.instance !== instance || value.revision < expectedRevision ||
            (changesModels ? !(value.nativeRevision > expectedNativeRevision) : value.nativeRevision !== expectedNativeRevision) ||
            value.nativeAvailable !== current.nativeAvailable || value.nativeEnabled !== (current.nativeEnabled && selected.size > 0) ||
            value.enabled !== (patch.enabled ?? current.enabled) || value.injectIntoPrompt !== (patch.injectIntoPrompt ?? current.injectIntoPrompt) ||
            value.routes.length !== order.length || value.routes.some((row, index) => id(row) !== order[index]) ||
            next.snapshot.retained.length !== [...notes.keys()].filter(key => !selected.has(key)).length ||
            [...value.routes, ...next.snapshot.retained].some(row => row.description !== (notes.get(id(row)) ?? ''))) {
          throw new Error('Unconfirmed subagent settings receipt.')
        }
        return next
      }, error => ({ ...store.getSnapshot(), status: 'error', error: failureText(error) }))
    } catch (error) {
      if (store.getSnapshot().epoch === state.epoch) {
        void store.invalidate({ reset: error?.code === 'subagent-descriptions/instance' })
      }
      throw error
    }
  } }
}

export function createSettings(services) {
  return { View: SubagentDescriptions, api: createSubagentDescriptionsApi(services), dict, css: SUBAGENT_CSS,
    available: features => !features || features.includes('subagentDescriptions'),
    draftNotice: 'directory.notesUnavailable', refreshOnModels: true, namespace: 'subagent-model-selection-settings' }
}
