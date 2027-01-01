import { preferenceKey, moveRoute, toggleRoute } from './selection-preferences.mjs'
const React = require('react')
const h = React.createElement
export const ORDER_ZH = {
  'order.failed':'模型列表接管设置未保存，请核对最新状态后重试。',
  'order.readOnly':'暂时无法更新模型选择器设置，请刷新目录后重试。',
  'order.selectors':'模型选择器', 'order.takeover':'接管 DSH 的模型列表', 'order.takeoverHint':'开启后，子智能体和远程端等使用 DSH 共享目录的模型列表将沿用这里的显隐和排序。',
  'order.favorite':'收藏', 'order.pin':'置顶', 'order.drag':'拖动排序，或按 Alt + ↑ / ↓ 移动同组模型', 'order.only':'仅收藏',
  'order.removeFavorite':'取消收藏', 'order.unpin':'取消置顶', 'order.rankHint':'置顶优先，其次是收藏；同一层级内可拖动排序。',
}
export const ORDER_EN = {
  'order.failed':'The model list preference was not saved. Check the current setting and try again.',
  'order.readOnly':'Model picker settings are read-only. Refresh the directory and try again.',
  'order.selectors':'Model pickers', 'order.takeover':'Manage DSH model lists', 'order.takeoverHint':'Apply this visibility and order to pickers that use the shared DSH catalog, including subagents and remote clients.',
  'order.favorite':'Favorite', 'order.pin':'Pin', 'order.drag':'Drag or use Alt + ↑ / ↓ to reorder in the same group', 'order.only':'Favorites',
  'order.removeFavorite':'Remove favorite', 'order.unpin':'Unpin', 'order.rankHint':'Pinned first, then favorites. Drag to reorder within each tier.',
}
export const ORDER_CSS = `
.mvp_orderControls{display:inline-flex;align-items:center;gap:1px;flex-shrink:0}
.mvp_orderIcon{display:inline-grid;place-items:center;inline-size:26px;block-size:28px;background:transparent;border:0;border-radius:var(--dsw-radius-sm,6px);color:var(--dsw-alias-label-secondary);cursor:pointer;padding:0}
.mvp_orderIcon svg{width:16px;height:16px;pointer-events:none;flex:none}
.mvp_orderIcon:hover:not(:disabled),.mvp_orderIcon[aria-pressed=true]{color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-interactive-bg-hover)}
.mvp_orderIcon[disabled]{opacity:.42;cursor:default}.mvp_orderIcon[draggable=true]{cursor:grab;user-select:none}.mvp_orderIcon[draggable=true]:active{cursor:grabbing}
.mvp_orderIcon:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mvp_pickerOption{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:13px;line-height:1.5;margin:8px 0 0;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.mvp_pickerOption:not(:has(:disabled)){cursor:pointer}
.mvp_pickerOption small{display:block;font-size:12px;line-height:1.4;color:var(--dsw-alias-label-secondary)}
/* An intrinsically wide tag must never push visibility below the name. */
.mvp_directory .mvp_row{display:grid;grid-template-columns:minmax(0,1fr) max-content;align-items:center;justify-content:stretch;gap:3px 10px;position:relative;padding:7px 0 8px 6px;min-width:0}
.mvp_directory .mvp_rowText{display:contents}
.mvp_directory .mvp_rowHead{grid-column:1;grid-row:1;min-width:0;align-items:center}
.mvp_directory .mvp_rowActions{grid-column:2;grid-row:1;align-self:start;display:flex;align-items:center;flex-wrap:nowrap;white-space:nowrap;gap:7px;min-height:28px}
.mvp_directory .mvp_rowActions .mvp_switch{flex:none;margin:0}
.mvp_directory .mvp_tags{grid-column:1/-1;grid-row:2;min-width:0;gap:4px 6px}
.mvp_directory .mvp_tags .mvp_tag{height:auto;min-height:17px;min-width:0;max-width:100%;overflow-wrap:anywhere;white-space:normal;box-sizing:border-box}
.mvp_directory .mvp_row[data-moving]{opacity:.42}
.mvp_directory .mvp_row[data-drop]{background:var(--dsw-alias-interactive-bg-hover)}
.mvp_directory .mvp_row[data-drop]::after{content:'';position:absolute;inset-inline:0;block-size:2px;border-radius:2px;background:var(--dsw-alias-state-business-primary);pointer-events:none}
.mvp_directory .mvp_row[data-drop=before]::after{inset-block-start:-1px}
.mvp_directory .mvp_row[data-drop=after]::after{inset-block-end:-1px}
@container mvp-catalog (max-width:390px){
  .mvp_directory .mvp_row{grid-template-columns:minmax(0,1fr) auto auto;gap:4px 6px}
  .mvp_directory .mvp_rowHead{grid-column:1/3}
  .mvp_directory .mvp_rowActions{display:contents}
  .mvp_directory .mvp_rowActions .mvp_switch{grid-column:3;grid-row:1;justify-self:end;align-self:start}
  .mvp_directory .mvp_orderControls{grid-column:1;grid-row:3;justify-self:start}
  .mvp_directory .mvp_editButton{grid-column:2/4;grid-row:3;justify-self:end}
}
`

export function SelectionOptions({ prefs, save, disabled, t }) {
  const labelId = React.useId(), hintId = React.useId()
  const checked = prefs.takeover !== false
  return h('section', { className: 'mvp_card', 'aria-label': t('order.selectors') },
    h('strong', { className: 'mvp_cardTitle' }, t('order.selectors')),
    h('label', { className: 'mvp_pickerOption' },
      h('span', null, h('span', { id: labelId }, t('order.takeover')), h('small', { id: hintId }, t('order.takeoverHint'))),
      h('button', { type: 'button', className: 'mvp_switch', role: 'switch', 'aria-checked': checked, disabled,
        'aria-labelledby': labelId, 'aria-describedby': hintId,
        onClick: () => { if (!disabled) save({ ...prefs, takeover: !checked }) } },
      h('span', { className: 'mvp_thumb', 'aria-hidden': true }))))
}

// Five immutable SVG trees are shared by every row, including during saves.
const icons = new Map()
function icon(name, active = false) {
  const key = name + ':' + active
  if (!icons.has(key)) icons.set(key, makeIcon(name, active))
  return icons.get(key)
}
function makeIcon(name, active) {
  const path = name === 'pins' ? 'M3 3h18 M12 21V8 M5.5 14.5 12 8l6.5 6.5' :
    'M12 2.5l2.96 6.12 6.76.91-4.92 4.7 1.2 6.68L12 17.7l-6 3.21 1.2-6.68-4.92-4.7 6.76-.91Z'
  return h('svg', { viewBox:'0 0 24 24', 'aria-hidden':true, focusable:false, width:16, height:16,
    stroke:'currentColor', strokeWidth: active ? 2.35 : 1.75, strokeLinecap:'round', strokeLinejoin:'round',
    fill: name === 'favorites' && active ? 'currentColor' : 'none' },
  name === 'drag' ? [5,12,19].flatMap(y => [9,15].map(x => h('circle', {key:x+':'+y, cx:x, cy:y, r:1.65, fill:'currentColor', stroke:'none'}))) : h('path', {d:path}))
}

function clearTarget(source) {
  if (!source?.target) return
  source.target.removeAttribute('data-drop')
  source.target = null
}
export function finishRowDrag(drag) {
  const source = drag.current
  drag.current = null
  clearTarget(source)
  source?.element?.removeAttribute('data-moving')
}

export function rowOrder({ prefs, save, disabled, group, model, keys, fullKeys = keys, t, drag, epoch, revision, index, byModel, announce }) {
  const key = preferenceKey(group.id, model.id)
  const tier = id => prefs.pins.includes(id) ? 0 : prefs.favorites.includes(id) ? 1 : 2
  const canDrag = !byModel && keys.length > 1
  const eligible = source => canDrag && !disabled && source && source.epoch === epoch && source.revision === revision &&
    source.provider === group.id && source.key !== key && tier(source.key) === tier(key)
  const move = (from, to) => {
    if (disabled || !canDrag) return
    if (!to || tier(from) !== tier(to)) { announce(t('order.rankHint')); return }
    const next = moveRoute(prefs, keys, from, to, fullKeys)
    if (next !== prefs) { announce(''); save(next) }
  }
  const start = event => {
    if (!canDrag || disabled) { event.preventDefault(); return }
    finishRowDrag(drag)
    const element = event.currentTarget.closest('.mvp_row')
    if (!element) { event.preventDefault(); return }
    const source = { key, epoch, revision, provider: group.id, index, element, target:null }
    drag.current = source
    const transfer = event.dataTransfer
    if (transfer) {
      transfer.effectAllowed = 'move'
      transfer.setData('application/x-dsh-model-row', key)
      const rect = element.getBoundingClientRect()
      // Snapshot the actual rendered row, including tags and controls, at the handle's grab point.
      transfer.setDragImage?.(element, Math.round(event.clientX - rect.left), Math.round(event.clientY - rect.top))
    }
    // Dim only after the browser has captured the image, never the preview itself.
    globalThis.requestAnimationFrame?.(() => { if (drag.current === source) element.setAttribute('data-moving', '') })
  }
  const props = {
    onDragOver(event) {
      const source = drag.current
      if (!source) return
      if (!eligible(source)) {
        clearTarget(source)
        if (source.key !== key && source.provider === group.id && tier(source.key) !== tier(key)) announce(t('order.rankHint'))
        return
      }
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
      if (source.target === event.currentTarget) return
      clearTarget(source)
      source.target = event.currentTarget
      source.target.setAttribute('data-drop', source.index < index ? 'after' : 'before')
    },
    onDragLeave(event) {
      const source = drag.current
      if (source?.target === event.currentTarget && (!event.relatedTarget?.nodeType || !event.currentTarget.contains(event.relatedTarget))) clearTarget(source)
    },
    onDrop(event) {
      const source = drag.current
      if (!source) return
      event.preventDefault()
      finishRowDrag(drag)
      if (eligible(source)) move(source.key, key)
    },
  }
  const action = (field, yes, no) => {
    const pressed = prefs[field].includes(key), label = t(pressed ? yes : no)
    return h('button', { type:'button', className:'mvp_orderIcon', disabled, title:label, 'aria-pressed':pressed,
      'aria-label':label+' · '+group.id+' / '+model.id, onClick:()=>save(toggleRoute(prefs,field,key)) }, icon(field, pressed))
  }
  const controls = h('span', { className:'mvp_orderControls' },
    action('favorites','order.removeFavorite','order.favorite'), action('pins','order.unpin','order.pin'),
    canDrag ? h('button', { type:'button', className:'mvp_orderIcon', disabled, draggable:!disabled,
      title:t('order.drag'), 'aria-label':t('order.drag')+' · '+group.id+' / '+model.id,
      onDragStart:start, onDragEnd:()=>finishRowDrag(drag),
      onKeyDown:event=>{
        if (!event.altKey || !['ArrowUp','ArrowDown'].includes(event.key)) return
        event.preventDefault(); move(key, keys[index + (event.key === 'ArrowUp' ? -1 : 1)])
      } }, icon('drag')) : null)
  return {props,controls}
}
