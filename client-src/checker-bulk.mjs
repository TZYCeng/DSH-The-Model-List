import { useSource } from './hooks.mjs'
import { BulkPreview, useBulkDialog } from './checker-preview.mjs'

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
        pending && row.contextWindow ? t('bulk.plannedContext', { value: row.contextWindow }) : null,
        pending && row.disableReasoning ? t('bulk.disableReasoning') : null,
        written && row.writtenContextWindow ? t('bulk.writtenContext', { value: row.writtenContextWindow }) : null,
        written && row.writtenDisableReasoning ? t('bulk.disabledReasoning') : null,
        row.contextReason && row.contextReason !== row.reason ? t('bulk.contextReason', { reason: reasonText(row.contextReason, t) }) : null,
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

const hasOptions = value => typeof value?.preview === 'boolean' && typeof value?.overwrite === 'boolean'
const reviewId = value => typeof value?.previewId === 'string' && value.previewId ? value.previewId : null

// VerifyPanel checks this policy at render and again at dispatch. The ordinary
// write-back path cannot participate in either review or full replacement.
export function bulkPolicy(state, advertised) {
  const value = state?.snapshot
  const enabled = value?.enabled === true
  const overwrite = enabled && value.overwrite === true
  const preview = enabled && value.preview === true
  const protectedMode = overwrite || preview
  const review = Boolean(reviewId(value))
  const unknown = Boolean(state?.mayBeEnabled || ((advertised || value?.enabled) && (state?.status !== 'ready' || !value)))
  return { enabled, overwrite, preview, protectedMode, review, blocked: Boolean(state?.pending || unknown || review || value?.running) }
}

export function BulkEffortsControl({ api, t, canEnable, fullScan = false, busy = false, active = true }) {
  const state = useSource(api)
  const [error, setError] = React.useState(null)
  const [submitting, setSubmitting] = React.useState(null)
  const [confirm, setConfirm] = React.useState(null)
  const [later, setLater] = React.useState(null)
  const [options, setOptions] = React.useState(null)
  const action = React.useRef(null)
  const hint = React.useId()
  const modeHint = React.useId()
  const value = state.snapshot, enabled = value?.enabled === true
  const mayBeEnabled = state.mayBeEnabled === true && !enabled
  React.useEffect(() => () => { action.current = null }, [api])
  const epoch = state.epoch
  const modern = hasOptions(value)
  const previewId = reviewId(value)
  const ticket = previewId && JSON.stringify([epoch, previewId])
  const draft = options?.epoch === epoch ? options : null
  const preview = modern && (enabled ? value.preview : draft?.preview ?? value.preview)
  const overwrite = modern && (enabled ? value.overwrite : fullScan && draft?.overwrite === true)
  // A full scan is one-shot. Never re-arm a previously staged replacement when
  // the user changes mode or starts a different verification.
  React.useEffect(() => {
    if (!fullScan || enabled) setOptions(old => old?.overwrite ? { ...old, overwrite: false } : old)
  }, [fullScan, enabled])
  const pending = Boolean((submitting && submitting.epoch === epoch) || state.pending)
  // Keep stop reachable even when the catalog or a status refresh failed.
  const locked = pending || !value || (!enabled && (!canEnable || busy || mayBeEnabled || value.running || state.status !== 'ready'))
  const confirming = Boolean(active && confirm && confirm.epoch === epoch && !locked && !enabled && !previewId &&
    confirm.preview === preview && confirm.overwrite === overwrite && confirm.modern === modern)
  React.useEffect(() => {
    if (confirm && !confirming) setConfirm(null)
  }, [confirm, confirming])
  const { dialog, heading, titleId, descriptionId } = useBulkDialog(confirming)
  const send = async (kind, rows) => {
    const current = api.getSnapshot()
    if (!active || current.epoch !== epoch || (action.current && action.current.epoch === epoch) || current.pending) return
    if (kind === 'enable' && (!confirming || current.status !== 'ready' || current.snapshot?.enabled !== false ||
        current.snapshot.running || current.mayBeEnabled || hasOptions(current.snapshot) !== modern || reviewId(current.snapshot))) return
    if (kind === 'disable' && current.snapshot?.enabled !== true && !current.mayBeEnabled) return
    if (kind === 'apply' || kind === 'cancel') {
      if (!previewId || reviewId(current.snapshot) !== previewId || current.status !== 'ready' || current.snapshot.running ||
          !current.snapshot.enabled || (kind === 'apply' && !rows?.length)) return
    }
    const marker = { epoch }; action.current = marker
    setConfirm(null); setError(null); setSubmitting(marker)
    try {
      if (kind === 'enable') {
        if (modern) await api.enable({ preview, overwrite })
        else await api.enable()
      } else if (kind === 'disable') await api.disable()
      else if (kind === 'apply') await api.applyPreview({ previewId, rows })
      else if (kind === 'cancel') await api.cancelPreview({ previewId })
    } catch (e) {
      if (action.current === marker && api.getSnapshot().epoch === epoch) {
        setError({ epoch, message: t('bulk.actionError', { message: failText(e) }) })
        // A timed-out POST may have taken effect. Read status without repeating the write.
        if (ticket) setLater(ticket)
        void api.load()
      }
    } finally {
      if (action.current === marker) { action.current = null; setSubmitting(null) }
    }
  }
  const ownError = error?.epoch === epoch ? error.message : null
  const counts = value?.counts
  const unverified = value?.rows?.filter(unverifiedWrite).length ?? 0
  const toggle = (key, checked, disabled, describe, click) => h('button', {
    type: 'button', role: 'switch', className: 'mvp_bulkToggle', 'aria-checked': checked,
    'aria-describedby': describe, 'aria-disabled': disabled,
    onClick: () => { if (!disabled && active && api.getSnapshot().epoch === epoch) click() },
  }, h('span', { className: 'mvp_switch', 'aria-hidden': true, 'aria-checked': checked }, h('span', { className: 'mvp_thumb' })),
  h('span', { className: 'mvp_applyTitle' }, t(key)))
  const canReview = state.status === 'ready' && enabled && !value.running
  const change = patch => setOptions({ epoch, preview, overwrite, ...patch })
  const reviewOpen = Boolean(active && ticket && later !== ticket && canReview)
  return h('section', { className: 'mvp_bulkSection', 'aria-label': t('bulk.title') },
    h('div', { className: 'mvp_applyRow' },
      value && !mayBeEnabled ? toggle('bulk.title', enabled, locked, hint, () => {
        if (enabled) void send('disable')
        else setConfirm({ epoch, preview, overwrite, modern })
      }) : h('span', { className: 'mvp_applyTitle' }, t('bulk.title')),
      modern && !mayBeEnabled ? toggle('bulk.preview', preview, locked || enabled, modeHint, () => change({ preview: !preview })) : null,
      modern && !mayBeEnabled ? toggle('bulk.overwrite', overwrite, locked || enabled || !fullScan, modeHint, () => change({ overwrite: !overwrite })) : null),
    h('div', { id: hint, className: 'mvp_applyHint', role: 'status' }, t(pending ? 'bulk.submitting' : state.error || mayBeEnabled ? 'bulk.unconfirmed' :
      !value ? 'bulk.unknown' : enabled ? overwrite ? 'bulk.waitFull' : preview ? 'bulk.reviewOn' : 'bulk.onHint' :
      value.running ? 'bulk.draining' : !canEnable ? 'bulk.unavailable' : busy ? 'bulk.busy' : 'bulk.offHint')),
    modern && !mayBeEnabled ? h('div', { className: 'mvp_applyHint', id: modeHint },
      t(enabled ? 'bulk.modeLocked' : !fullScan ? 'bulk.fullRequired' : overwrite ? 'bulk.replaceHint' : 'bulk.modeHint')) : null,
    confirming ? h('dialog', { ref: dialog, className: 'mvp_dialog mvp_bulkConfirm', 'aria-labelledby': titleId, 'aria-describedby': descriptionId,
      onCancel: event => { event.preventDefault(); setConfirm(null) } },
      h('h3', { className: 'mvp_dialogTitle', id: titleId, tabIndex: -1, ref: heading }, t('bulk.confirmTitle')),
      h('div', { id: descriptionId },
        h('p', null, t('bulk.disclaimer')),
        h('p', null, t(modern ? 'bulk.scope' : 'bulk.legacyScope')),
        h('p', null, t('bulk.safeguards')),
        overwrite ? h('p', { className: 'mvp_banner mvp_banner--warn' }, t('bulk.replaceWarning')) : null,
        h('p', { className: 'mvp_bulkSummary' }, t(overwrite ? preview ? 'bulk.confirmReplacePreview' : 'bulk.confirmReplaceAuto' :
          preview ? 'bulk.confirmPreview' : 'bulk.confirmAuto'))),
      h('div', { className: 'mvp_editorActions' },
        h('button', { type: 'button', className: 'mvp_button', onClick: () => setConfirm(null) }, t('override.cancel')),
        h('button', { type: 'button', className: 'mvp_button mvp_button--accent', onClick: () => void send('enable') }, t('bulk.confirmEnable')))) : null,
    ticket ? h(BulkPreview, { key: ticket, t, rows: value.rows, overwrite, pending, visible: reviewOpen,
      onCancel: () => void send('cancel'), onLater: () => setLater(ticket), onApply: rows => void send('apply', rows) }) : null,
    ticket && !reviewOpen ? h('button', { type: 'button', className: 'mvp_button mvp_button--accent', disabled: pending || !canReview,
      onClick: () => setLater(null) }, t('bulk.reviewTitle')) : null,
    mayBeEnabled ? h('button', { type: 'button', className: 'mvp_button', disabled: pending, onClick: () => void send('disable') }, t('bulk.stop')) : null,
    state.lostReply ? h('div', { className: 'mvp_banner mvp_banner--warn', role: 'alert' }, t('bulk.previousHost'), ' ',
      h('button', { type: 'button', className: 'mvp_button mvp_button--quiet', onClick: api.clearLostReply }, t('bulk.dismiss'))) : null,
    ownError || state.error ? h('div', { className: 'mvp_checkerNote mvp_checkerNote--warn', role: 'alert' },
      ownError ?? t('bulk.readError', { message: state.error }), ' ',
      h('button', { className: 'mvp_button mvp_button--quiet', type: 'button', disabled: pending || state.refreshing,
        onClick: () => { setError(null); void api.load() } }, t('bulk.retry'))) : null,
    enabled && value.running ? h('div', { className: 'mvp_checkerNote', role: 'status' }, t('bulk.running')) : null,
    counts && (value.rows?.length || outcomes.some(k => counts[k] > 0)) ? h('div', null,
      h('div', { className: 'mvp_checkerProgressText', role: 'status' }, unverified ? t('bulk.receiptUnverified',
        { ...counts, failed: counts.failed - unverified, unverified }) : t('bulk.receipt', counts)),
      unverified ? h('div', { className: 'mvp_checkerOptionNote', role: 'status' }, t('bulk.verifyManually')) : null,
      h(BulkRows, { key: state.epoch, rows: value.rows, t })) : null,
  )
}
