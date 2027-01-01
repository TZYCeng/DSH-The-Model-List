import { overrideIdentity } from './catalog-store.mjs'
import { useSource } from './hooks.mjs'
import { makeProjection } from './selector-models.mjs'

const React = require('react')
const h = React.createElement
const DESCRIPTION_LIMIT = 160
const keyOf = row => overrideIdentity(row.provider, row.model)
const routeOf = ({ provider, model }) => ({ provider, model })

export const SUBAGENT_DICT = {
  zh: {
    'subagent.title': '子智能体模型与描述',
    'subagent.nativeOn': '原生选择已开启',
    'subagent.nativeOff': '原生选择已关闭',
    'subagent.nativeUnavailable': '原生模型选择不可用',
    'subagent.deliveryPaused': '已暂停：原生模型选择不可用。',
    'subagent.models': '已选 {count} 个模型',
    'subagent.add': '添加模型',
    'subagent.addNamed': '添加 {provider} / {model}',
    'subagent.removeModel': '移除 {provider} / {model}，保留描述',
    'subagent.search': '搜索模型或服务商',
    'subagent.noMatches': '没有可添加的匹配模型。',
    'subagent.empty': '点 + 从模型目录添加。',
    'subagent.clearLast': '保存后将关闭原生模型选择，已存描述会保留。',
    'subagent.dirty': '未保存',
    'subagent.loading': '正在读取设置…',
    'subagent.loadFailed': '无法读取子智能体设置。',
    'subagent.retry': '重新读取',
    'subagent.sharing': '在工具结果中显示描述',
    'subagent.shareHelp': '将描述附在 list_subagent_models 的查询结果中。',
    'subagent.promptInjection': '调用前注入上下文',
    'subagent.promptHelp': '将描述放入主 Agent 的系统提示，无需先查询工具。',
    'subagent.sessionScope': '仅向主 Agent 提供已授权模型的描述。旧版 DSH 可能需新建会话才能使用新增模型。',
    'subagent.nativeSetup': '保存模型不会开启原生选择。可在「插件 → 子智能体设置 → 模型选择」开启。',
    'subagent.description': '{provider} / {model} 的擅长任务',
    'subagent.placeholder': '擅长任务，例如代码审查、版式设计',
    'subagent.save': '保存',
    'subagent.saving': '正在保存…',
    'subagent.saved': '已保存',
    'subagent.discard': '放弃草稿',
    'subagent.discardStale': '清除冲突草稿',
    'subagent.retained': '未选模型的描述（{count}）',
    'subagent.remove': '删除描述',
    'subagent.removeNamed': '删除 {provider} / {model} 的描述',
    'subagent.limit': '描述数量已达上限。请清理旧描述后再保存。',
    'subagent.catalog': '无法核实新增模型，请刷新模型目录并重新选择。',
    'subagent.stale': '设置有变动，请核对最新内容。',
    'subagent.draftStale': '{count} 项草稿与最新设置冲突，不会保存。',
    'subagent.saveFailed': '未能确认保存结果，请重新读取后核对。',
    'subagent.separate': '模型与描述设置分两步保存，可能仅部分成功。',
    'subagent.partial': '模型列表已写入，描述和开关未确认。请核对后再保存剩余修改。',
    'subagent.nativeUnconfirmed': '模型列表写入未确认，未继续保存描述或开关。请核对最新设置。',
    'subagent.previousHost': '连接已切换，之前的保存结果未确认。',
    'subagent.readOnly': '当前设置只读。',
  },
  en: {
    'subagent.title': 'Subagent models and notes',
    'subagent.nativeOn': 'Native selection on',
    'subagent.nativeOff': 'Native selection off',
    'subagent.nativeUnavailable': 'Native model selection unavailable',
    'subagent.deliveryPaused': 'Paused: native model selection is unavailable.',
    'subagent.models': '{count} selected',
    'subagent.add': 'Add model',
    'subagent.addNamed': 'Add {provider} / {model}',
    'subagent.removeModel': 'Remove {provider} / {model} and keep its note',
    'subagent.search': 'Search models or providers',
    'subagent.noMatches': 'No matching models to add.',
    'subagent.empty': 'Use + to add a model from the catalog.',
    'subagent.clearLast': 'Saving will turn off native selection and keep existing notes.',
    'subagent.dirty': 'Unsaved',
    'subagent.loading': 'Reading settings…',
    'subagent.loadFailed': 'Could not read subagent settings.',
    'subagent.retry': 'Reload',
    'subagent.sharing': 'Show notes in tool results',
    'subagent.shareHelp': 'Include notes in list_subagent_models results.',
    'subagent.promptInjection': 'Inject notes before tool calls',
    'subagent.promptHelp': 'Include notes in the main Agent’s system prompt without a tool lookup.',
    'subagent.sessionScope': 'Notes appear only for currently authorized models. Older DSH versions may require a new session for added models.',
    'subagent.nativeSetup': 'Saving models does not enable selection. Turn it on in Plugins → Subagent settings → Model selection.',
    'subagent.description': 'Task strengths for {provider} / {model}',
    'subagent.placeholder': 'Task strengths, e.g. code review or layout design',
    'subagent.save': 'Save',
    'subagent.saving': 'Saving…',
    'subagent.saved': 'Saved',
    'subagent.discard': 'Discard draft',
    'subagent.discardStale': 'Clear conflicting drafts',
    'subagent.retained': 'Notes for deselected models ({count})',
    'subagent.remove': 'Delete note',
    'subagent.removeNamed': 'Delete the note for {provider} / {model}',
    'subagent.limit': 'The note limit is reached. Delete old notes before saving.',
    'subagent.catalog': 'Could not verify a new model. Refresh the catalog and select it again.',
    'subagent.stale': 'Settings changed. Review the current values.',
    'subagent.draftStale': '{count} conflicting changes will not be saved.',
    'subagent.saveFailed': 'Could not confirm the save. Reload and check the result.',
    'subagent.separate': 'Models and note settings are saved separately. One step may fail.',
    'subagent.partial': 'Model list saved. Notes and switches not confirmed. Review before saving remaining changes.',
    'subagent.nativeUnconfirmed': 'Model list not confirmed. Notes and switches were not submitted. Check the current settings.',
    'subagent.previousHost': 'The connection changed before the save was confirmed.',
    'subagent.readOnly': 'These settings are read-only.',
  },
}

const belongs = (draft, state) => draft && draft.epoch === state.epoch && draft.instance === state.snapshot?.instance

// Replay local intent only over unchanged fields. After a partial save, changes
// already reflected by the Host must not be sent a second time.
function project(snapshot, draft) {
  const selected = new Map((snapshot?.routes ?? []).map(row => [keyOf(row), row]))
  const retained = new Map((snapshot?.retained ?? []).map(row => [keyOf(row), row]))
  const conflicts = new Set(), patch = {}
  for (const [key, row] of draft?.rows ?? []) {
    const route = routeOf(row)
    const current = selected.get(key) ?? retained.get(key) ?? { ...route, description: '' }
    const membership = selected.has(key) !== row.selected
    const description = row.description.trim()
    if (!snapshot.nativeAvailable || (membership && (row.wasSelected === row.selected || row.nativeRevision !== snapshot.nativeRevision || !snapshot.nativeWritable)) ||
        (current.description !== row.before && current.description !== description)) {
      conflicts.add(key)
      if (selected.has(key) && row.selected) selected.set(key, { ...route, description: row.description })
      continue
    }
    if (membership) (patch[row.selected ? 'add' : 'remove'] ??= []).push(route)
    if (description !== current.description) (patch.edits ??= []).push({ ...route, description })
    if (row.selected) {
      retained.delete(key)
      selected.set(key, { ...route, description: row.description })
    } else {
      selected.delete(key)
      if (description) retained.set(key, { ...route, description })
      else retained.delete(key)
    }
  }
  for (const [field, value] of Object.entries(draft?.switches ?? {})) {
    if (snapshot[field] === value) continue
    if (typeof snapshot[field] !== 'boolean' || (value && !snapshot.nativeAvailable)) conflicts.add(field)
    else patch[field] = value
  }
  return { selected, retained, conflicts, patch }
}

function availableModels(groups, selected, query) {
  const tokens = query.trim().toLowerCase().split(/\s+/)
  const results = new Map()
  for (const group of groups ?? []) {
    if (typeof group?.id !== 'string' || !group.id || !Array.isArray(group.models)) continue
    for (const item of group.models) {
      if (typeof item?.id !== 'string' || !item.id) continue
      const route = { provider: group.id, model: item.id }
      const key = keyOf(route)
      if (selected.has(key) || results.has(key)) continue
      const search = [group.id, group.name, item.id, item.name, `${group.id}/${item.id}`].join(' ').toLowerCase()
      if (tokens.every(part => search.includes(part))) results.set(key, route)
    }
  }
  return results
}

export function SubagentDescriptions({ api, catalog, visibility, overrides, t }) {
  const state = useSource(api)
  const { snapshot } = state
  const [search, setSearch] = React.useState(null)
  const [local, setLocal] = React.useState(null)
  const [feedback, setFeedback] = React.useState(null)
  const shareId = React.useId(), promptId = React.useId(), titleId = React.useId(), pickerId = React.useId()
  const addButton = React.useRef(null)
  const identity = { epoch: state.epoch, instance: snapshot?.instance }
  const draft = belongs(local, state) ? local : null
  const { selected, retained, conflicts, patch } = project(snapshot, draft)
  const locked = state.status !== 'ready' || state.pending || state.refreshing || !snapshot?.writable
  const canAdd = !locked && snapshot.nativeWritable && Array.isArray(catalog?.groups) &&
    (catalog.epoch === undefined || catalog.epoch === state.epoch) && (!visibility || Boolean(visibility.value))
  const picking = belongs(search, state) && Boolean(canAdd)
  // Native fallback rows may lack a kind. Subscribe only while this picker needs the manual kinds.
  const kinds = picking && catalog.source === 'catalog' && visibility?.value?.preferences?.takeover !== false ? overrides : null
  const subscribeKinds = React.useCallback(fn => kinds?.subscribe(fn, { selector: true }) ?? (() => {}), [kinds])
  const entries = React.useSyncExternalStore(subscribeKinds, () => kinds?.getSnapshot().entries)
  // Project new choices only, without a chat's current/default exceptions. Hidden saved rows stay editable.
  const choices = React.useMemo(() => picking ? makeProjection(visibility?.value, entries)({ groups: catalog.groups }).groups : null,
    [picking, visibility?.value, entries, catalog?.groups])
  const dirty = Object.keys(patch).length > 0
  const both = (patch.add || patch.remove) && (patch.edits || patch.enabled !== undefined || patch.injectIntoPrompt !== undefined)
  const flags = snapshot?.nativeAvailable
    ? [t(snapshot.nativeEnabled ? 'subagent.nativeOn' : 'subagent.nativeOff')]
    : snapshot ? [t('subagent.nativeUnavailable')] : []
  if (dirty || conflicts.size) flags.push(t('subagent.dirty'))
  const notice = belongs(feedback, state) ? feedback.key : null

  const change = update => {
    if (locked || api.getSnapshot().pending) return
    setFeedback(null)
    setLocal(previous => {
      const base = belongs(previous, state) ? previous : null
      const next = { ...identity, rows: new Map(base?.rows), switches: { ...base?.switches } }
      update(next)
      return next.rows.size || Object.keys(next.switches).length ? next : null
    })
  }
  const edit = (route, select, text) => {
    const key = keyOf(route)
    if (conflicts.has(key)) return
    const original = snapshot.routes.find(row => keyOf(row) === key)
    const before = (original ?? snapshot.retained?.find(row => keyOf(row) === key))?.description ?? ''
    const description = text ?? before
    change(next => {
      if (Boolean(original) === select && description === before) next.rows.delete(key)
      else next.rows.set(key, { ...routeOf(route), before, wasSelected: Boolean(original),
        selected: select, description, nativeRevision: snapshot.nativeRevision })
    })
  }
  const forget = keys => change(next => {
    for (const key of keys) { next.rows.delete(key); delete next.switches[key] }
  })
  const save = async () => {
    if (locked || !dirty || api.getSnapshot().pending) return
    setFeedback(null)
    setSearch(null)
    try {
      await api.save(patch, state)
      setLocal(previous => {
        if (previous !== draft) return previous
        if (!conflicts.size) return null
        return { ...draft, rows: new Map([...draft.rows].filter(([key]) => conflicts.has(key))),
          switches: Object.fromEntries(Object.entries(draft.switches).filter(([key]) => conflicts.has(key))) }
      })
      setFeedback({ ...identity, key: 'subagent.saved' })
    } catch (error) {
      const key = error?.code === 'subagent-descriptions/partial' ? 'subagent.partial'
        : error?.code === 'subagent-descriptions/native-unconfirmed' ? 'subagent.nativeUnconfirmed'
        : error?.code === 'subagent-descriptions/catalog' ? 'subagent.catalog'
        : error?.code === 'subagent-descriptions/limit' ? 'subagent.limit'
        : error?.status === 409 ? 'subagent.stale' : 'subagent.saveFailed'
      setFeedback({ ...identity, key })
    }
  }
  const reload = () => { setFeedback(null); void api.load({ supersede: true }) }
  const deliverySwitch = (id, label, help, field) => {
    const checked = patch[field] ?? snapshot[field]
    const disabled = locked || conflicts.has(field) || (!checked && !snapshot.nativeAvailable)
    return h('div', { className: 'mvp_sad_share' },
      h('span', { id, title: t(help) }, t(label)),
      h('span', { id: id + '-help', hidden: true }, t(help)),
      h('button', { type: 'button', role: 'switch', className: 'mvp_switch', 'aria-labelledby': id,
        'aria-describedby': id + '-help', 'aria-checked': checked, disabled,
        onClick: () => { if (!disabled) change(next => {
          if (snapshot[field] === !checked) delete next.switches[field]
          else next.switches[field] = !checked
        }) } }, h('span', { className: 'mvp_thumb' })))
  }
  const closeSearch = () => { setSearch(null); addButton.current?.focus() }
  const picker = () => {
    const options = availableModels(choices, selected, search.query)
    return h('div', { id: pickerId, className: 'mvp_sad_picker', onKeyDown: event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSearch() }
    } },
    h('input', { type: 'search', className: 'mvp_sad_input mvp_sad_search', autoFocus: true, value: search.query,
      placeholder: t('subagent.search'), 'aria-label': t('subagent.search'),
      onChange: event => setSearch({ ...identity, query: event.currentTarget.value }) }),
    options.size ? h('div', { className: 'mvp_sad_candidates' }, [...options].map(([key, route]) =>
      h('button', { key, type: 'button', className: 'mvp_button mvp_button--quiet', disabled: conflicts.has(key),
        'aria-label': t('subagent.addNamed', route), onClick: () => {
          edit(route, true, draft?.rows.get(key)?.description); closeSearch()
        } }, h('span', null, route.model), h('small', null, route.provider))))
      : h('p', { className: 'mvp_sad_status', role: 'status' }, t('subagent.noMatches')))
  }
  const modelList = () => selected.size
    ? h('div', { className: 'mvp_sad_models' }, [...selected].map(([key, row]) => {
      const { provider, model, description } = row
      const conflicted = conflicts.has(key)
      const removeLabel = t('subagent.removeModel', { provider, model })
      return h('div', { key, className: 'mvp_sad_row mvp_sad_choice' },
        h('span', { className: 'mvp_sad_model' }, h('strong', null, model), h('small', null, provider)),
        h('input', { type: 'text', className: 'mvp_sad_input', 'aria-label': t('subagent.description', { provider, model }),
          maxLength: DESCRIPTION_LIMIT, placeholder: t('subagent.placeholder'), disabled: locked || conflicted,
          'aria-invalid': conflicted || undefined, value: description, onChange: event => edit(row, true, event.currentTarget.value) }),
        snapshot.nativeWritable ? h('button', { type: 'button', className: 'mvp_button mvp_button--quiet mvp_sad_remove',
          title: removeLabel, 'aria-label': removeLabel, disabled: locked || conflicted, onClick: () => edit(row, false) }, '×') : null)
    })) : canAdd ? h('p', { className: 'mvp_sad_status' }, t('subagent.empty')) : null

  return h('section', { className: 'mvp_card', 'aria-labelledby': titleId },
    h('div', { className: 'mvp_sad_head' },
      h('strong', { className: 'mvp_cardTitle', id: titleId }, t('subagent.title')),
      flags.length ? h('span', { className: 'mvp_sad_status' }, flags.join(' · ')) : null),
    h('div', { className: 'mvp_sad_body' },
      !snapshot && state.status !== 'error' ? h('p', { className: 'mvp_sad_status', role: 'status' }, t('subagent.loading')) : null,
      snapshot ? deliverySwitch(shareId, 'subagent.sharing', 'subagent.shareHelp', 'enabled') : null,
      typeof snapshot?.injectIntoPrompt === 'boolean'
        ? deliverySwitch(promptId, 'subagent.promptInjection', 'subagent.promptHelp', 'injectIntoPrompt') : null,
      snapshot ? h('p', { className: 'mvp_sad_status' },
        t(!snapshot.nativeAvailable
          ? snapshot.enabled || snapshot.injectIntoPrompt ? 'subagent.deliveryPaused' : 'subagent.nativeUnavailable'
          : !snapshot.nativeEnabled ? 'subagent.nativeSetup' : selected.size ? 'subagent.sessionScope' : 'subagent.clearLast')) : null,
      snapshot && !snapshot.writable ? h('p', { className: 'mvp_sad_status' }, t('subagent.readOnly')) : null,
      snapshot?.nativeAvailable ? h('div', { className: 'mvp_sad_select' },
        h('span', null, t('subagent.models', { count: selected.size })),
        snapshot.nativeWritable ? h('button', { type: 'button', className: 'mvp_button', disabled: !canAdd, ref: addButton,
          'aria-label': t('subagent.add'), title: t('subagent.add'), 'aria-expanded': picking, 'aria-controls': picking ? pickerId : undefined,
          onClick: () => setSearch(picking ? null : { ...identity, query: '' }) }, '+') : null) : null,
      picking ? picker() : null,
      snapshot?.nativeAvailable ? modelList() : null,
      retained.size ? h('details', { className: 'mvp_details' },
        h('summary', null, t('subagent.retained', { count: retained.size })),
        h('div', { className: 'mvp_sad_models' }, [...retained].map(([key, row]) =>
          h('div', { className: 'mvp_sad_row', key },
            h('span', { className: 'mvp_sad_model' }, h('strong', null, row.model), h('small', null, row.provider), h('span', null, row.description)),
            h('div', { className: 'mvp_sad_actions' }, h('button', { type: 'button', className: 'mvp_button',
              'aria-label': t('subagent.removeNamed', routeOf(row)), disabled: locked || conflicts.has(key),
              onClick: () => edit(row, false, '') }, t('subagent.remove'))),
          )))) : null,
      conflicts.size ? h('div', { className: 'mvp_sad_actions' },
        h('span', { role: 'alert' }, t('subagent.draftStale', { count: conflicts.size })),
        h('button', { type: 'button', className: 'mvp_button', disabled: locked,
          onClick: () => forget(conflicts) }, t('subagent.discardStale'))) : null,
      state.status === 'error' ? h('div', { className: 'mvp_sad_actions', role: 'alert' }, t('subagent.loadFailed'),
        h('button', { type: 'button', className: 'mvp_button', onClick: reload }, t('subagent.retry'))) : null,
      state.lostReply ? h('div', { className: 'mvp_sad_actions', role: 'alert' }, t('subagent.previousHost'),
        h('button', { type: 'button', className: 'mvp_button mvp_button--quiet', onClick: api.clearLostReply }, t('page.dismissReceipt'))) : null,
      both ? h('p', { className: 'mvp_sad_status' }, t('subagent.separate')) : null,
      snapshot ? h('div', { className: 'mvp_sad_actions' },
        h('button', { type: 'button', className: 'mvp_button mvp_button--accent', disabled: locked || !dirty, onClick: save }, t('subagent.save')),
        draft ? h('button', { type: 'button', className: 'mvp_button mvp_button--quiet', disabled: state.pending,
          onClick: () => { setLocal(null); setFeedback(null); setSearch(null) } }, t('subagent.discard')) : null,
        state.pending || notice ? h('span', { className: 'mvp_sad_status', role: notice && notice !== 'subagent.saved' ? 'alert' : 'status' },
          t(state.pending ? 'subagent.saving' : notice)) : null) : null))
}
