import { preferenceKey, moveRoute, toggleRoute } from './selection-preferences.mjs'
const React = require('react')
const h = React.createElement
export const ORDER_ZH = {
  'order.requires':'开启同步后生效。', 'order.selectors':'模型选择器', 'order.takeover':'同步其他选模列表', 'order.takeoverHint':'让使用 DSH 共享目录的工具遵循显隐和排序。',
  'order.byFamily':'对话按模型家族分组', 'order.byFamilyHint':'用 Claude、GPT、Kimi 等分组，保留真实提供商前缀。',
  'order.favorite':'收藏', 'order.pin':'置顶', 'order.drag':'拖动排序，或按 Alt + ↑ / ↓ 移动同组模型', 'order.only':'仅收藏',
  'order.removeFavorite':'取消收藏', 'order.unpin':'取消置顶', 'order.rankHint':'置顶优先，其次是收藏；同一层级内可拖动排序。',
}
export const ORDER_EN = {
  'order.requires':'Enable sync to use this.', 'order.selectors':'Model pickers', 'order.takeover':'Sync other model pickers', 'order.takeoverHint':'Apply visibility and order to tools using the shared DSH catalog.',
  'order.byFamily':'Group chat models by family', 'order.byFamilyHint':'Group by Claude, GPT, Kimi and more. Keep the provider prefix.',
  'order.favorite':'Favorite', 'order.pin':'Pin', 'order.drag':'Drag or use Alt + ↑ / ↓ to reorder in the same group', 'order.only':'Favorites',
  'order.removeFavorite':'Remove favorite', 'order.unpin':'Unpin', 'order.rankHint':'Pinned first, then favorites. Drag to reorder within each tier.',
}
export const ORDER_CSS = `
.mvp_orderControls{display:inline-flex;align-items:center;gap:2px;flex-shrink:0}
.mvp_orderIcon{display:inline-grid;place-items:center;min-width:24px;height:26px;font:inherit;font-size:15px;background:transparent;border:0;border-radius:6px;color:var(--dsw-alias-label-secondary);cursor:pointer;padding:0 4px}
.mvp_orderIcon:hover,.mvp_orderIcon[aria-pressed=true]{color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-module-platform)}
.mvp_orderIcon[disabled]{opacity:.42;cursor:default}.mvp_orderIcon[draggable=true]{cursor:grab}
.mvp_orderIcon:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.mvp_pickerOption{display:flex;align-items:center;gap:8px;font-size:13px;line-height:1.5;margin:8px 0}
.mvp_pickerOption input{accent-color:var(--dsw-alias-brand-primary)}
.mvp_pickerOption small{display:block;font-size:12px;line-height:1.4;color:var(--dsw-alias-label-secondary)}
.mvp_row:has(.mvp_orderControls){flex-wrap:wrap}
`
export function SelectionOptions({ prefs, save, disabled, t }) {
  return h('section',{className:'mvp_card','aria-label':t('order.selectors')},
    h('strong',{className:'mvp_cardTitle'},t('order.selectors')),
    ['takeover','byFamily'].map(field=>h('label',{key:field,className:'mvp_pickerOption'},
      h('input',{type:'checkbox',role:'switch','aria-checked':prefs[field],checked:prefs[field],disabled:disabled || field==='byFamily'&&!prefs.takeover,
        onChange:event=>save({...prefs,[field]:event.target.checked})}),
      h('span',null,t('order.'+field),h('small',null,t(field==='byFamily'&&!prefs.takeover?'order.requires':'order.'+field+'Hint'))))))
}
export function rowOrder({ prefs, save, disabled, group, model, keys, t, drag, epoch, revision, index, byModel, announce }) {
  const key = preferenceKey(group.id, model.id)
  const tier = id => prefs.pins.includes(id)?0:prefs.favorites.includes(id)?1:2
  const drop = source => {
    if (disabled || !source || source.epoch !== epoch || source.revision !== revision || source.provider !== group.id) return
    if (tier(key)!==tier(source.key)) { announce(t('order.rankHint')); return }
    announce('')
    const next=moveRoute(prefs, keys, source.key, key)
    if(next!==prefs) save(next)
  }
  const props={onDragOver:e=>{if(drag.current?.provider===group.id&&!disabled){if(tier(drag.current.key)===tier(key))e.preventDefault();else announce(t('order.rankHint'))}},onDrop:e=>{e.preventDefault();drop(drag.current);drag.current=null}}
  const action = (field, yes, no, on, off) => {
    const pressed = prefs[field].includes(key), label = t(pressed ? yes : no)
    return h('button',{type:'button',className:'mvp_orderIcon',disabled,title:label,'aria-pressed':pressed,
      'aria-label':label+' · '+group.id+' / '+model.id, onClick:()=>save(toggleRoute(prefs,field,key))},pressed?on:off)
  }
  const controls=h('span',{className:'mvp_orderControls'},
    action('favorites','order.removeFavorite','order.favorite','★','☆'),
    action('pins','order.unpin','order.pin','⇈','↑'),
    !byModel && keys.length>1 ? h('button',{type:'button',className:'mvp_orderIcon',disabled,draggable:!disabled,title:t('order.drag'),'aria-label':t('order.drag')+' · '+group.id+' / '+model.id,
      onDragStart:e=>{drag.current={key,epoch,revision,provider:group.id};e.dataTransfer?.setData('text/plain',key)},onDragEnd:()=>{drag.current=null},
      onKeyDown:e=>{if(!e.altKey||!['ArrowUp','ArrowDown'].includes(e.key))return
        e.preventDefault();const target=keys[index+(e.key==='ArrowUp'?-1:1)]
        if (!target || tier(target)!==tier(key)) { announce(t('order.rankHint')); return }
        announce('');save(moveRoute(prefs,keys,key,target))}},'⠿') : null)
  return {props,controls}
}
