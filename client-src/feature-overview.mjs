import { groupFeatures, normalizeFeatureManifest } from './feature-groups.mjs'

const knownNames = new Set([
  'model-catalog', 'official-auxiliary-model', 'response-compat', 'capability-verifier',
  'bulk-efforts', 'subagent-descriptions', 'command-mode',
])
const guideId = 'verification-guide'
const hints = new Map([
  ['dsh-cc-relay', 'relayConflict'], ['relay-status-unknown', 'relayUnknown'],
  ['response-disabled', 'responseDisabled'],
])

export function FeatureOverview({ h, t, features, React, request, active = true }) {
  const label = key => t('features.' + key)
  const [state, setState] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [error, setError] = React.useState(null)
  const [notice, setNotice] = React.useState('')
  const [removing, setRemoving] = React.useState(null)
  const current = React.useRef(null)
  const actionButtons = React.useRef(new Map())
  const restoreAction = React.useRef(null)
  const hintId = React.useId()
  React.useEffect(() => {
    if (!active) restoreAction.current = null
    if (removing || busy || !restoreAction.current) return
    const target = actionButtons.current.get(restoreAction.current)
    restoreAction.current = null
    const doc = target?.ownerDocument
    if (doc && !target.disabled && (!doc.activeElement || doc.activeElement === doc.body)) target.focus()
  }, [removing, busy, active])
  React.useEffect(() => () => {
    current.current?.abort()
    current.current = null
  }, [])
  React.useEffect(() => {
    // Recheck the independent response plugin when returning to this tab.
    // Leaving the tab must not abort a write that may have reached the Host.
    if (active) void run('manage')
    else setRemoving(null)
  }, [active])

  async function run(action, payload) {
    if (current.current) return
    const controller = new AbortController()
    current.current = controller
    setRemoving(null)
    setError(null)
    setNotice('')
    const download = action === 'install' && payload.id === guideId
    setBusy(download ? 'downloading' : payload ? 'saving' : 'loading')
    try {
      const next = await request('/features/' + action, controller.signal, payload)
      if (controller.signal.aborted) return
      if (!Array.isArray(next?.features)) throw new Error('invalid feature manifest')
      setState(next)
      if (payload) setNotice(action === 'install' ? 'installed' : action === 'uninstall' ? 'removed' : 'saved')
    } catch (cause) {
      // The processing entry can be disabled while the settings tab stays open.
      // A conflict is not a successful write: fetch current locks without replaying it.
      if (!controller.signal.aborted && payload && cause?.status === 409) {
        try {
          const next = await request('/features/manage', controller.signal)
          if (!controller.signal.aborted && Array.isArray(next?.features)) setState(next)
        } catch { /* Keep the last confirmed state and show the save error below. */ }
      }
      if (!controller.signal.aborted) setError({
        id: payload?.id, message: download ? 'downloadError' : payload ? 'saveError' : 'loadError',
      })
    } finally {
      if (current.current === controller) current.current = null
      if (!controller.signal.aborted) setBusy('')
    }
  }

  const groups = groupFeatures(state?.features ?? features)
  const running = new Map(normalizeFeatureManifest(features).map(item => [item.id, item.enabled]))
  const models = groups.get('models')
  const verifier = models.find(item => item.id === 'capability-verifier')
  const bulk = models.find(item => item.id === 'bulk-efforts')
  const disabled = Boolean(busy || !state?.writable || (error && !error.id))
  const note = (text, id) => h('p', { className: 'mvp_cardNote', id }, text)
  const button = (key, title, onClick, extra = {}) => h('button', {
    type: 'button', className: 'mvp_button', disabled, 'aria-label': `${label(key)} · ${title}`, onClick, ...extra,
  }, label(key))

  function row(item) {
    const { id, installed, enabled, removable } = item
    const guide = id === guideId
    const response = id === 'response-compat'
    const title = guide ? label('guide') : knownNames.has(id) ? label('name.' + id) : id
    const required = !removable && !response
    const pending = !response && (item.pending ?? (state?.pending && running.has(id) && running.get(id) !== enabled))
    const dependency = id === 'capability-verifier' && bulk?.enabled ? 'cascade'
      : id === 'bulk-efforts' && !verifier?.enabled ? 'requires' : null
    const reason = hints.get(item.blockedReason ?? item.warningReason)
    const hint = [reason && label(reason), guide && !installed && label('guide.note'),
      pending && label(enabled ? 'pendingEnable' : 'pendingDisable'), dependency && label(dependency),
    ].filter(Boolean).join(' · ')
    const descriptionId = hint ? `${hintId}-${id}` : undefined
    const locked = disabled || item.locked || Boolean(item.blockedReason)
    const confirm = removing === id
    const ref = node => { if (node) actionButtons.current.set(id, node); else actionButtons.current.delete(id) }
    const dismiss = () => { restoreAction.current = id; setRemoving(null) }
    const commit = action => { restoreAction.current = id; void run(action, { id }) }
    const locale = label('guide.locale') === 'zh' ? 'zh' : 'en'
    return h('li', { key: id, onKeyDown: event => {
      if (confirm && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismiss() }
    } },
      h('div', { className: 'mvp_featureRow' },
        h('div', { className: 'mvp_featureName' }, title, hint && note(hint, descriptionId),
          error?.id === id && h('div', { role: 'alert', className: 'mvp_editorError' }, label(error.message))),
        h('div', { className: 'mvp_featureControls' },
          required ? h('span', { className: 'mvp_summary' }, label('required'))
            : !installed && removable ? button(guide ? 'install' : 'reinstall', title, () => commit('install'), { ref, disabled: locked })
              : h(React.Fragment, null,
                removable && button('uninstall', title, () => confirm ? dismiss() : setRemoving(id), {
                  ref, className: 'mvp_button mvp_button--quiet', disabled: locked, 'aria-expanded': confirm,
                }),
                h('button', {
                  type: 'button', className: 'mvp_switch', role: 'switch', disabled: locked || confirm,
                  'aria-label': title, 'aria-checked': enabled, 'aria-describedby': descriptionId,
                  onClick: () => run('change', { id, enabled: !enabled }),
                }, h('span', { className: 'mvp_thumb', 'aria-hidden': true }))))),
      confirm && h('div', { className: 'mvp_featureConfirm', role: 'group', 'aria-label': title },
        h('span', { role: 'status' }, label(guide ? 'removeGuide' : id === 'capability-verifier' && bulk?.installed ? 'removeCascade' : 'removeHint')),
        button('cancel', title, dismiss),
        button('confirmRemove', title, () => commit('uninstall'), { disabled: locked })),
      guide && enabled && state.guide?.map(entry => h('details', { className: 'mvp_details', key: entry.key },
        h('summary', null, entry[locale].title), note(entry[locale].text))))
  }

  if (state) models.push({ id: guideId, installed: Boolean(state.guide), enabled: Boolean(state.guide) && state.guideEnabled !== false, removable: true })
  const feedback = [notice && label(notice), state?.pending && label('pending')].filter(Boolean).join(' ')
  return h('div', { className: 'mvp_card mvp_features' },
    h('div', { className: 'mvp_featureHeading' },
      h('h3', { className: 'mvp_cardTitle' }, label('title')),
      h('span', { role: 'status', className: 'mvp_summary' }, busy ? label(busy) : feedback)),
    busy && h('progress', { 'aria-label': label(busy) }),
    error && !error.id && h('div', { role: 'alert', className: 'mvp_featureRow' }, label(error.message),
      h('button', { type: 'button', className: 'mvp_button', onClick: () => run('manage') }, label('retry'))),
    state && !state.writable && note(label('readOnly')),
    h('div', { className: 'mvp_featureGroups', 'aria-busy': Boolean(busy) },
      [...groups].map(([id, items]) => items.length > 0 && h('section', { key: id, className: 'mvp_featureGroup' },
        h('h4', { className: 'mvp_cardTitle' }, label('group.' + id)),
        h('ul', null, items.map(row))))))
}
