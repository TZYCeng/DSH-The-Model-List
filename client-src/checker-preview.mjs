import { effortLabel, modalityLabel } from './format.mjs'

const React = require('react')
const h = React.createElement
const PAGE = 20
const positive = value => Number.isSafeInteger(value) && value > 0
const choices = values => Array.isArray(values) ? [...new Set(values.filter(id => typeof id === 'string' && id))] : []

// Native top-layer dialogs keep focus inside the settings surface. Never call
// showModal while the Tools page is hidden: that would leave the app inert.
export function useBulkDialog(visible) {
  const dialog = React.useRef(null)
  const heading = React.useRef(null)
  const titleId = React.useId()
  const descriptionId = React.useId()
  React.useEffect(() => {
    const node = dialog.current
    if (!visible || !node) return
    const previous = node.ownerDocument.activeElement
    if (!node.open) node.showModal()
    heading.current?.focus()
    return () => {
      if (node.open) node.close()
      if (previous?.isConnected && node.ownerDocument.activeElement === node.ownerDocument.body) previous.focus?.()
    }
  }, [visible])
  return { dialog, heading, titleId, descriptionId }
}

// Snapshot once per (Host epoch, previewId). Background status reads must not
// re-select a model or a field the user just excluded from this plan.
function editableRows(rows) {
  return rows.flatMap(row => {
    if (row.status !== 'pending' || row.dispatched) return []
    const input = choices(row.input)
    const additions = choices(row.additions)
    const useInput = input.includes('text')
    const useContext = positive(row.contextWindow)
    const disableReasoning = row.disableReasoning === true
    if (!useInput && !useContext && !additions.length && !disableReasoning) return []
    return [{ row, selected: true, useInput, input, additions, useContext,
      context: useContext ? String(row.contextWindow) : '', disableReasoning }]
  })
}

function invalidContext(item) {
  return item.selected && item.useContext && !positive(Number(item.context))
}

function selection(items) {
  return items.flatMap(({ row, selected, useInput, input, additions, useContext, context, disableReasoning }) => {
    if (!selected || (!useInput && !useContext && !additions.length && !disableReasoning)) return []
    return [{ provider: row.provider, model: row.model,
      ...(useInput ? { input } : {}),
      ...(additions.length ? { additions } : {}),
      ...(disableReasoning ? { disableReasoning: true } : {}),
      ...(useContext ? { contextWindow: Number(context) } : {}),
    }]
  })
}

export function BulkPreview({ t, rows, overwrite, visible, pending, onApply, onCancel, onLater }) {
  const [items, setItems] = React.useState(() => editableRows(rows))
  const [limit, setLimit] = React.useState(PAGE)
  const { dialog, heading, titleId, descriptionId } = useBulkDialog(visible)
  if (!visible) return null
  const selected = selection(items)
  const invalid = items.some(invalidContext)
  const disabled = pending || !selected.length || invalid
  const selectAll = selected => setItems(previous => previous.map(item => ({ ...item, selected })))
  const check = (label, checked, change, locked = false) => h('label', { className: 'mvp_check' },
    h('input', { type: 'checkbox', checked, disabled: pending || locked, onChange: event => change(event.target.checked) }), label)
  const entry = (item, index) => {
    const { row, selected } = item
    const change = patch => setItems(previous => previous.map((old, i) => i === index ? { ...old, ...patch } : old))
    const chips = (field, label) => h('div', { className: 'mvp_chips' }, choices(row[field]).map(id => {
      const pressed = item[field].includes(id)
      const required = field === 'input' ? id === 'text' : id === row.requiredEffort
      return h('button', { type: 'button', key: id, className: 'mvp_chip', 'aria-pressed': pressed,
        disabled: pending || !selected || required || (field === 'input' && !item.useInput),
        title: required ? t(field === 'input' ? 'bulk.textRequired' : 'bulk.defaultRequired') : id,
        onClick: () => {
          if (!required) change({ [field]: choices(row[field]).filter(value =>
            value === id ? !pressed : item[field].includes(value) || (field === 'additions' && value === row.requiredEffort)) })
        } }, label(id, t))
    }))
    const info = [row.alias && row.matchedId ? t('bulk.aliasMatch', { id: row.matchedId }) : null, row.source].filter(Boolean)
    return h('li', { key: JSON.stringify([row.provider, row.model]), className: 'mvp_planItem' },
      h('div', { className: 'mvp_planTitle' }, check(`${row.provider} / ${row.model}`, selected, value => change({ selected: value })),
        info.length ? h('span', { className: 'mvp_bulkMeta' }, info.join(' · ')) : null),
      selected ? h('fieldset', { className: 'mvp_planFields', disabled: pending, 'aria-label': `${row.provider} / ${row.model}` },
        item.input.includes('text') ? h('div', { className: 'mvp_planField' },
          check(t('override.input'), item.useInput, useInput => change({ useInput })), chips('input', modalityLabel)) : null,
        row.additions?.length ? h('div', { className: 'mvp_planField' },
          check(t('override.efforts'), item.additions.length > 0, on => change({ additions: on ? choices(row.additions) : [] })),
          chips('additions', effortLabel), row.requiredEffort ? h('span', { className: 'mvp_bulkMeta' }, t('bulk.defaultRequired')) : null) : null,
        row.disableReasoning === true ? check(t('bulk.disableReasoning'), item.disableReasoning, disableReasoning => change({ disableReasoning })) : null,
        positive(row.contextWindow) ? h('div', { className: 'mvp_planField' },
          check(t('override.context'), item.useContext, useContext => change({ useContext })),
          h('input', { type: 'number', className: 'mvp_number', value: item.context, min: 1, step: 1, disabled: pending || !item.useContext,
            'aria-label': t('override.context'), 'aria-invalid': invalidContext(item), placeholder: String(row.contextWindow),
            onChange: event => change({ context: event.target.value }) }),
          invalidContext(item) ? h('span', { className: 'mvp_editorError' }, t('override.contextInvalid')) : null) : null,
      ) : null,
    )
  }
  return h('dialog', { ref: dialog, className: 'mvp_dialog mvp_plan', 'aria-labelledby': titleId, 'aria-describedby': descriptionId,
    onCancel: event => { event.preventDefault(); if (!pending) onLater() } },
    h('h3', { className: 'mvp_dialogTitle', id: titleId, tabIndex: -1, ref: heading }, t('bulk.reviewTitle')),
    h('p', { id: descriptionId }, t(overwrite ? 'bulk.reviewReplace' : 'bulk.reviewHint')),
    h('div', { className: 'mvp_planBar' },
      h('span', { role: 'status' }, t('bulk.selected', { selected: selected.length, total: items.length })),
      h('button', { type: 'button', className: 'mvp_button mvp_button--quiet', disabled: pending, onClick: () => selectAll(true) }, t('bulk.selectAll')),
      h('button', { type: 'button', className: 'mvp_button mvp_button--quiet', disabled: pending, onClick: () => selectAll(false) }, t('bulk.clearAll'))),
    items.length > limit ? h('small',{role:'status',className:'mvp_checkerNote'},t('bulk.reviewRange',{ shown:limit, total:items.length })) : null,
    h('ol', { className: 'mvp_planList', tabIndex: 0, 'aria-label': t('bulk.reviewTitle') }, items.slice(0, limit).map(entry),
      limit < items.length ? h('li', null, h('button', { type: 'button', className: 'mvp_button',
        onClick: () => setLimit(limit + PAGE) }, t('bulk.listMore', { count: Math.min(PAGE, items.length - limit) }))) : null),
    h('div', { className: 'mvp_editorActions' },
      h('button', { type: 'button', className: 'mvp_button mvp_button--quiet', disabled: pending, onClick: onLater }, t('bulk.reviewLater')),
      h('button', { type: 'button', className: 'mvp_button', disabled: pending, onClick: onCancel }, t('bulk.discard')),
      h('button', { type: 'button', className: 'mvp_button mvp_button--accent', disabled,
        onClick: () => { if (!disabled) onApply(selected) } }, t(overwrite ? 'bulk.replaceApply' : 'bulk.apply', { count: selected.length }))),
  )
}
