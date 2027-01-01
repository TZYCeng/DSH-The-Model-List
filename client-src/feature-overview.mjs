import { groupFeatures, normalizeFeatureManifest } from './feature-groups.mjs'

const knownNames = new Set([
  'model-catalog', 'official-auxiliary-model', 'response-compat', 'capability-verifier',
  'bulk-efforts', 'subagent-descriptions', 'command-mode',
])

export function FeatureOverview({ h, t, features, React, request }) {
  const label = key => t('features.' + key)
  const [state, setState] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [error, setError] = React.useState(null)
  const [notice, setNotice] = React.useState('')
  const current = React.useRef(null)
  const hintId = React.useId()
  React.useEffect(() => {
    void run('manage')
    return () => {
      current.current?.abort()
      current.current = null
    }
  }, [])

  async function run(action, payload) {
    if (current.current) return
    const controller = new AbortController()
    current.current = controller
    setError(null)
    setNotice('')
    setBusy(action === 'install' ? 'downloading' : payload ? 'saving' : 'loading')
    try {
      const next = await request('/features/' + action, controller.signal, payload)
      if (controller.signal.aborted) return
      if (!Array.isArray(next?.features)) throw new Error('invalid feature manifest')
      setState(next)
      if (payload) setNotice(action === 'install' ? 'installed' : payload.id === 'verification-guide' ? 'removed' : 'saved')
    } catch {
      if (!controller.signal.aborted) setError({
        id: payload?.id, message: action === 'install' ? 'downloadError' : payload ? 'saveError' : 'loadError',
      })
    } finally {
      if (current.current === controller) current.current = null
      if (!controller.signal.aborted) setBusy('')
    }
  }

  const groups = groupFeatures(state?.features ?? features)
  const running = new Map(normalizeFeatureManifest(features).map(item => [item.id, item.enabled]))
  const enabled = id => groups.get('models').some(item => item.id === id && item.enabled)
  const disabled = Boolean(busy) || !state?.writable
  const name = item => knownNames.has(item.id) ? label('name.' + item.id) : item.id
  const note = (text, id) => h('p', { className: 'mvp_cardNote', id }, text)
  const rowError = id => error?.id === id && h('div', { role: 'alert', className: 'mvp_editorError' }, label(error.message))

  function row(item) {
    const title = name(item)
    const pending = state?.pending && running.has(item.id) && running.get(item.id) !== item.enabled
    const dependency = item.id === 'capability-verifier' && enabled('bulk-efforts') ? 'cascade'
      : item.id === 'bulk-efforts' && !enabled('capability-verifier') ? 'requires' : null
    const hint = [pending && label(item.enabled ? 'pendingEnable' : 'pendingDisable'), dependency && label(dependency)].filter(Boolean).join(' · ')
    const descriptionId = hint ? `${hintId}-${item.id}` : undefined
    return h('li', { key: item.id, className: 'mvp_featureRow' },
      h('div', null, title, hint && note(hint, descriptionId), rowError(item.id)),
      h('button', {
        type: 'button', className: 'mvp_switch', role: 'switch', disabled,
        'aria-label': title, 'aria-checked': item.enabled, 'aria-describedby': descriptionId,
        onClick: () => run('change', { id: item.id, enabled: !item.enabled }),
      }, h('span', { className: 'mvp_thumb', 'aria-hidden': true })))
  }

  function guide() {
    const locale = label('guide.locale') === 'zh' ? 'zh' : 'en'
    const payload = { id: 'verification-guide' }
    const action = label(state.guide ? 'uninstall' : 'install')
    return h('div', null,
      h('div', { className: 'mvp_featureRow' },
        h('div', null, label('guide'), !state.guide && note(label('guide.note'), `${hintId}-guide`), rowError(payload.id)),
        h('button', {
          type: 'button', className: 'mvp_button', disabled, 'aria-label': `${action} · ${label('guide')}`,
          'aria-describedby': state.guide ? undefined : `${hintId}-guide`,
          onClick: () => state.guide ? run('change', { ...payload, enabled: false }) : run('install', payload),
        }, action)),
      state.guide?.map(entry => h('details', { className: 'mvp_details', key: entry.key },
        h('summary', null, entry[locale].title), note(entry[locale].text))))
  }

  const fixed = [...groups.values()].flat().filter(item => !item.removable)
  const feedback = [notice && label(notice), state?.pending && label('pending')].filter(Boolean).join(' ')
  return h('div', { className: 'mvp_card mvp_features' },
    h('div', { className: 'mvp_featureHeading' },
      h('h3', { className: 'mvp_cardTitle' }, label('title')),
      h('span', { role: 'status', className: 'mvp_summary' }, busy ? label(busy) : feedback)),
    busy && h('progress', { 'aria-label': label(busy) }),
    error && !state && h('div', { role: 'alert', className: 'mvp_featureRow' }, label(error.message),
      h('button', { type: 'button', className: 'mvp_button', onClick: () => run('manage') }, label('retry'))),
    state && !state.writable && note(label('readOnly')),
    h('div', { className: 'mvp_featureGroups', 'aria-busy': Boolean(busy) },
      [...groups].map(([id, items]) => {
        const switches = items.filter(item => item.removable)
        const showGuide = id === 'models' && state
        if (!switches.length && !showGuide) return null
        return h('section', { key: id, className: 'mvp_featureGroup' },
          h('h4', { className: 'mvp_cardTitle' }, label('group.' + id)),
          switches.length > 0 && h('ul', null, switches.map(row)),
          showGuide && guide())
      })),
    fixed.length > 0 && note(fixed.map(item => `${name(item)} (${label(item.id === 'response-compat' ? 'independent' : 'required')})`).join(' · ')))
}
