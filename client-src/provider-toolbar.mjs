// Only the Host knows which configured providers are safe to update. Never
// derive targets from the filtered model list (or from a previous Host).
export function providerChoices(providers) {
  const byId = new Map(), names = new Set(), duplicates = new Set()
  for (const row of Array.isArray(providers) ? providers : []) {
    if (typeof row?.id !== 'string' || !row.id.trim() || byId.has(row.id)) continue
    const name = (typeof row.name === 'string' && row.name.trim()) || row.id
    if (names.has(name)) duplicates.add(name)
    names.add(name)
    byId.set(row.id, name)
  }
  return Array.from(byId, ([id, name]) => ({ id, name: duplicates.has(name) ? `${name} (${id})` : name }))
}

// Freeze the selected IDs when the user clicks. A missing selection must never
// silently widen a single-provider update to an all-provider update.
export async function syncSelection(catalog, epoch, choices, selected, signal, onProgress) {
  const targets = choices.filter(item => !selected || item.id === selected)
  const current = () => !signal.aborted && catalog.getSnapshot().epoch === epoch
  const result = { total: targets.length, added: 0, removed: 0, failed: [] }
  if (!targets.length) return null
  for (const [done, target] of targets.entries()) {
    if (!current()) return null
    onProgress({ done, total: targets.length, name: target.name })
    try {
      const update = await catalog.syncProvider(target.id, signal)
      if (![update?.added, update?.removed].every(count => Number.isSafeInteger(count) && count >= 0)) throw new Error('Invalid sync result')
      result.added += update.added
      result.removed += update.removed
    } catch {
      // A failed provider does not affect the rest. Never display raw errors.
      result.failed.push(target.name)
    }
  }
  if (!current()) return null
  onProgress({ done: targets.length, total: targets.length })
  try { await catalog.afterChange({ fresh: false }) } catch { result.refreshFailed = true }
  return current() ? result : null
}

export function ProviderToolbar({ React, SettingsConfirm, t, catalog, state, active, blocked, draft, onBusy }) {
  const h = React.createElement
  const [selected, select] = React.useState('')
  const [batch, setBatch] = React.useState(null)
  const [progress, setProgress] = React.useState(null)
  const [result, setResult] = React.useState(null)
  const job = React.useRef(null)
  const hintId = React.useId()
  React.useEffect(() => () => { job.current?.abort() }, [])
  const choices = React.useMemo(() => providerChoices(state.syncProviders), [state.syncProviders])
  const unavailable = state.status !== 'ready' || state.source !== 'host' || !Array.isArray(state.syncProviders)
  // A failed read cannot tell us the selected provider has disappeared.
  const missing = !unavailable && selected !== '' && !choices.some(item => item.id === selected)
  const changed = batch && (batch.length !== choices.length || batch.some(({ id, name }, i) => id !== choices[i].id || name !== choices[i].name))
  const disabled = !!(blocked || draft || progress || unavailable || state.pending || !choices.length || missing)
  const start = async () => {
    if (!active || disabled || changed || job.current) return
    if (!selected && !batch) { setBatch(choices); return }
    setBatch(null)
    const controller = new AbortController()
    job.current = controller
    onBusy(true)
    setResult(null)
    try {
      const report = await syncSelection(catalog, state.epoch, batch ?? choices, selected, controller.signal, setProgress)
      if (report) setResult(report)
    } finally {
      if (!controller.signal.aborted) {
        job.current = null
        onBusy(false)
        setProgress(null)
      }
    }
  }
  const label = selected ? 'sync.one' : 'sync.all'
  const failed = result?.failed.length
  const hint = state.status === 'loading' || state.status === 'idle' ? 'page.loading'
    : unavailable ? 'sync.unavailable' : missing ? 'sync.missing' : !choices.length ? 'sync.empty'
      : draft ? 'sync.draft' : !progress && (blocked || state.pending) ? 'sync.wait' : 'sync.hint'
  return h('div', { className: 'mvp_providerToolbar', role: 'group', 'aria-label': t('sync.scope') },
    active && batch && h(SettingsConfirm, {
      title: t('sync.confirmTitle', { count: batch.length }), description: t('sync.confirmBody'),
      confirmLabel: t('sync.confirmAction'), cancelLabel: t('page.cancel'), disabled,
      changed: changed ? t('sync.changed') : null, onCancel: () => setBatch(null), onConfirm: start,
    }, h('ul', { className: 'mvp_targetList' }, batch.map(item => h('li', { key: item.id }, item.name)))),
    h('div', { className: 'mvp_syncControls' },
      h('label', null, t('sync.provider'),
        h('select', { className: 'mvp_contextSelect', value: unavailable ? '' : selected,
          disabled: unavailable || !!batch || !!progress || !choices.length,
          'aria-label': t('sync.scope'), 'aria-describedby': hintId,
          onChange: event => { select(event.target.value); setResult(null) } },
          h('option', { value: '' }, unavailable ? '—' : t('sync.every', { count: choices.length })),
          missing && h('option', { value: selected, disabled: true }, t('sync.missing')),
          !unavailable && choices.map(({ id, name }) => h('option', { key: id, value: id }, name)))),
      h('button', { type: 'button', className: 'mvp_button mvp_button--accent', 'aria-describedby': hintId,
        disabled, onClick: start }, t(progress ? 'sync.busy' : label)),
      h('span', { id: hintId, className: 'mvp_syncHint' }, t(hint))),
    progress && h('div', { className: 'mvp_syncFeedback', role: 'status' },
      h('progress', { max: progress.total, value: progress.total > 1 && progress.name ? progress.done : undefined, 'aria-label': t('sync.busy') }),
      progress.name ? t('sync.progress', { ...progress, index: progress.done + 1 }) : t('page.refreshing')),
    result && h('div', { className: 'mvp_syncFeedback', role: failed || result.refreshFailed ? 'alert' : 'status' },
      t('sync.done', { success: result.total - failed, total: result.total, added: result.added, removed: result.removed }),
      failed ? t('sync.failed', { names: result.failed.join(' · ') }) : null,
      result.refreshFailed && t('sync.refreshFailed'),
      h('button', { type: 'button', className: 'mvp_button mvp_button--quiet', onClick: () => setResult(null) }, t('page.dismissReceipt'))))
}
