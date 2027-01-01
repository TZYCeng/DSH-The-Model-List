import { useSource } from './hooks.mjs'

const React = require('react')
const h = React.createElement

export function CommandModeSettings({ api, t }) {
  const state = useSource(api)
  const { snapshot, pending, refreshing, lostReply } = state
  const [saveUnconfirmed, setSaveUnconfirmed] = React.useState(false)
  const titleId = React.useId()
  const helpId = React.useId()
  const disabled = state.status !== 'ready' || pending || refreshing || !snapshot?.writable
  const loadFailed = state.status === 'error'
  const failed = lostReply || saveUnconfirmed || loadFailed
  const readAgain = () => {
    setSaveUnconfirmed(false)
    api.clearLostReply()
    void api.load({ supersede: true })
  }
  const toggle = async () => {
    if (disabled || api.getSnapshot().pending) return
    setSaveUnconfirmed(false)
    api.clearLostReply()
    const saved = await api.save(!snapshot.enabled, state)
    if (!saved) setSaveUnconfirmed(true)
  }
  const status = pending ? 'commandMode.saving' : refreshing || state.status === 'idle' ? 'commandMode.loading'
    : snapshot ? snapshot.enabled ? 'commandMode.enabled' : 'commandMode.disabled' : null
  return h('section', { className: 'mvp_card', 'aria-labelledby': titleId },
    h('div', { className: 'mvp_commandModeRow' },
      h('strong', { className: 'mvp_cardTitle', id: titleId, title: t('commandMode.help') }, t('commandMode.title')),
      h('button', { type: 'button', role: 'switch', className: 'mvp_switch', 'aria-labelledby': titleId,
        'aria-describedby': helpId, 'aria-checked': snapshot?.enabled === true, disabled, onClick: toggle },
      h('span', { className: 'mvp_thumb' }))),
    h('p', { id: helpId, className: 'mvp_cardNote' }, t('commandMode.description')),
    status ? h('p', { className: 'mvp_cardNote', role: 'status' }, t(status)) : null,
    snapshot && !snapshot.writable ? h('p', { className: 'mvp_cardNote' }, t('commandMode.readOnly')) : null,
    failed ? h('div', { className: 'mvp_commandModeActions', role: 'alert' },
      h('span', { className: 'mvp_cardNote' }, t(lostReply ? 'commandMode.unconfirmed' : saveUnconfirmed ? 'commandMode.saveFailed' : 'commandMode.loadFailed')),
      h('button', { type: 'button', className: 'mvp_button', disabled: pending || refreshing, onClick: readAgain }, t('commandMode.retry'))) : null,
  )
}
