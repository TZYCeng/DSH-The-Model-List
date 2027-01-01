// Only the selected rows are hidden. Keep them mounted while the picker,
// settings, save controls and receipts remain available outside the target.
export function disclosure(expanded, bodyId, setExpanded) {
  return {
    toggle: {
      type: 'button', 'aria-controls': bodyId, 'aria-expanded': expanded,
      onClick: () => setExpanded(previous => !previous),
    },
    label: expanded ? 'subagent.collapse' : 'subagent.expand',
    body: { id: bodyId, hidden: !expanded },
  }
}

// Membership changes and text edits are independent. Only an explicit empty
// string clears a note; undefined means keep the current (possibly empty) draft.
export function editDraftRow(rows, key, route, original, before, nativeRevision, selected, text) {
  const description = text ?? rows.get(key)?.description ?? before
  const wasSelected = Boolean(original)
  if (wasSelected === selected && description === before) rows.delete(key)
  else rows.set(key, { ...route, before, wasSelected, selected, description, nativeRevision })
}

export function catalogGuard(catalog, patch) {
  const blockAdd = catalog?.stale === true
  return { blockAdd, blockSave: blockAdd && Boolean(patch.add?.length) }
}

export function confirmedSaveKey(conflicts) {
  return conflicts.size ? 'subagent.savedWithConflicts' : 'subagent.saved'
}

export function saveReceipt(pending, notice) {
  const key = pending ? 'subagent.saving' : notice
  if (!key) return null
  const role = pending || key === 'subagent.saved' ? 'status' : 'alert'
  return { key, role }
}
