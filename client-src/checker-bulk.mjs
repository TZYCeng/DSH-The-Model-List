import { useSource } from './hooks.mjs'

const React = require('react')
const h = React.createElement
const outcomes = ['pending', 'written', 'skipped', 'failed']
const PAGE = 40
const failText = (e) => String(e?.message ?? e)
const unverifiedWrite = (row) => row.status === 'failed' && (row.outcomeUnknown === true || row.reason === 'settings-unverified')

function reasonText(code, t) {
  if (!code) return ''
  const key = 'bulk.reason.' + code
  const own = t(key)
  if (own !== key) return own
  const shared = 'override.reason.' + code
  const other = t(shared)
  return other !== shared ? other : t('bulk.reason.other', { code: String(code) })
}

function labels(values, key, param, t, prefix) {
  if (!Array.isArray(values)) return null
  const names = values.filter(value => typeof value === 'string' && value).map(value => {
    if (!prefix) return value
    const translation = t(prefix + value)
    return translation === prefix + value ? value : translation
  })
  return names.length ? t(key, { [param]: names.join(' / ') }) : null
}

/** Keep per-route receipts inspectable without mounting every row at once. */
export function BulkRows({ rows, t }) {
  const [limit, setLimit] = React.useState(PAGE)
  const [open, setOpen] = React.useState(false)
  if (!Array.isArray(rows) || !rows.length) return null
  const label = t('bulk.receiptList', { count: rows.length })
  return h('details', { className: 'mvp_checkerDetails mvp_bulkItems', open,
    onToggle: (event) => setOpen(event.currentTarget.open) },
    h('summary', null, label),
    open ? h('ol', { tabIndex: 0, 'aria-label': label }, rows.slice(0, limit).map((row) => {
      const unknown = unverifiedWrite(row)
      const written = row.status === 'written', pending = row.status === 'pending'
      const detail = [t('bulk.status.' + (unknown ? 'unverified' : outcomes.includes(row.status) ? row.status : 'unknown')),
        unknown ? t(row.reason === 'settings-unverified' ? 'bulk.reason.settings-unverified' : 'bulk.reason.dispatch-unconfirmed') : reasonText(row.reason, t),
        labels(row.efforts, 'bulk.levels', 'levels', t),
        pending ? labels(row.additions, 'bulk.toFill', 'levels', t) : null,
        pending ? labels(row.input, 'bulk.plannedInput', 'input', t, 'modality.') : null,
        written ? labels(row.writtenFields, 'bulk.writtenFields', 'fields', t, 'override.field.') : null,
        written ? labels(row.writtenEfforts, 'bulk.writtenLevels', 'levels', t) : null,
        written ? labels(row.writtenInput, 'bulk.writtenInput', 'input', t, 'modality.') : null,
        labels(row.unresolvedEfforts, 'bulk.unresolved', 'levels', t),
        row.inputReason && row.inputReason !== row.reason ? t('bulk.inputReason', { reason: reasonText(row.inputReason, t) }) : null,
        row.effortReason && row.effortReason !== row.reason ? t('bulk.effortReason', { reason: reasonText(row.effortReason, t) }) : null,
        typeof row.source === 'string' && row.source ? t('bulk.source', { source: row.source }) : null,
        row.alias === true && typeof row.matchedId === 'string' && row.matchedId ? t('bulk.aliasMatch', { id: row.matchedId }) : null]
      return h('li', { key: JSON.stringify([row.provider, row.model]) },
        h('div', { className: 'mvp_bulkKey' }, t('bulk.provider', { id: row.provider }), ' · ', t('bulk.model', { id: row.model })),
        h('div', { className: 'mvp_bulkMeta' }, detail.filter(Boolean).join(' · ')))
    })) : null,
    open && limit < rows.length ? h('div', null,
      h('span', null, t('bulk.listPosition', { shown: limit, total: rows.length })), ' ',
      h('button', { type: 'button', className: 'mvp_button', onClick: () => setLimit(limit + PAGE) },
        t('bulk.listMore', { count: Math.min(PAGE, rows.length - limit) }))) : null,
  )
}

export function BulkEffortsControl({ api, t, canEnable }) {
  const state = useSource(api)
  const [error, setError] = React.useState(null)
  const [submitting, setSubmitting] = React.useState(null)
  const action = React.useRef(null)
  const hint = React.useId()
  const value = state.snapshot, enabled = value?.enabled === true
  const mayBeEnabled = state.mayBeEnabled === true && !enabled
  React.useEffect(() => () => { action.current = null }, [api])

  const epoch = state.epoch
  const send = async (kind) => {
    const current = api.getSnapshot()
    if (current.epoch !== epoch || action.current?.epoch === epoch || current.pending) return
    if (kind === 'enable' && (!canEnable || current.status !== 'ready' || current.snapshot?.enabled !== false ||
        current.snapshot.running || current.mayBeEnabled)) return
    if (kind === 'disable' && current.snapshot?.enabled !== true && !current.mayBeEnabled) return
    const marker = { epoch }; action.current = marker
    setError(null); setSubmitting(marker)
    try { if (kind === 'enable') await api.enable(); else await api.disable() } catch (e) {
      if (action.current === marker && api.getSnapshot().epoch === epoch) {
        setError({ epoch, message: t('bulk.actionError', { message: failText(e) }) })
        // A timed-out POST may have taken effect. Read status without repeating the write.
        void api.load()
      }
    } finally {
      if (action.current === marker) { action.current = null; setSubmitting(null) }
    }
  }
  // Keep stop reachable if the catalog or a status refresh failed.
  const pending = Boolean(submitting?.epoch === state.epoch || state.pending)
  const locked = pending || !value || (!enabled && (!canEnable || mayBeEnabled || value.running || state.status !== 'ready'))
  const ownError = error?.epoch === state.epoch ? error.message : null
  const counts = value?.counts
  const unverified = value?.rows?.filter(unverifiedWrite).length ?? 0
  return h('section', { className: 'mvp_bulkSection', 'aria-label': t('bulk.title') },
    h('div', { className: 'mvp_applyRow' },
      value && !mayBeEnabled ? h('button', { type: 'button', role: 'switch', className: 'mvp_bulkToggle', 'aria-checked': enabled,
        'aria-describedby': hint, 'aria-disabled': locked, onClick: () => {
          if (!locked) void send(enabled ? 'disable' : 'enable')
        } }, h('span', { className: 'mvp_switch', 'aria-hidden': true, 'aria-checked': enabled }, h('span', { className: 'mvp_thumb' })),
        h('span', { className: 'mvp_applyTitle' }, t('bulk.title'))) : h('span', { className: 'mvp_applyTitle' }, t('bulk.title')),
      h('span', { className: 'mvp_applyHint', id: hint, role: 'status' }, t(pending ? 'bulk.submitting' : state.error || mayBeEnabled ? 'bulk.unconfirmed' :
        !value ? 'bulk.unknown' : enabled ? 'bulk.onHint' : value.running ? 'bulk.draining' : !canEnable ? 'bulk.unavailable' : 'bulk.offHint'))),
    mayBeEnabled ? h('button', { type: 'button', className: 'mvp_button', disabled: pending, onClick: () => void send('disable') }, t('bulk.stop')) : null,
    state.lostReply ? h('div', { className: 'mvp_banner mvp_banner--warn', role: 'alert' }, t('bulk.previousHost'), ' ',
      h('button', { type: 'button', className: 'mvp_button mvp_button--quiet', onClick: api.clearLostReply }, t('bulk.dismiss'))) : null,
    ownError || state.error ? h('div', { className: 'mvp_checkerNote mvp_checkerNote--warn', role: 'alert' },
      ownError ?? t('bulk.readError', { message: state.error }), ' ',
      h('button', { className: 'mvp_button mvp_button--quiet', type: 'button', disabled: pending || state.refreshing,
        onClick: () => { setError(null); void api.load() } }, t('bulk.retry'))) : null,
    enabled && value.running ? h('div', { className: 'mvp_checkerNote', role: 'status' }, t('bulk.running')) : null,
    counts && (enabled || value.rows?.length || outcomes.some(k => counts[k] > 0)) ? h('div', null,
      h('div', { className: 'mvp_checkerProgressText', role: 'status' }, unverified ? t('bulk.receiptUnverified',
        { ...counts, failed: counts.failed - unverified, unverified }) : t('bulk.receipt', counts)),
      unverified ? h('div', { className: 'mvp_checkerOptionNote', role: 'status' }, t('bulk.verifyManually')) : null,
      h(BulkRows, { key: state.epoch, rows: value.rows, t })) : null,
  )
}
