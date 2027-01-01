export const DICT = {
  zh: {
    advice: '最近一次自动审查：有建议', clear: '最近一次自动审查：无建议',
    failed: '最近一次自动审查失败，尚未完成。', cancelled: '最近一次自动审查已取消。',
    title: '顾问模式', off: '关闭', tool: '按需咨询', steps: '按助手步数', time: '按时间',
    scope: '启用后从你的下一条消息开始，仅限本次活跃会话。主模型不变。', current: '当前', trigger: '触发方式',
    toolHint: '主模型自行判断何时咨询顾问。', stepsHint: '工作中每隔指定的助手步数自动审查。', timeHint: '工作中按设定的秒数间隔自动审查。',
    stepsUnit: '助手步数', timeUnit: '秒', provider: '顾问提供商', model: '顾问模型', choose: '请选择',
    noModels: '暂无可用模型，请先在模型设置中添加。', route: '请选择可用的顾问线路。',
    missing: '所选线路已不可用，请重新选择。', range: '请输入范围内的整数。',
    directoryLoading: '正在加载模型目录…', directoryError: '无法加载模型目录，请重新打开菜单或检查模型设置。',
    notice: '所选提供商将收到顾问问题、筛选后的本轮任务及可见进度节选、工具类别与成败统计。咨询可能产生额外费用和等待时间。筛选无法保证移除所有隐私信息。涉及私密内容或不允许向顾问线路分享的任务，请勿开启顾问模式。',
    consent: '我同意发送上述上下文并承担可能的费用',
    enable: '启用顾问', update: '保存更改', revoke: '关闭顾问并撤销授权', done: '完成', cancel: '取消',
    loading: '正在读取顾问设置…', saving: '正在保存…', applied: '已保存', revoked: '已关闭顾问并撤销授权。',
    unavailable: '无法读取顾问设置，请重试。', unknown: '状态未知', retry: '重新读取',
    stale: '顾问设置已在别处更改。请重新读取后再确认。', disabled: '顾问功能已停用。',
    session: '会话尚未激活。请先发送一条消息，再设置顾问。', policy: '当前策略不允许启用此顾问。',
    catalogRetry: '暂时无法核对顾问线路，未保存。已保留选择，请重新勾选同意后再试。',
    routeLost: '顾问线路不可用。请重新读取后选择其他线路。', unconfirmed: '未能确认保存结果。请重新读取并核对当前状态。',
  },
  en: {
    advice: 'Last automatic review: suggestions', clear: 'Last automatic review: no concerns',
    failed: 'Last automatic review failed and is incomplete.', cancelled: 'Last automatic review cancelled.',
    title: 'Advisor mode', off: 'Off', tool: 'On demand', steps: 'By step', time: 'By time',
    scope: 'Starts with your next message and lasts only while this session is active. Your main model stays the same.', current: 'Current', trigger: 'Trigger',
    toolHint: 'The main model decides when to ask the advisor.', stepsHint: 'Review work automatically every N assistant steps.', timeHint: 'Review work automatically every N seconds.',
    stepsUnit: 'Assistant steps', timeUnit: 'Seconds', provider: 'Advisor provider', model: 'Advisor model', choose: 'Choose…',
    noModels: 'No models available. Add one in model settings first.', route: 'Choose an available advisor route.',
    missing: 'Selected route no longer available. Choose another one.', range: 'Enter a whole number within the range.',
    directoryLoading: 'Loading model directory…', directoryError: 'Could not load models. Reopen the menu or check model settings.',
    notice: 'The selected provider will receive the advisor question, filtered excerpts of this turn’s task and visible progress, tool categories and success/failure counts. Consultations may cost extra and take time. Filtering cannot guarantee that all private information is removed. Do not enable advisor mode for private tasks or if you cannot share the task with the selected advisor provider.',
    consent: 'I agree to share this context and accept possible charges',
    enable: 'Enable advisor', update: 'Save changes', revoke: 'Turn off and revoke access', done: 'Done', cancel: 'Cancel',
    loading: 'Loading advisor settings…', saving: 'Saving…', applied: 'Saved', revoked: 'Advisor off. Access revoked.',
    unavailable: 'Could not load advisor settings. Please try again.', unknown: 'Unknown', retry: 'Reload',
    stale: 'Settings changed elsewhere. Reload and review before confirming.', disabled: 'The advisor feature is disabled.',
    session: 'This session is inactive. Send a message first, then set up the advisor.', policy: 'Current policy does not allow this advisor.',
    catalogRetry: 'The catalog check failed. Nothing was saved. Review your retained selection and confirm consent again to retry.',
    routeLost: 'Advisor route unavailable. Reload and choose another route.', unconfirmed: 'Save not confirmed. Reload to verify the current settings.',
  },
}

const CSS = `
.tml_advRow,.tml_advPane{box-sizing:border-box;min-width:0;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.45}
.tml_advRow,.tml_advPane button{display:flex;align-items:center;justify-content:center;gap:6px;padding:6px 8px;min-height:34px;border:none;border-radius:8px;background:transparent;cursor:pointer}
.tml_advRow{width:100%;text-align:start;white-space:nowrap}
.tml_advRow span{min-width:0;overflow:hidden;text-overflow:ellipsis}
.tml_advRow span+span{margin-inline-start:auto;color:var(--dsw-alias-label-secondary)}
.tml_advRow svg{flex:none}
.tml_advRow:is(:hover,:focus-visible,[data-highlighted]),.tml_advPane button:not(:disabled):hover{background:var(--dsw-alias-bg-layer-2)}
.tml_advPane{display:flex;flex-direction:column;gap:9px;padding:8px;inline-size:min(324px,calc(100vw - 36px));max-inline-size:100%;min-block-size:0;max-block-size:min(470px,calc(100dvh - 116px));overflow:auto;overscroll-behavior:contain;overflow-wrap:anywhere;white-space:normal}
.tml_advPane>*{flex:none;min-inline-size:0}
.tml_advPane label{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:4px 10px}
.tml_advPane :is(button,select,input){box-sizing:border-box;font:inherit;color:inherit;min-inline-size:0;max-inline-size:100%}
.tml_advPane :is(select,input[type=number]){flex:1 1 135px;min-height:32px;border:1px solid var(--dsw-alias-border-l2);border-radius:7px;background:var(--dsw-alias-bg-layer-1);padding:4px;text-overflow:ellipsis}
.tml_advPane label.tml_advConsent{align-items:flex-start;flex-wrap:nowrap;justify-content:flex-start;cursor:pointer;gap:7px}
.tml_advConsent input{margin:2px 0 0;flex:none;accent-color:var(--dsw-alias-brand-primary)}
.tml_advPane small{font-size:12px;color:var(--dsw-alias-label-secondary)}
.tml_advPane [role=alert]{color:var(--dsw-alias-state-error-primary)}
.tml_advPane [role=status]{font-weight:500}
.tml_advPane progress{width:100%;accent-color:var(--dsw-alias-brand-primary)}
.tml_advActions{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:4px}
.tml_advPane .tml_advPrimary{font-weight:500;border:1px solid var(--dsw-alias-border-l2);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent)}
.tml_advRow:disabled,.tml_advPane :disabled{opacity:.55;cursor:default}
.tml_advRow:focus-visible,.tml_advPane :focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
@media(pointer:coarse){.tml_advPane :is(select,button,input[type=number]),.tml_advRow{min-height:40px}.tml_advPane :is(select,input){font-size:16px}}
`

function summary(t, settings) {
  const { mode, interval } = settings
  return mode === 'steps' || mode === 'time' ? `${interval} ${t(mode + 'Unit')}` : t(mode)
}

export function advisorTrigger({ key, locked, openPane, t }) {
  const show = () => { if (!locked) openPane({ key, title: t('title') }) }
  return {
    type: 'button', role: 'menuitem', disabled: locked, className: 'tml_advRow',
    'data-model-menu-pane': key, 'aria-haspopup': 'dialog', onClick: show,
    onKeyDown: event => { if (event.key === 'ArrowRight') { event.preventDefault(); show() } },
  }
}

export function advisorRouteHint(status, groups, { provider, model }) {
  if (status === 'loading') return 'directoryLoading'
  if (status === 'error' || status === 'failed') return 'directoryError'
  if (!groups.length) return 'noModels'
  if (!provider) return 'route'
  const group = groups.find(row => row.id === provider)
  if (!group || (model && !group.models.some(row => row.id === model))) return 'missing'
  if (!model) return 'route'
}

export function advisorActions(saved, draft, dirty) {
  const enabled = saved.mode !== 'off', editing = draft.mode !== 'off'
  return {
    quickRevoke: enabled && editing,
    submitLabel: dirty ? !editing ? 'revoke' : enabled ? 'update' : 'enable' : null,
  }
}

export function advisorViews({ React, key, limits, advisorDraft, advisorChange }) {
  const h = React.createElement
  const style = () => h('style', null, CSS)
  function Entry({ channel, locked, t, openPane }) {
    const { status, saved } = React.useSyncExternalStore(channel.subscribe, channel.getSnapshot)
    const value = saved ? summary(t, saved) : status === 'error' ? t('unknown') : '…'
    return h('button', advisorTrigger({ key, locked, openPane, t }),
      style(), h('span', null, t('title')), h('span', null, value),
      h('svg', { width: 12, height: 12, viewBox: '0 0 16 16', 'aria-hidden': true, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 },
        h('path', { d: 'M6 3.5 10.5 8 6 12.5' })))
  }
  function Editor({ channel, saved, retry, updated, saving, locked, t, dismiss, reportFailure }) {
    const store = channel.directory.store
    const snapshot = React.useSyncExternalStore(fn => store.subscribe(fn), () => store.getSnapshot())
    const groups = snapshot.groups.filter(g => g.models.length)
    const [draft, setDraft] = React.useState(() => retry ?? advisorDraft(saved))
    React.useEffect(() => { if (retry) setDraft(retry) }, [retry])
    const mounted = React.useRef(false)
    React.useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
    const disabled = locked || saving
    const change = patch => setDraft(prev => advisorDraft(prev, patch))
    const models = groups.find(g => g.id === draft.provider)?.models ?? []
    const { body, error } = advisorChange(saved, draft, groups)
    const dirty = Boolean(body || error)
    const { quickRevoke, submitLabel } = advisorActions(saved, draft, dirty)
    const enabled = saved.mode !== 'off'
    const editing = draft.mode !== 'off'
    const bounds = limits[draft.mode]
    const hint = editing && advisorRouteHint(snapshot.status, groups, draft)
    React.useEffect(() => {
      if (hint && draft.consent) setDraft(prev => ({ ...prev, consent: false }))
    }, [hint, draft.consent])
    const submit = async next => {
      if (disabled) return
      const message = await channel.save(next)
      if (message && message !== 'catalogRetry' && mounted.current) reportFailure?.(t(message))
    }
    const choice = (field, values) => h('label', null, t(field === 'mode' ? 'trigger' : field),
      h('select', { disabled: disabled || !values.length, value: values.some(row => row.id === draft[field]) ? draft[field] : '', autoFocus: field === 'mode',
        onChange: e => change({ [field]: e.currentTarget.value }) },
        field !== 'mode' && h('option', { value: '', disabled: true }, t('choose')),
        values.map(({ id, text }) => h('option', { key: id, value: id }, text))))
    const status = updated && !dirty ? enabled ? t('applied') : t('revoked') : t('current')
    return h(React.Fragment, null,
      h('div', { role: 'status' }, saved.mode === 'off' && updated && !dirty ? status : `${status} · ${summary(t, saved)}`,
        enabled && h('div', null, h('small', null, `${saved.provider} / ${saved.model}`))),
      saved.lastReview && h('small', { role: 'status' }, t(saved.lastReview)),
      h('small', null, t('scope')),
      quickRevoke && h('button', { type: 'button', disabled, onClick: () => void submit(advisorDraft(saved, { mode: 'off' })) }, t('revoke')),
      choice('mode', ['off', 'tool', 'steps', 'time'].map(id => ({ id, text: t(id) }))),
      editing && h(React.Fragment, null,
        h('small', null, t(draft.mode + 'Hint')),
        bounds && h('label', null, `${t(draft.mode + 'Unit')} (${bounds[0]}–${bounds[1]})`,
          h('input', { type: 'number', inputMode: 'numeric', min: bounds[0], max: bounds[1], step: 1, disabled,
            'aria-invalid': error === 'range', value: draft.interval, onChange: e => change({ interval: e.currentTarget.value }) })),
        error === 'range' && h('small', { role: 'alert' }, t('range')),
        choice('provider', groups.map(g => ({ id: g.id, text: g.id }))),
        choice('model', models.map(m => ({ id: m.id, text: m.name && m.id !== m.name ? `${m.name} (${m.id})` : m.id }))),
        hint && h('small', { role: hint === 'directoryLoading' || hint === 'route' ? 'status' : 'alert' }, t(hint)),
        h('small', null, t('notice')),
        retry && draft === retry && h('small', { role: 'alert' }, t('catalogRetry')),
        dirty && h('label', { className: 'tml_advConsent' }, h('input', { type: 'checkbox', disabled: disabled || Boolean(hint) || !body && error !== 'consent',
          checked: draft.consent, onChange: e => setDraft({ ...draft, consent: e.currentTarget.checked }) }), t('consent'))),
      saving && h('progress', { 'aria-label': t('saving') }),
      h('div', { className: 'tml_advActions' },
        h('button', { type: 'button', disabled: saving, onClick: dismiss }, t(dirty ? 'cancel' : 'done')),
        submitLabel && h('button', { type: 'button', disabled: disabled || Boolean(hint) || !body, className: 'tml_advPrimary', onClick: () => void submit(draft) },
          t(saving ? 'saving' : submitLabel))))
  }
  function Detail({ channel, ...props }) {
    const { t } = props
    const { saved, status, updated, retry, message } = React.useSyncExternalStore(channel.subscribe, channel.getSnapshot)
    // The menu may already be mounted when a background review completes.
    React.useEffect(() => {
      const current = channel.getSnapshot()
      if (current.status === 'ready' && !current.retry) void channel.reload()
    }, [channel])
    const busy = status === 'loading' || status === 'saving'
    return h('div', { className: 'tml_advPane', 'aria-busy': busy }, style(),
      saved ? h(Editor, { ...props, channel, saved, retry, key: saved.revision, updated, saving: status === 'saving' }) :
        status === 'error' ? h(React.Fragment, null, h('div', { role: 'alert' }, t(message)),
          h('button', { type: 'button', autoFocus: true, onClick: channel.reload }, t('retry'))) :
          h(React.Fragment, null, h('div', { role: 'status' }, t('loading')), h('progress', { 'aria-label': t('loading') })))
  }
  function Option({ resolveAdvisor, ...props }) {
    const channel = props.openPane && resolveAdvisor()
    return channel ? h(Entry, { ...props, channel, key: channel.sessionId }) : null
  }
  function Pane({ resolveAdvisor, ...props }) {
    const channel = resolveAdvisor()
    return channel ? h(Detail, { ...props, channel, key: channel.sessionId }) : h('div', { role: 'alert' }, props.t('session'))
  }
  return { Option, Pane }
}
