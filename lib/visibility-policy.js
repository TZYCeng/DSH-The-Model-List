import { readPreferences } from '../client-src/selection-preferences.mjs'

// Only the projection can use a previous read. Never issue a write or a
// revision acknowledgement from cached state. State belongs to one mount.
export function readVisibility(settings, namespace, state) {
  const rows = settings?.describe?.({ redactSecrets: true })?.filter(row => row.ns === namespace)
  const row = rows?.length === 1 ? rows[0] : undefined
  if (!Array.isArray(row?.value?.hidden) || !row.value.hidden.every(k => typeof k === 'string') ||
      !Number.isSafeInteger(row.revision) || row.revision < 0) return null
  const hidden = [...row.value.hidden]
  const preferences = readPreferences(row.value.pickerPreferences)
  if (state) state.last = { hidden, preferences }
  return { revision: row.revision, preferences, hidden, writable: typeof settings.mutate === 'function' }
}
