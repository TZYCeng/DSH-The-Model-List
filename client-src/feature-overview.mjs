import { FAMILY_PICKER_ID, groupFeatures, normalizeFeatureManifest } from './feature-groups.mjs'
import { canStartFeatureRequest, resolveFeatureRequest } from './feature-toggle-recovery.mjs'

const knownNames = new Set([
  FAMILY_PICKER_ID,
  'model-catalog', 'official-auxiliary-model', 'response-compat', 'capability-verifier',
  'bulk-efforts', 'subagent-descriptions', 'command-mode', 'advisor-mode', 'native-media',
])
const guideId = 'verification-guide'

// A wrongly picked file never leaves the browser. The Host independently rechecks
// against its own release pins, not a digest submitted by the browser.
export async function readPackFile(file, digest) {
  if (!file?.size || file.size > 2 * 1024 * 1024 || !/^[0-9a-f]{64}$/.test(digest)) throw new Error('invalid pack')
  const buffer = await file.arrayBuffer()
  const hash = await globalThis.crypto.subtle.digest('SHA-256', buffer)
  const hex = [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('')
  if (hex !== digest) throw new Error('mismatched pack')
  return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
}
const hints = new Map([
  ['dsh-cc-relay', 'relayConflict'], ['relay-status-unknown', 'relayUnknown'],
  ['response-disabled', 'responseDisabled'],
])

export function FeatureOverview({ h, t, features, React, request, active = true, onPacksChange }) {
  const label = key => t('features.' + key)
  const [state, setState] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [error, setError] = React.useState(null)
  const [notice, setNotice] = React.useState('')
  const [removing, setRemoving] = React.useState(null)
  const current = React.useRef(null)
  const confirmed = React.useRef(null)
  const [unknown, setUnknown] = React.useState(false)
  const actionButtons = React.useRef(new Map())
  const fileInputs = React.useRef(new Map())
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
  // Cancel the old connection during unmount, before the next settings tree is active.
  const useLifetimeEffect = React.useLayoutEffect ?? React.useEffect
  useLifetimeEffect(() => () => {
    current.current?.abort()
    current.current = null
  }, [])
  React.useEffect(() => {
    // Recheck the independent response plugin when returning to this tab.
    // Leaving the tab must not abort a write that may have reached the Host.
    if (active) void run('manage')
    else setRemoving(null)
  }, [active])

  function accept(next) {
    confirmed.current = next
    setUnknown(false)
    setState(next)
    onPacksChange?.(next.features)
  }

  async function run(action, payload, local) {
    // Old event handlers may still run before React commits the new manifest.
    if (!canStartFeatureRequest(current.current, payload, state, confirmed.current)) return
    confirmed.current = null
    const controller = new AbortController()
    current.current = controller
    setRemoving(null)
    setError(null)
    setNotice('')
    const download = action === 'install' && payload.id === guideId
    const pack = action === 'install' && state?.features.some(row => row.id === payload.id && row.source === 'pack')
    setBusy(pack ? 'packBusy' : download ? 'downloading' : payload ? 'saving' : 'loading')
    try {
      if (local) {
        let content
        try { content = await readPackFile(local.file, local.digest) }
        catch {
          if (!controller.signal.aborted) {
            confirmed.current = state
            setError({ id: payload.id, message: 'fileError' })
          }
          return
        }
        payload = { ...payload, content }
      }
      if (controller.signal.aborted) return
      const result = await resolveFeatureRequest(request, controller.signal, action, payload)
      if (controller.signal.aborted) return
      if (!result.state) {
        const uncertain = unknown || result.outcome === 'unknown'
        setUnknown(uncertain)
        setState(null)
        setError({ message: uncertain ? 'unknown' : 'loadError' })
        return
      }
      accept(result.state)
      if (result.outcome === 'rejected') {
        setError({ id: payload.id, message: pack ? 'packError' : download ? 'downloadError' : 'saveError' })
      } else if (result.outcome === 'refreshed') {
        setNotice('refreshed')
      } else if (payload) {
        setNotice(action === 'install' ? 'installed' : action === 'uninstall' ? 'removed' : 'saved')
      }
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
    const pack = item.source === 'pack'
    const filename = pack ? id + '-' + item.version + '.json' : undefined
    const description = guide ? label('guide.note') : knownNames.has(id) && label('description.' + id)
    const hint = [reason && label(reason),
      pending && label(enabled ? 'pendingEnable' : 'pendingDisable'), dependency && label(dependency),
      id === 'advisor-mode' && installed && enabled && !pending && label('advisorEntry'),
    ].filter(Boolean).join(' · ')
    const noteId = hintId + '-' + id
    const fileNoteId = pack && !installed && removable ? noteId + '-file' : undefined
    const descriptionId = [description && noteId, hint && noteId + '-hint'].filter(Boolean).join(' ') || undefined
    const locked = disabled || item.locked || Boolean(item.blockedReason)
    const confirm = removing === id
    const ref = node => { if (node) actionButtons.current.set(id, node); else actionButtons.current.delete(id) }
    const dismiss = () => { restoreAction.current = id; setRemoving(null) }
    const commit = (action, file) => { restoreAction.current = id; return run(action, { id }, file && { file, digest: item.digest }) }
    const installControls = () => h(React.Fragment, null,
      button(guide || pack ? 'install' : id === FAMILY_PICKER_ID ? 'installLocal' : 'reinstall', title,
        () => commit('install'), { ref, disabled: locked, 'aria-describedby': descriptionId }),
      pack && button('localFile', title, () => fileInputs.current.get(id)?.click(), {
        disabled: locked, title: filename, className: 'mvp_button mvp_button--quiet',
        'aria-describedby': [descriptionId, fileNoteId].filter(Boolean).join(' '),
      }),
      pack && h('input', { type: 'file', hidden: true, accept: '.json,application/json', disabled: locked,
        ref: node => { if (node) fileInputs.current.set(id, node); else fileInputs.current.delete(id) },
        onChange: event => {
          const input = event.currentTarget, file = input.files?.[0]
          input.value = ''
          if (file && !locked) return commit('install', file)
        },
      }))
    const locale = label('guide.locale') === 'zh' ? 'zh' : 'en'
    return h('li', { key: id, onKeyDown: event => {
      if (confirm && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismiss() }
    } },
      h('div', { className: 'mvp_featureRow' },
        h('div', { className: 'mvp_featureName' }, title, description && note(description, noteId),
          hint && note(hint, noteId + '-hint'),
          fileNoteId && h('p', { className: 'mvp_cardNote', id: fileNoteId }, label('offlineFile'),
            h('code', { style: { overflowWrap: 'anywhere', userSelect: 'text' } }, filename)),
          error?.id === id && h('div', { role: 'alert', className: 'mvp_editorError' }, label(error.message),
            error.message === 'fileError' && h('code', null, filename))),
        h('div', { className: 'mvp_featureControls' },
          required ? h('span', { className: 'mvp_summary' }, label('required'))
            : !installed && removable ? installControls()
              : h(React.Fragment, null,
                removable && button('uninstall', title, () => confirm ? dismiss() : setRemoving(id), {
                  ref, className: 'mvp_button mvp_button--quiet', disabled: locked, 'aria-expanded': confirm,
                }),
                h('button', {
                  type: 'button', className: 'mvp_switch', role: 'switch', disabled: locked || confirm,
                  'aria-label': title, 'aria-checked': enabled, 'aria-describedby': descriptionId,
                  ref: node => {
                    const key = 'switch:' + id
                    if (node) actionButtons.current.set(key, node)
                    else actionButtons.current.delete(key)
                  },
                  onClick: () => {
                    restoreAction.current = 'switch:' + id
                    return run('change', { id, enabled: !enabled })
                  },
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
      h('button', { type: 'button', className: 'mvp_button', onClick: () => run('manage') },
        label(error.message === 'unknown' ? 'reread' : 'retry'))),
    state && !state.writable && note(label('readOnly')),
    !unknown && h('div', { className: 'mvp_featureGroups', 'aria-busy': Boolean(busy) },
      [...groups].map(([id, items]) => items.length > 0 && h('section', { key: id, className: 'mvp_featureGroup' },
        h('h4', { className: 'mvp_cardTitle' }, label('group.' + id)),
        h('ul', null, items.map(row))))))
}
