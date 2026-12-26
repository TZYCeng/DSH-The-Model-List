import { groupFeatures } from './feature-groups.mjs'

const knownNames = new Set([
  'model-catalog', 'official-auxiliary-model', 'response-compat', 'capability-verifier',
  'bulk-efforts', 'subagent-descriptions', 'command-mode', 'backup',
])

export function renderFeatureOverview(props) {
  if (!props.features?.length && !props.features?.features?.length) return null
  return props.h(FeatureOverview, props)
}

function FeatureOverview({ h, t, features, React, request }) {
  const label = key => t('features.' + key)
  const [state, setState] = React.useState(null)
  const [busy, setBusy] = React.useState('')
  const [error, setError] = React.useState('')
  const [notice, setNotice] = React.useState('')
  const current = React.useRef(null)
  const hintId = React.useId()
  React.useEffect(() => () => current.current?.abort(), [])

  async function run(action, payload) {
    if (current.current) return
    const controller = new AbortController()
    current.current = controller
    setError('')
    setNotice('')
    setBusy(action === 'install' ? 'downloading' : payload ? 'saving' : 'loading')
    try {
      const next = await request('/features/' + action, controller.signal, payload)
      if (controller.signal.aborted) return
      if (!Array.isArray(next?.features)) throw new Error('invalid feature manifest')
      setState(next)
      if (payload) setNotice(action === 'install' ? 'installed' : payload.id === 'verification-guide' ? 'removed' : 'saved')
    } catch {
      if (!controller.signal.aborted) setError(action === 'install' ? 'downloadError' : payload ? 'saveError' : 'loadError')
    } finally {
      current.current = null
      if (!controller.signal.aborted) setBusy('')
    }
  }

  const groups = groupFeatures(state?.features ?? features)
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
    const hint = item.id === 'capability-verifier' && enabled('bulk-efforts') ? 'cascade'
      : item.id === 'bulk-efforts' && !enabled('capability-verifier') ? 'requires' : null
    return h('li', { key: item.id, className: 'mvp_featureRow' },
      h('div', null, h('span', null, title),
        note([label('source.' + source), item.removable ? label(item.enabled ? 'enabled' : 'disabled') : label(fixed)].join(' · ')),
        hint && note(label(hint), `${hintId}-${item.id}`)),
      item.removable && button(item.enabled ? 'disable' : 'enable', title,
        () => run('change', { id: item.id, enabled: !item.enabled }), hint ? `${hintId}-${item.id}` : undefined))
  }

  const locale = label('guide.locale') === 'zh' ? 'zh' : 'en'
  const payload = { id: 'verification-guide' }
  const guide = h('section', { className: 'mvp_featureGroup' },
    h('h4', { className: 'mvp_cardTitle' }, label('source.github')),
    state && h('div', { className: 'mvp_featureRow' },
      h('div', null, label('guide'), note(label(state?.guide ? 'installed' : 'guide.note'))),
      state?.guide ? button('uninstall', label('guide'), () => run('change', { ...payload, enabled: false }))
        : button('install', label('guide'), () => run('install', payload))),
    state?.guide?.map(entry => h('details', { className: 'mvp_details', key: entry.key },
      h('summary', null, entry[locale].title), note(entry[locale].text))))

  return h('details', { className: 'mvp_card mvp_features',
    onToggle: event => { if (event.currentTarget.open && !state) void run('manage') },
  }, h('summary', { className: 'mvp_sad_head' },
    h('strong', null, label('title')),
    h('span', { className: 'mvp_sad_status' }, `${label('source.github')} · ${label('guide')}`),
    state?.pending && h('span', { className: 'mvp_sad_status' }, label('restart'))),
  note(label('intro')),
  busy && h('div', { role: 'status', className: 'mvp_cardNote' }, label(busy),
    h('progress', { 'aria-label': label(busy) })),
  error && h('div', { role: 'alert', className: 'mvp_featureRow' }, label(error),
    !state && h('button', { type: 'button', className: 'mvp_button', onClick: () => run('manage') }, label('retry'))),
  state && !state.writable && note(label('readOnly')),
  h('div', { role: 'status', className: 'mvp_cardNote' },
    [notice && label(notice), state?.pending && label('pending')].filter(Boolean).join(' ')),
  h('div', { className: 'mvp_featureGroups', 'aria-busy': Boolean(busy) },
    [...groups].map(([id, items]) => items.length ? h('section', { key: id, className: 'mvp_featureGroup' },
      h('h4', { className: 'mvp_cardTitle' }, label('group.' + id)),
      h('ul', null, items.map(row))) : null), guide))
}
