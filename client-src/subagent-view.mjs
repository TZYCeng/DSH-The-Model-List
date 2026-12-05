import { overrideIdentity } from './catalog-store.mjs'
import { useSource } from './hooks.mjs'

const React = require('react')
const h = React.createElement
const DESCRIPTION_LIMIT = 160

export const SUBAGENT_DICT = {
  zh: {
    'subagent.title': '子智能体模型描述',
    'subagent.nativeOn': '原生选择已开启',
    'subagent.nativeOff': '原生选择已关闭',
    'subagent.nativeUnavailable': '原生模型选择不可用',
    'subagent.deliveryPaused': '已暂停：原生模型选择不可用。',
    'subagent.models': '已选 {count} 个模型',
    'subagent.loading': '正在读取设置…',
    'subagent.loadFailed': '无法读取子智能体设置。',
    'subagent.retry': '重新读取',
    'subagent.sharing': '在工具结果中显示描述',
    'subagent.shareHelp': '将描述附在 list_subagent_models 的查询结果中。',
    'subagent.promptInjection': '调用前注入上下文',
    'subagent.promptHelp': '将描述放入主 Agent 的系统提示，无需先查询工具。',
    'subagent.sessionScope': '模型授权随新会话生效。',
    'subagent.nativeSetup': '在「插件 → 子智能体设置 → 模型选择」开启并选择模型。',
    'subagent.description': '{provider} / {model} 的擅长任务',
    'subagent.placeholder': '擅长任务，例如代码审查、版式设计',
    'subagent.save': '保存描述',
    'subagent.saving': '正在保存…',
    'subagent.saved': '已保存',
    'subagent.discard': '放弃草稿',
    'subagent.discardStale': '清除冲突草稿',
    'subagent.retained': '未选模型的描述（{count}）',
    'subagent.remove': '删除描述',
    'subagent.removeNamed': '删除 {provider} / {model} 的描述',
    'subagent.limit': '描述数量已达上限。请清理旧描述后再保存。',
    'subagent.stale': '设置有变动，请核对最新内容。',
    'subagent.draftStale': '{count} 条草稿对应的模型或描述已变动。',
    'subagent.saveFailed': '未能确认保存结果，请重新读取后核对。',
    'subagent.previousHost': '连接已切换，之前的保存结果未确认。',
    'subagent.readOnly': '当前设置只读。',
  },
  en: {
    'subagent.title': 'Subagent model notes',
    'subagent.nativeOn': 'Native selection on',
    'subagent.nativeOff': 'Native selection off',
    'subagent.nativeUnavailable': 'Native model selection unavailable',
    'subagent.deliveryPaused': 'Paused: native model selection is unavailable.',
    'subagent.models': '{count} selected',
    'subagent.loading': 'Reading settings…',
    'subagent.loadFailed': 'Could not read subagent settings.',
    'subagent.retry': 'Reload',
    'subagent.sharing': 'Show notes in tool results',
    'subagent.shareHelp': 'Include notes in list_subagent_models results.',
    'subagent.promptInjection': 'Inject notes before tool calls',
    'subagent.promptHelp': 'Include notes in the main Agent’s system prompt without a tool lookup.',
    'subagent.sessionScope': 'Model authorizations apply to new sessions.',
    'subagent.nativeSetup': 'Open Plugins → Subagent settings → Model selection to enable and select models.',
    'subagent.description': 'Task strengths for {provider} / {model}',
    'subagent.placeholder': 'Task strengths, e.g. code review or layout design',
    'subagent.save': 'Save notes',
    'subagent.saving': 'Saving…',
    'subagent.saved': 'Saved',
    'subagent.discard': 'Discard draft',
    'subagent.discardStale': 'Clear conflicting drafts',
    'subagent.retained': 'Notes for deselected models ({count})',
    'subagent.remove': 'Delete note',
    'subagent.removeNamed': 'Delete the note for {provider} / {model}',
    'subagent.limit': 'The note limit is reached. Delete old notes before saving.',
    'subagent.stale': 'Settings changed. Review the current values.',
    'subagent.draftStale': 'The model or note changed for {count} drafts.',
    'subagent.saveFailed': 'Could not confirm the save. Reload and check the result.',
    'subagent.previousHost': 'The connection changed before the save was confirmed.',
    'subagent.readOnly': 'These settings are read-only.',
  },
}

function draftRows(draft, state) {
  if (!draft || draft.epoch !== state.epoch || draft.instance !== state.snapshot?.instance) return null
  return draft.rows
}

export function SubagentDescriptions({ api, t }) {
  const state = useSource(api)
  const { snapshot } = state
  const [open, setOpen] = React.useState(false)
  const [draft, setDraft] = React.useState(null)
  const [feedback, setFeedback] = React.useState(null)
  const shareId = React.useId()
  const promptId = React.useId()
  const edits = draftRows(draft, state)
  const routes = snapshot?.routes ?? []
  const retained = snapshot?.retained ?? []
  const rows = new Map(routes.map(row => [overrideIdentity(row.provider, row.model), row]))
  const conflicts = new Set()
  const updates = []
  for (const [key, edit] of edits ?? []) {
    const current = rows.get(key)?.description
    const description = edit.description.trim()
    if (current === description) continue
    if (current !== edit.before) conflicts.add(key)
    else updates.push({ provider: edit.provider, model: edit.model, description })
  }
  const locked = state.status !== 'ready' || state.pending || state.refreshing || !snapshot?.writable
  const flags = snapshot?.nativeAvailable
    ? [t(snapshot.nativeEnabled ? 'subagent.nativeOn' : 'subagent.nativeOff'), t('subagent.models', { count: routes.length })]
    : snapshot ? [t('subagent.nativeUnavailable')] : []
  if (snapshot?.nativeEnabled) {
    if (snapshot.enabled) flags.push(t('subagent.sharing'))
    if (snapshot.injectIntoPrompt === true) flags.push(t('subagent.promptInjection'))
  }
  const notice = feedback && feedback.epoch === state.epoch && feedback.instance === snapshot?.instance ? feedback.key : null

  const editRow = (row, next) => {
    const key = overrideIdentity(row.provider, row.model)
    if (locked || conflicts.has(key)) return
    setFeedback(null)
    setDraft(previous => {
      const updated = new Map(draftRows(previous, state) ?? [])
      if (next === row.description) updated.delete(key)
      else updated.set(key, { provider: row.provider, model: row.model, description: next, before: row.description })
      return updated.size ? { epoch: state.epoch, instance: snapshot.instance, rows: updated } : null
    })
  }

  const forget = keys => setDraft(previous => {
    const current = draftRows(previous, state)
    if (!current) return previous
    const remaining = new Map(current)
    for (const key of keys) {
      if (remaining.get(key) === edits?.get(key)) remaining.delete(key)
    }
    return remaining.size ? { ...previous, rows: remaining } : null
  })

  const save = async patch => {
    if (locked || api.getSnapshot().pending) return
    const identity = { epoch: state.epoch, instance: snapshot.instance }
    setFeedback(null)
    try {
      await api.save(patch, state)
      if (patch.edits) forget(patch.edits.map(row => overrideIdentity(row.provider, row.model)))
      setFeedback({ ...identity, key: 'subagent.saved' })
    } catch (error) {
      const key = error?.code === 'subagent-descriptions/limit' ? 'subagent.limit'
        : error?.status === 409 ? 'subagent.stale' : 'subagent.saveFailed'
      setFeedback({ ...identity, key })
    }
  }

  const reload = () => { setFeedback(null); void api.load({ supersede: true }) }
  const deliverySwitch = (id, label, help, field) => {
    const checked = snapshot[field]
    const disabled = locked || (!checked && !snapshot.nativeAvailable)
    return h('div', { className: 'mvp_sad_share' },
      h('span', { id, title: t(help) }, t(label)),
      h('span', { id: id + '-help', hidden: true }, t(help)),
      h('button', { type: 'button', role: 'switch', className: 'mvp_switch', 'aria-labelledby': id,
        'aria-describedby': id + '-help', 'aria-checked': checked, disabled,
        onClick: () => { if (!disabled) void save({ [field]: !checked }) } }, h('span', { className: 'mvp_thumb' })))
  }
  return h('details', { className: 'mvp_card', open, onToggle: event => setOpen(event.currentTarget.open) },
    h('summary', { className: 'mvp_sad_head' },
      h('strong', null, t('subagent.title')),
      flags.length ? h('span', { className: 'mvp_sad_status' }, flags.join(' · ')) : null),
    open ? h('div', { className: 'mvp_sad_body' },
      !snapshot && state.status !== 'error' ? h('p', { className: 'mvp_sad_status', role: 'status' }, t('subagent.loading')) : null,
      snapshot ? deliverySwitch(shareId, 'subagent.sharing', 'subagent.shareHelp', 'enabled') : null,
      typeof snapshot?.injectIntoPrompt === 'boolean'
        ? deliverySwitch(promptId, 'subagent.promptInjection', 'subagent.promptHelp', 'injectIntoPrompt') : null,
      snapshot ? h('p', { className: 'mvp_sad_status' },
        t(!snapshot.nativeAvailable
          ? snapshot.enabled || snapshot.injectIntoPrompt ? 'subagent.deliveryPaused' : 'subagent.nativeUnavailable'
          : snapshot.nativeEnabled ? 'subagent.sessionScope' : 'subagent.nativeSetup')) : null,
      snapshot && !snapshot.writable ? h('p', { className: 'mvp_sad_status' }, t('subagent.readOnly')) : null,
      routes.length ? h('div', { className: 'mvp_sad_models' }, routes.map(row => {
        const { provider, model, description } = row
        const key = overrideIdentity(provider, model)
        const conflicted = conflicts.has(key)
        return h('label', { key, className: 'mvp_sad_row' },
          h('span', { className: 'mvp_sad_model' }, h('strong', null, model), h('small', null, provider)),
          h('input', { type: 'text', className: 'mvp_sad_input', 'aria-label': t('subagent.description', { provider, model }),
            maxLength: DESCRIPTION_LIMIT, placeholder: t('subagent.placeholder'), disabled: locked || conflicted,
            'aria-invalid': conflicted || undefined,
            value: edits?.get(key)?.description ?? description, onChange: event => editRow(row, event.currentTarget.value) }))
      })) : null,
      retained.length ? h('details', { className: 'mvp_details' },
        h('summary', null, t('subagent.retained', { count: retained.length })),
        h('div', { className: 'mvp_sad_models' }, retained.map(({ provider, model, description }) =>
          h('div', { className: 'mvp_sad_row', key: overrideIdentity(provider, model) },
            h('span', { className: 'mvp_sad_model' }, h('strong', null, model), h('small', null, provider), h('span', null, description)),
            h('div', { className: 'mvp_sad_actions' }, h('button', { type: 'button', className: 'mvp_button',
              'aria-label': t('subagent.removeNamed', { provider, model }), disabled: locked,
              onClick: () => { void save({ edits: [{ provider, model, description: '' }] }) } }, t('subagent.remove'))),
          )))) : null,
      conflicts.size ? h('div', { className: 'mvp_sad_actions' },
        h('span', { role: 'alert' }, t('subagent.draftStale', { count: conflicts.size })),
        h('button', { type: 'button', className: 'mvp_button', disabled: state.pending,
          onClick: () => forget(conflicts) }, t('subagent.discardStale'))) : null,
      state.status === 'error' ? h('div', { className: 'mvp_sad_actions', role: 'alert' }, t('subagent.loadFailed'),
        h('button', { type: 'button', className: 'mvp_button', onClick: reload }, t('subagent.retry'))) : null,
      state.lostReply ? h('div', { className: 'mvp_sad_actions', role: 'alert' }, t('subagent.previousHost'),
        h('button', { type: 'button', className: 'mvp_button mvp_button--quiet', onClick: api.clearLostReply }, t('page.dismissReceipt'))) : null,
      routes.length || edits?.size || state.pending || notice ? h('div', { className: 'mvp_sad_actions' },
        routes.length ? h('button', { type: 'button', className: 'mvp_button mvp_button--accent',
          disabled: locked || !updates.length, onClick: () => { if (updates.length) void save({ edits: updates }) } }, t('subagent.save')) : null,
        edits?.size ? h('button', { type: 'button', className: 'mvp_button mvp_button--quiet', disabled: state.pending,
          onClick: () => { setDraft(null); setFeedback(null) } }, t('subagent.discard')) : null,
        state.pending || notice ? h('span', { className: 'mvp_sad_status', role: notice && notice !== 'subagent.saved' ? 'alert' : 'status' },
          t(state.pending ? 'subagent.saving' : notice)) : null) : null) : null)
}
