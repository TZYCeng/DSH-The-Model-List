import { makeProjection } from './selector-models.mjs'
import { catalogGuard, confirmedSaveKey, disclosure, editDraftRow, saveReceipt } from './subagent-collapse.mjs'
import { subagentStrings } from './subagent-strings.mjs'

const DESCRIPTION_LIMIT = 160
const keyOf = row => JSON.stringify([row.provider, row.model])
const routeOf = ({ provider, model }) => ({ provider, model })

export const SUBAGENT_DICT = subagentStrings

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

export function SubagentDescriptions({ React, api, catalog, visibility, overrides, t }) {
  const h = React.createElement
  const state = React.useSyncExternalStore(api.subscribe, api.getSnapshot)
  const { snapshot } = state
  const [search, setSearch] = React.useState(null)
  const [local, setLocal] = React.useState(null)
  const [feedback, setFeedback] = React.useState(null)
  const [expanded, setExpanded] = React.useState(true)
  const list = disclosure(expanded, React.useId(), setExpanded)
  const shareId = React.useId(), promptId = React.useId(), titleId = React.useId(), pickerId = React.useId()
  const addButton = React.useRef(null)
  const identity = { epoch: state.epoch, instance: snapshot?.instance }
  const draft = belongs(local, state) ? local : null
  const { selected, retained, conflicts, patch } = project(snapshot, draft)
  const locked = state.status !== 'ready' || state.pending || state.refreshing || !snapshot?.writable
  const { blockAdd, blockSave } = catalogGuard(catalog, patch)
  const canAdd = !blockAdd && !locked && snapshot.nativeWritable && Array.isArray(catalog?.groups) &&
    (!visibility || Boolean(visibility.value))
  const picking = belongs(search, state) && Boolean(canAdd)
  // Native fallback rows may lack a kind. Subscribe only while this picker needs the manual kinds.
  const kinds = picking && catalog.source === 'catalog' && visibility?.value?.preferences?.takeover !== false ? overrides : null
  const subscribeKinds = React.useCallback(fn => kinds?.subscribe(fn, { selector: true }) ?? (() => {}), [kinds])
  const entries = React.useSyncExternalStore(subscribeKinds, () => kinds?.getSnapshot().entries)
  // Project new choices only, without a chat's current/default exceptions. Hidden saved rows stay editable.
  const choices = React.useMemo(() => picking ? makeProjection(visibility?.value, entries)({ groups: catalog.groups }).groups : null,
    [picking, visibility?.value, entries, catalog?.groups])
  const dirty = Object.keys(patch).length > 0
  const saveDisabled = locked || !dirty || blockSave
  const both = (patch.add || patch.remove) && (patch.edits || patch.enabled !== undefined || patch.injectIntoPrompt !== undefined)
  const flags = snapshot?.nativeAvailable
    ? [t(snapshot.nativeEnabled ? 'subagent.nativeOn' : 'subagent.nativeOff')]
    : snapshot ? [t('subagent.nativeUnavailable')] : []
  if (dirty || conflicts.size) flags.push(t('subagent.dirty'))
  const notice = belongs(feedback, state) ? feedback.key : null
  const receipt = saveReceipt(state.pending, notice)
  const message = receipt ? h('span', { className: 'mvp_sad_status', role: receipt.role }, t(receipt.key)) : null
  const listLabel = t(list.label, { count: selected.size })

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
    change(next => editDraftRow(next.rows, key, routeOf(route), original, before, snapshot.nativeRevision, select, text))
  }
  const forget = keys => change(next => {
    for (const key of keys) { next.rows.delete(key); delete next.switches[key] }
  })
  const save = async () => {
    if (saveDisabled || api.getSnapshot().pending) return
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
      setFeedback({ ...identity, key: confirmedSaveKey(conflicts) })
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
          edit(route, true); setExpanded(true); closeSearch()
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
      flags.length ? h('span', { className: 'mvp_sad_status' }, flags.join(' · ')) : null,
      !snapshot ? message : null),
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
        h('button', { ...list.toggle, className: 'mvp_groupTitle', 'aria-label': listLabel, title: listLabel },
          h('span', { className: 'mvp_chevron', 'aria-hidden': true }),
          h('span', { className: 'mvp_groupName' }, t('subagent.models', { count: selected.size }))),
        snapshot.nativeWritable ? h('button', { type: 'button', className: 'mvp_button', disabled: !canAdd, ref: addButton,
          'aria-label': t('subagent.add'), title: t('subagent.add'), 'aria-expanded': picking, 'aria-controls': picking ? pickerId : undefined,
          onClick: () => setSearch(picking ? null : { ...identity, query: '' }) }, '+') : null) : null,
      blockAdd && snapshot?.nativeWritable ? h('p', { className: 'mvp_sad_status', role: 'status' }, t('subagent.catalogStale')) : null,
      picking ? picker() : null,
      snapshot?.nativeAvailable ? h('div', { ...list.body, className: 'mvp_sad_list' }, modelList()) : null,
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
        h('button', { type: 'button', className: 'mvp_button mvp_button--accent', disabled: saveDisabled, onClick: save }, t('subagent.save')),
        draft ? h('button', { type: 'button', className: 'mvp_button mvp_button--quiet', disabled: state.pending,
          onClick: () => { setLocal(null); setFeedback(null); setSearch(null) } }, t('subagent.discard')) : null,
        message) : null))
}
