import { familyChoices, familyEnabled } from './selector-family.mjs'
import { modelFamily, OTHER_FAMILY } from './model-family.mjs'

const SLOT = 'conversation.input.model.options'
const NS = 'the-model-list.selector'
const DICT = {
  zh: { title: '按家族选模型', search: '搜索模型、家族或提供商…', empty: '没有匹配的模型', unavailable: '暂无可用模型',
    back: '返回模型菜单', clear: '清空搜索', other: '未分类', loading: '正在加载模型…',
    failed: '无法切换模型，请重新打开菜单后重试。', account: 'DeepSeek 账号' },
  en: { title: 'Models by family', search: 'Search models, families or providers…', empty: 'No matching models', unavailable: 'No models available',
    back: 'Back to model menu', clear: 'Clear search', other: 'Unclassified', loading: 'Loading models…',
    failed: 'Could not switch models. Reopen the menu and try again.', account: 'DeepSeek Account' },
}
const otherSearchTerms = [OTHER_FAMILY, ...Object.values(DICT).map(labels => labels.other)].join(' ')

// The slot outlet uses display:contents. Order only our own cell; keep DSH's native
// menu, model picker, effort control, and other contributions mounted and intact.
const CSS = `
.mvp_family{order:-1;display:flex;flex-direction:column;min-height:0;min-width:0;flex:0 1 auto;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px}
.mvp_family button{box-sizing:border-box;display:flex;align-items:center;gap:6px;border:none;border-radius:var(--dsw-radius-md,8px);font:inherit;color:inherit;text-align:start;background:transparent;cursor:pointer;outline:none}
.mvp_family button:disabled{cursor:default;color:var(--dsw-alias-label-dimmed)}
.mvp_family button:focus-visible,.mvp_family button:not(:disabled):hover,.mvp_family button[data-highlighted]:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.mvp_family svg{flex:none;pointer-events:none}
.mvp_family .mvp_familyCell{padding:0 8px;height:34px;min-width:100%;white-space:nowrap}
.mvp_familyCell svg{color:var(--dsw-alias-menu-icon)}
.mvp_familyValue{flex:1 1 auto;min-width:0;text-align:end;color:var(--dsw-alias-label-tertiary);overflow:hidden;text-overflow:ellipsis}
/* MenuSurface paints its material and platform backing as sibling elements.
   Preserve both. Only the native root buttons yield to our drilled pane. */
[role=menu]:has(> [data-slot="conversation.input.model.options"] .mvp_family[data-pane=list]),
.mvp_family[data-pane=list]{
  --mvp-family-fill:var(--dsw-menu-surface-fill,var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-1)));
  background-color:var(--dsw-alias-bg-overlay,var(--dsw-alias-bg-layer-1));
  background-color:rgb(from var(--mvp-family-fill) r g b / 1);
}
[role=menu]:has(> [data-slot="conversation.input.model.options"] .mvp_family[data-pane=list]) > button[role=menuitem],
[data-slot="conversation.input.model.options"]:has(.mvp_family[data-pane=list]) > :not(.mvp_family):not(:has(.mvp_family)){display:none!important}
.mvp_family[data-pane=list]{box-sizing:border-box;inline-size:min(376px,calc(100vw - 36px));max-inline-size:100%;max-block-size:min(350px,calc(100dvh - 106px));overflow:hidden}
.mvp_familySearch{display:flex;align-items:center;flex:none;margin:2px 0 4px;gap:3px;padding:0 2px}
.mvp_familySearch button{justify-content:center;flex:0 0 26px;width:26px;height:28px;padding:0;color:var(--dsw-alias-label-secondary)}
.mvp_familySearch input{flex:1;min-width:0;padding:5px 7px;box-sizing:border-box;border:0;border-radius:var(--dsw-radius-sm,6px);line-height:18px;background:transparent;color:inherit;font-family:inherit;font-size:12px;outline:none}
.mvp_familySearch input:focus-visible{box-shadow:inset 0 0 0 1px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}
.mvp_familySearch input::placeholder{color:var(--dsw-alias-label-caption)}
.mvp_familyList{flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain;scroll-padding-block-start:24px;overflow-x:hidden}
.mvp_familyGroup+.mvp_familyGroup{margin-top:4px}
.mvp_familyHeading{position:sticky;inset-block-start:0;z-index:1;background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-module-platform));color:var(--dsw-alias-label-tertiary);font-size:11px;font-weight:500;line-height:18px;padding:2px 7px;border-radius:var(--dsw-radius-sm,6px)}
.mvp_family .mvp_familyOption{width:100%;min-width:0;min-height:34px;padding:5px 7px;line-height:18px}
.mvp_familyOption span:first-child{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mvp_family .mvp_familyOption[aria-checked=true]:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-brand-primary) 20%,transparent);color:var(--dsw-alias-label-primary)}
@supports (color:contrast-color(white)){
  .mvp_family .mvp_familyOption[aria-checked=true]:not(:disabled){background:var(--dsw-alias-brand-primary);color:contrast-color(var(--dsw-alias-brand-primary))}
}
.mvp_familyEmpty{padding:8px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
@media (pointer:coarse){.mvp_familySearch input{font-size:16px}.mvp_family .mvp_familyOption{min-height:40px}}
`

export function selectFamilyRoute(directory, row) {
  const state = directory.store.getSnapshot()
  if (state.pending || state.status === 'selecting') return
  const group = state.groups.find(group => group.id === row.provider)
  const model = group?.models.find(model => model.id === row.id)
  if (!model) return
  if (state.current?.provider === group.id && state.current.model === model.id) return { ok: true }
  return directory.select({ provider: group.id, model: model.id })
}

/** A search result's selection key always identifies a provider/model pair, not a family. */
export function familySearch(families, query) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const groups = [], rows = []
  for (const {family, rows: choices} of families) {
    const familyTerms = family === OTHER_FAMILY ? otherSearchTerms : family
    const matches = terms.length ? choices.filter(row => {
      const text = `${familyTerms} ${row.provider} ${row.label} ${row.id}`.toLowerCase()
      return terms.every(term => text.includes(term))
    }) : choices
    if (!matches.length) continue
    groups.push({ family, start: rows.length, rows:matches })
    rows.push(...matches)
  }
  return { groups, rows }
}

export function familyCursor(rows, key, query) {
  if (!rows.length) return -1
  const index = key ? rows.findIndex(row => row.key === key) : query.trim() ? 0 : rows.findIndex(row => row.selected)
  return Math.max(index, 0)
}

export function familySubmitKey(event, search, list, active, disabled) {
  if (!event.target || (event.target !== search && event.target !== list)) return false
  if (event.key === 'Enter') return true
  return event.key === 'Tab' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !disabled && Boolean(active)
}

function component(React, form, featureStore, originalModel) {
  const h = React.createElement
  const glyph = (path, size = 14) => h('svg', { width:size, height:size, viewBox:'0 0 16 16', fill:'none',
    stroke:'currentColor', strokeWidth:1.6, strokeLinecap:'round', strokeLinejoin:'round', 'aria-hidden':true, focusable:false }, h('path', { d:path }))
  function Choices({ picker, locked, reportFailure, dismiss, t, preferences }) {
    const directory = picker.directory
    const snapshot = React.useSyncExternalStore(fn => directory.store.subscribe(fn), () => directory.store.getSnapshot())
    const [open, expand] = React.useState(false)
    const [query, setQuery] = React.useState('')
    const [highlight, setHighlight] = React.useState(null)
    const pane = React.useRef(null), toggle = React.useRef(null), search = React.useRef(null), list = React.useRef(null)
    const inFlight = React.useRef(false), mounted = React.useRef(false), returning = React.useRef(false)
    const scrollToActive = React.useRef(true)
    const id = React.useId()
    const disabled = locked || Boolean(snapshot.pending) || snapshot.status === 'selecting'
    const current = snapshot.current
    const currentName = snapshot.groups.find(g => g.id === current?.provider)?.models.find(m => m.id === current?.model)?.name
    const label = family => family === OTHER_FAMILY ? t('other') : family
    const account = t('account')
    const families = React.useMemo(() => open ? familyChoices(snapshot, preferences, account, originalModel) : [], [open, snapshot, preferences, account])
    const { groups, rows } = React.useMemo(() => familySearch(families, query), [families, query])
    const cursor = familyCursor(rows, highlight, query)
    const active = rows[cursor]
    React.useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
    React.useLayoutEffect(() => {
      const node = pane.current
      return () => {
        // A live uninstall can remove the focused pane while its host menu stays open.
        if (!node?.contains(document.activeElement)) return
        const menu = node.closest('[role=menu]')
        queueMicrotask(() => {
          if (!menu?.isConnected || node.isConnected || document.activeElement !== document.body) return
          menu.querySelector('button[role=menuitem]:not(:disabled)')?.focus({ preventScroll:true })
        })
      }
    }, [])
    React.useLayoutEffect(() => {
      if (open) {
        const coarse = globalThis.matchMedia?.('(pointer: coarse)')?.matches
        const target = coarse ? list.current : search.current
        target?.focus({ preventScroll:true })
      } else if (returning.current) {
        returning.current = false
        toggle.current?.focus({ preventScroll:true })
      }
    }, [open])
    React.useLayoutEffect(() => {
      if (!open || cursor < 0 || !scrollToActive.current) return
      list.current?.querySelector('[data-highlighted]')?.scrollIntoView({block:'nearest'})
    }, [open, cursor, query, active?.key])
    const show = () => {
      if (disabled) return
      scrollToActive.current = true
      setQuery(''); setHighlight(null); expand(true)
    }
    const back = () => {
      returning.current = true
      expand(false); setQuery(''); setHighlight(null)
    }
    const changeQuery = text => {
      scrollToActive.current = true
      setQuery(text); setHighlight(null)
      if (list.current) list.current.scrollTop = 0
    }
    const choose = async row => {
      if (!row || disabled || inFlight.current) return
      inFlight.current = true
      try {
        if (search.current !== document.activeElement) list.current?.focus({ preventScroll:true })
        const result = picker.available() && await selectFamilyRoute(directory, row)
        if (!mounted.current) return
        if (result?.ok) dismiss()
        else reportFailure(result?.error?.message || t('failed'))
      } catch { if (mounted.current) reportFailure(t('failed')) }
      finally { inFlight.current = false }
    }
    const onKeyDown = event => {
      if (!open) return
      // Keep the parent menu's own shortcut handlers from moving focus to hidden controls.
      event.stopPropagation()
      if (event.nativeEvent?.isComposing || event.isComposing) return
      if (event.key === 'Escape' || event.key === 'ArrowLeft' && event.target !== search.current) {
        event.preventDefault(); back(); return
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        if (disabled || !rows.length) return
        const direction = event.key === 'ArrowDown' ? 1 : -1
        scrollToActive.current = true
        setHighlight(rows[(cursor + direction + rows.length) % rows.length].key)
        search.current?.focus({preventScroll:true})
      } else if (familySubmitKey(event, search.current, list.current, active, disabled || inFlight.current)) {
        event.preventDefault()
        if (!disabled && active) void choose(active)
      }
    }
    const root = { ref:pane, className:'mvp_family', 'data-pane':open ? 'list' : 'root', onKeyDown, 'aria-busy':Boolean(snapshot.pending) }
    if (!open) return h('div', root, h('style', null, CSS),
      h('button', { type:'button', role:'menuitem', className:'mvp_familyCell', disabled, ref:toggle,
        'aria-haspopup':'menu', 'aria-expanded':false, onClick:show,
        onKeyDown:event => { if (event.key === 'ArrowRight') { event.preventDefault(); show() } } },
        h('span',null,t('title')), h('span',{className:'mvp_familyValue'},current ? label(modelFamily(current.model,currentName)) : ''),
        glyph('M6 3.5 10.5 8 6 12.5',12)))
    return h('div', root, h('style', null, CSS),
      h('div',{className:'mvp_familySearch'},
        h('button',{type:'button','aria-label':t('back'),title:t('back'),onClick:back},glyph('M10 3.5 5.5 8 10 12.5')),
        h('input',{type:'text',role:'searchbox',ref:search,readOnly:disabled,autoComplete:'off',spellCheck:false,
          'aria-controls':id,'aria-activedescendant':active ? id+'-'+cursor : undefined,
          placeholder:t('search'),'aria-label':t('search'),value:query,onChange:e=>changeQuery(e.currentTarget.value)}),
        query ? h('button',{type:'button','aria-label':t('clear'),onClick:()=>{changeQuery('');search.current?.focus()}},glyph('M4 4 12 12 M12 4 4 12')) : null),
      h('div',{ref:list,id,className:'mvp_familyList scrollable',role:'menu',tabIndex:-1,'aria-label':t('title')},
        groups.length ? groups.map(({family,rows:choices,start}) => h('div', {className:'mvp_familyGroup',key:family,role:'group','aria-label':label(family)},
          h('div',{className:'mvp_familyHeading','aria-hidden':true},label(family)),
          choices.map((row,i)=>{
            const title = `${row.label} (${row.provider} / ${row.id})`
            return h('button',{key:row.key,id:id+'-'+(start+i),type:'button',className:'mvp_familyOption',role:'menuitemradio',tabIndex:-1,
              disabled,title,'aria-label':title,'aria-checked':row.selected,'data-highlighted':cursor === start+i ? '' : undefined,
              onMouseMove:()=>{ if (!disabled && cursor !== start+i) {scrollToActive.current=false;setHighlight(row.key)} },
              onClick:()=>{void choose(row)}},h('span',null,row.label),row.selected ? glyph('M2.5 8 6.2 11.7 13.5 4.3') : null)
          }))) : h('div',{role:'status',className:'mvp_familyEmpty'},t(snapshot.status==='loading' ? 'loading' : query.trim() ? 'empty' : 'unavailable'))))
  }
  return function FamilyPicker(props) {
    const preferences = React.useSyncExternalStore(fn => form.subscribe(fn), () => form.getSnapshot()?.value?.preferences)
    const features = React.useSyncExternalStore(fn => featureStore.subscribe(fn), () => featureStore.getSnapshot()?.features)
    if (!familyEnabled(preferences, features)) return null
    const picker = props.resolvePicker()
    return picker ? h(Choices, { ...props, picker, preferences }) : null
  }
}

export function installFamilyPicker(scope, form, featureStore, React, originalModel) {
  if (!featureStore) return
  const { slots, locale, sessions, modelDirectories } = scope
  const unregister = locale.register(NS, DICT)
  try {
    const remove = slots.inject(SLOT, () => slots.register({ name: SLOT, id: NS, locale: NS, order:-100,
      inject: sessionId => ({ resolvePicker() {
        try {
          // A missing modern binding is unknown, not a main session. Only hosts
          // without binding() at all may fall back to the old address lookup.
          const modern = typeof sessions.binding === 'function'
          const session = modern && sessions.binding(sessionId)?.session
          const isMain = modern
            ? () => session && sessions.binding(sessionId)?.session === session && session.getSnapshot()?.subagent === null
            : () => typeof sessions.subagentAddress === 'function' && sessions.subagentAddress(sessionId) === undefined
          if (!isMain()) return null
          const directory = modelDirectories.directoryFor(sessionId)
          return { directory, available: () => isMain() && modelDirectories.directoryFor(sessionId) === directory }
        } catch { return null }
      } }),
    }, component(React, form, featureStore, originalModel)))
    return () => { remove(); unregister() }
  } catch (error) {
    unregister()
    throw error
  }
}
