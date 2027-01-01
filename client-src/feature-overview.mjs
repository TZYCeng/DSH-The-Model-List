import { groupFeatures, normalizeFeatureManifest } from './feature-groups.mjs'

const knownNames = new Set([
  'model-catalog', 'official-auxiliary-model', 'response-compat', 'capability-verifier',
  'bulk-efforts', 'subagent-descriptions', 'command-mode', 'backup',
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
  const rowError = id => error?.id === id && h('div', { role: 'alert', className: 'mvp_editorError' }, label(error.message))
  const verification = groups.get('verification')
  const enabled = id => verification.some(item => item.id === id && item.enabled)
  const disabled = Boolean(busy) || !state?.writable
  const note = (text, id) => h('p', { className: 'mvp_cardNote', id }, text)
  const button = (key, title, click, describedBy) => h('button', {
    type: 'button', className: 'mvp_button', disabled, onClick: click,
    'aria-describedby': describedBy,
    'aria-label': `${label(key)} · ${title}`,
  }, label(key))

  function row(item) {
    const title = knownNames.has(item.id) ? label('name.' + item.id) : item.id
    const source = ['bundled', 'official', 'github'].includes(item.source) ? item.source : 'other'
    const fixed = item.id === 'response-compat' ? 'independent' : 'required'
    const pending = state?.pending && running.has(item.id) && running.get(item.id) !== item.enabled
    const status = pending ? (item.enabled ? 'pendingEnable' : 'pendingDisable') : (item.enabled ? 'enabled' : 'disabled')
    const hint = item.id === 'capability-verifier' && enabled('bulk-efforts') ? 'cascade'
      : item.id === 'bulk-efforts' && !enabled('capability-verifier') ? 'requires' : null
    return h('li', { key: item.id, className: 'mvp_featureRow' },
      h('div', null, h('span', null, title),
        note([label('source.' + source), label(item.removable ? status : fixed)].join(' · ')),
        hint && note(label(hint), `${hintId}-${item.id}`), rowError(item.id)),
      item.removable && button(item.enabled ? 'disable' : 'enable', title,
        () => run('change', { id: item.id, enabled: !item.enabled }), hint ? `${hintId}-${item.id}` : undefined))
  }

  const locale = label('guide.locale') === 'zh' ? 'zh' : 'en'
  const payload = { id: 'verification-guide' }
  const guide = state && h('section', { className: 'mvp_featureGroup' },
    h('h4', { className: 'mvp_cardTitle' }, label('source.github')),
    h('div', { className: 'mvp_featureRow' },
      h('div', null, label('guide'), note(label(state.guide ? 'installed' : 'guide.note')), rowError(payload.id)),
      state.guide ? button('uninstall', label('guide'), () => run('change', { ...payload, enabled: false }))
        : button('install', label('guide'), () => run('install', payload))),
    state.guide?.map(entry => h('details', { className: 'mvp_details', key: entry.key },
      h('summary', null, entry[locale].title), note(entry[locale].text))))

  return h('div', { className: 'mvp_card mvp_features' },
    h('div', { className: 'mvp_featureHeading' },
      h('h3', { className: 'mvp_cardTitle' }, label('title')),
      state?.pending && h('span', { className: 'mvp_badge' }, label('restart'))),
    note(label('intro')),
    busy && h('div', { role: 'status', className: 'mvp_cardNote' }, label(busy),
      h('progress', { 'aria-label': label(busy) })),
    error && !state && h('div', { role: 'alert', className: 'mvp_featureRow' }, label(error.message),
      h('button', { type: 'button', className: 'mvp_button', onClick: () => run('manage') }, label('retry'))),
    state && !state.writable && note(label('readOnly')),
    h('div', { role: 'status', className: 'mvp_cardNote' },
      [notice && label(notice), state?.pending && label('pending')].filter(Boolean).join(' ')),
    guide,
    h('div', { className: 'mvp_featureGroups', 'aria-busy': Boolean(busy) },
      [...groups].map(([id, items]) => items.length ? h('section', { key: id, className: 'mvp_featureGroup' },
        h('h4', { className: 'mvp_cardTitle' }, label('group.' + id)),
        h('ul', null, items.map(row))) : null)))
}
