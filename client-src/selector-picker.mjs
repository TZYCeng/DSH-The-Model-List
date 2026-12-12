import { familyChoices, familyEnabled } from './selector-models.mjs'

const SLOT = 'conversation.input.model.options'
const NS = 'the-model-list.selector'
const DICT = {
  zh: { title: '按家族选模型', search: '搜索模型、家族或提供商', empty: '没有匹配的模型', unavailable: '暂无可用模型',
    failed: '无法切换模型，请重新打开菜单后重试。', account: 'DeepSeek 账号' },
  en: { title: 'Models by family', search: 'Search models, families or providers', empty: 'No matching models', unavailable: 'No models available',
    failed: 'Could not switch models. Reopen the menu and try again.', account: 'DeepSeek Account' },
}

// Never take over the single model seat: it also owns effort, busy, focus,
// failures, label extensions and child slots. This list lives in its root menu.
const CSS = `
.mvp_family { min-height:0; display:flex; flex-direction:column; font-size:13px; }
.mvp_family button { display:flex; align-items:center; gap:8px; min-height:32px; width:100%;
  padding:5px 7px; border:0; border-radius:6px; font:inherit; color:inherit;
  background:transparent; text-align:start; cursor:pointer; }
.mvp_family button:disabled { color:var(--dsw-alias-label-dimmed); cursor:default; }
.mvp_family button:focus-visible, .mvp_family button:not(:disabled):hover { background:var(--dsw-alias-interactive-bg-hover); }
.mvp_family button span:first-child { flex:1; min-width:0; overflow-wrap:anywhere; white-space:normal; }
.mvp_family input { min-width:0; width:100%; box-sizing:border-box; padding:6px 7px; background:transparent;
  color:inherit; font:inherit; font-size:12px; border:1px solid var(--dsw-alias-border-l1); border-radius:6px; }
.mvp_family_list { min-height:0; overflow:auto; overscroll-behavior:contain; max-height:min(176px,30dvh); }
.mvp_family_hint { padding:5px 7px; font-size:12px; color:var(--dsw-alias-label-caption); }
@media (pointer:coarse) { .mvp_family input { font-size:16px; } .mvp_family button { min-height:40px; } }
`

/** Resolve a displayed entry against the same live Session immediately before dispatch. */
export function selectFamilyRoute(directory, row) {
  const state = directory.store.getSnapshot()
  if (state.pending || state.status === 'selecting') return
  const group = state.groups.find(group => group.id === row.provider)
  const model = group?.models.find(model => model.id === row.id)
  if (!model) return
  if (state.current?.provider === group.id && state.current.model === model.id) return { ok: true }
  // Like the native ModelSelect.choose, do not carry the old route's effort.
  return directory.select({ provider: group.id, model: model.id })
}

function component(React, form) {
  const h = React.createElement
  function Choices({ picker, locked, reportFailure, dismiss, t, preferences }) {
    const directory = picker.directory
    const snapshot = React.useSyncExternalStore(fn => directory.store.subscribe(fn), () => directory.store.getSnapshot())
    const [open, expand] = React.useState(true)
    const [query, setQuery] = React.useState('')
    const toggle = React.useRef(null)
    const search = React.useRef(null)
    const list = React.useRef(null)
    const inFlight = React.useRef(false)
    const mounted = React.useRef(false)
    React.useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
    React.useEffect(() => {
      if (open) {
        if (!globalThis.matchMedia?.('(pointer: coarse)').matches) search.current?.focus()
        list.current?.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: 'nearest' })
      }
    }, [open])
    const families = React.useMemo(() => open ? familyChoices(snapshot, preferences, t('account')) : [], [open, snapshot, preferences, t])
    const disabled = locked || Boolean(snapshot.pending) || snapshot.status === 'selecting'
    const term = query.trim().toLowerCase()
    const sections = []
    const choose = async row => {
      if (disabled || inFlight.current || !familyEnabled(form.getSnapshot()?.value?.preferences)) return
      inFlight.current = true
      try {
        // Keep focus inside the parent menu while its busy state disables rows.
        search.current?.focus({ preventScroll: true })
        const result = picker.available() && await selectFamilyRoute(directory, row)
        if (!mounted.current) return
        if (result?.ok) dismiss()
        else reportFailure(result?.error?.message || t('failed'))
      } catch {
        if (mounted.current) reportFailure(t('failed'))
      } finally { inFlight.current = false }
    }
    for (const { family, rows } of families) {
      const visible = term ? rows.filter(row => `${family} ${row.provider} ${row.label} ${row.id}`.toLowerCase().includes(term)) : rows
      if (!visible.length) continue
      sections.push(h('div', { key: family, role: 'group', 'aria-label': family },
        h('div', { className: 'mvp_family_hint', 'aria-hidden': true }, family),
        visible.map(row => {
          const title = `${row.label} (${row.provider} / ${row.id})`
          return h('button', { key: row.key, type: 'button', role: 'menuitemradio', 'aria-label': title,
            'aria-checked': row.selected, disabled, title, onClick: () => { void choose(row) } },
          h('span', null, row.label), row.selected ? h('span', { 'aria-hidden': true }, '✓') : null)
        })))
    }
    const close = () => { expand(false); setQuery(''); toggle.current?.focus() }
    const onKeyDown = event => {
      if (!open) return
      if (event.nativeEvent?.isComposing) { event.stopPropagation(); return }
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation(); close()
      } else if (event.target === search.current && ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) {
        event.preventDefault(); event.stopPropagation()
        const rows = list.current?.querySelectorAll('button:not(:disabled)')
        if (!rows?.length) return
        if (event.key === 'Enter' && term && rows.length === 1) rows[0].click()
        else if (event.key === 'Enter') (list.current.querySelector('[aria-checked="true"]') ?? rows[0]).focus()
        else rows[event.key === 'ArrowUp' ? rows.length - 1 : 0].focus()
      }
    }
    return h('div', { className: 'mvp_family', onKeyDown, 'aria-busy': Boolean(snapshot.pending) }, h('style', null, CSS),
      h('button', { type: 'button', role: 'menuitem', disabled, ref: toggle, 'aria-expanded': open,
        onClick: () => open ? close() : expand(true) }, h('span', null, t('title')), h('span', { 'aria-hidden': true }, open ? '⌃' : '⌄')),
      open && h('input', { type: 'search', ref: search, readOnly: disabled, placeholder: t('search'), 'aria-label': t('search'),
        value: query, onChange: event => setQuery(event.target.value) }),
      open && h('div', { ref: list, className: 'mvp_family_list' }, sections.length ? sections :
        h('div', { role: 'status', className: 'mvp_family_hint' }, t(term ? 'empty' : 'unavailable'))))
  }
  return function FamilyPicker(props) {
    const preferences = React.useSyncExternalStore(fn => form.subscribe(fn), () => form.getSnapshot()?.value?.preferences)
    return familyEnabled(preferences) && props.picker ? h(Choices, { ...props, preferences }) : null
  }
}

export function installFamilyPicker(scope, form) {
  const { slots, locale, sessions, modelDirectories } = scope
  scope.effect(() => locale.register(NS, DICT), 'the-model-list: family picker dictionary')
  slots.inject(SLOT, () => slots.register({ name: SLOT, id: NS, locale: NS,
    inject: sessionId => {
      try {
        if (sessions.subagentAddress(sessionId) !== undefined) return { picker: null }
        const directory = modelDirectories.directoryFor(sessionId)
        return { picker: { directory, available: () => sessions.subagentAddress(sessionId) === undefined &&
          modelDirectories.directoryFor(sessionId) === directory } }
      } catch { return { picker: null } }
    },
  }, component(require('react'), form)))
}
