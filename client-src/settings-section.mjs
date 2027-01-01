const React = require('react')
const h = React.createElement

import { kindOf, providerLabel, countModels, sourceOf, sourceLabel, readCollapsedGroups, persistCollapsedGroups } from './format.mjs'
import { overrideIdentity, request } from './catalog-store.mjs'
import { computeFilteredGroups, countKinds, CONTEXT_RANGES, modelIsHidden } from './pure.mjs'
import { directoryGroups, directoryFamilies } from './directory-groups.mjs'
import { OTHER_FAMILY } from './model-family.mjs'
import { ModelOverrideEditor } from './override-editor.mjs'
import { providerWriteNote } from './editor-receipt.mjs'
import { SelectionOptions, rowOrder, finishRowDrag } from './order-view.mjs'
import { readPreferences } from './selection-preferences.mjs'
import { rankModels } from './composer-filter.mjs'
import { modelRow } from './settings-rows.mjs'
import { SettingsConfirm } from './settings-confirm.mjs'
import { useHidden, useSource } from './hooks.mjs'
import { BackupPanel } from './backup.mjs'
import { ModelCsvExport } from './model-export.mjs'
import { VerifyPanel } from './checker-view.mjs'
import { AboutPanel } from './support-panels.mjs'
import { SubagentDescriptions } from './subagent-view.mjs'
import { CommandModeSettings } from './command-mode-view.mjs'
import { FeatureOverview } from './feature-overview.mjs'
import { clientTrace } from './diagnostic-events.mjs'
const featureEnabled = (state, id) => state?.features?.find?.(item => item.id === id)?.enabled !== false

const EMPTY = []

function focusFirstAvailable(...targets) {
  const target = targets.find(node => typeof node?.focus === 'function' && node.isConnected !== false && !node.disabled && !node.closest?.('[hidden]'))
  target?.focus()
}

function makeSection(visibilityStore, catalog, overrides, verify, subagentDescriptions, commandMode) {
  function ModelDirectory({ t, state, features, active, directoryId }) {
    const { hidden, snapshot } = useHidden(visibilityStore)
    const overrideState = useSource(overrides)
    const [operation, setOperation] = React.useState(null)
    const [writeError, setError] = React.useState(null)
    const writeEpoch = snapshot.epoch
    const busy = operation?.epoch === writeEpoch
    const error = writeError?.epoch === writeEpoch ? writeError.message : null
    const [refreshing, setRefreshing] = React.useState(false)
    const [reloading, setReloading] = React.useState(false)
    const [collapsed, setCollapsed] = React.useState(readCollapsedGroups)
    const [matchFold, setMatchFold] = React.useState(null)
    const [editing, setEditing] = React.useState(null)
    const [receipt, setReceipt] = React.useState(null)
    const [confirm, setConfirm] = React.useState(null)
    const [facts, setFacts] = React.useState(null)
    const [filter, setFilter] = React.useState('all')
    const [visibility, setVisibility] = React.useState('all')
    const [query, setQuery] = React.useState('')
    const [multimodalOnly, setMultimodalOnly] = React.useState(false)
    const [reasoningOnly, setReasoningOnly] = React.useState(false)
    const [contextRange, setContextRange] = React.useState('any')
    const [family, setFamily] = React.useState('')
    const editTrigger = React.useRef(null)
    const editGroupTrigger = React.useRef(null)
    const editorRoot = React.useRef(null)
    const pendingFocus = React.useRef(null)
    const searchInput = React.useRef(null)
    const writeLock = React.useRef(false)
    const editorId = React.useId()
    const groupId = React.useId()

    React.useEffect(() => {
      if (!confirm && pendingFocus.current) {
        const targets = pendingFocus.current; pendingFocus.current = null
        focusFirstAvailable(...targets, searchInput.current)
      }
    }, [confirm, editing?.id])

    // Leave the keyed draft and any in-flight export mounted, not a hidden tree
    // of thousands of model rows. The Host epoch still fences the entire view.
    const prefs = React.useMemo(() => readPreferences(snapshot.value?.preferences), [snapshot.value])
    const [onlyFavorites, setOnlyFavorites] = React.useState(false)
    const drag = React.useRef(null)
    React.useEffect(() => () => finishRowDrag(drag), [active, state.epoch, snapshot.revision, state.groups, filter, visibility, family, contextRange, query, onlyFavorites, multimodalOnly, reasoningOnly])
    const [rankHint, announce] = React.useState('')
    const groups = React.useMemo(() => !active ? EMPTY : state.groups.map(group => ({ ...group,
      models: rankModels(group.models ?? [], group.id, prefs) })), [active, state.groups, prefs])
    const supportsOverrides = features.includes('overrides')
    const overridesReady = overrideState.status === 'ready' && overrideState.available === true
    const canOpenEditor = state.status === 'ready' && supportsOverrides && overridesReady && !overrideState.pending && !overrideState.refreshing
    const entryById = React.useMemo(() => new Map(overrideState.entries.map((entry) => [overrideIdentity(entry.provider, entry.model), entry])), [overrideState.entries])
    const catalogById = React.useMemo(() => new Map(groups.map((group) => [group.id, group])), [groups])
    const total = countModels(groups)
    const { kinds, families } = React.useMemo(() => {
      const models = groups.flatMap(group => group.models ?? [])
      return { kinds: countKinds(models), families: directoryFamilies(models) }
    }, [groups])
    const normalized = query.trim().toLowerCase()
    const byModel = Boolean(family)
    const activeFilters = Boolean(onlyFavorites || filter !== 'all' || visibility !== 'all' || normalized || multimodalOnly || reasoningOnly || contextRange !== 'any' || family)
    const blocks = React.useMemo(() => {
      const matches = activeFilters ? computeFilteredGroups(groups, { filter, visibility, query: normalized, multimodalOnly, reasoningOnly, contextRange, family, hidden }) : groups
      if (!onlyFavorites) return directoryGroups(matches, hidden, byModel)
      const stars = new Set(prefs.favorites)
      const chosen = matches.map(g => ({...g,models:g.models.filter(m=>stars.has(overrideIdentity(g.id,m.id)))})).filter(g=>g.models.length)
      return directoryGroups(chosen, hidden, byModel)
    }, [groups, prefs, onlyFavorites, activeFilters, filter, visibility, normalized, multimodalOnly, reasoningOnly, contextRange, family, hidden, byModel])
    const matchCount = blocks.reduce((sum, block) => sum + block.rows.length, 0)
    const duplicateProviders = React.useMemo(() => {
      const seen = new Set(), duplicates = new Set()
      if (byModel) for (const group of groups) {
        const name = providerLabel(group, t) || group.id
        if (seen.has(name)) duplicates.add(name)
        seen.add(name)
      }
      return duplicates
    }, [groups, byModel, t])
    const hiddenMatches = React.useMemo(() => blocks.flatMap(block => block.hidden), [blocks])
    const hiddenCount = React.useMemo(() => {
      if (!activeFilters) return hiddenMatches.length
      let count = 0
      for (const group of groups) for (const model of group.models ?? []) if (modelIsHidden(hidden, group, model)) count++
      return count
    }, [groups, hidden, activeFilters, hiddenMatches])

    // Filtered folds are a temporary overlay. Even in the cross-provider model
    // view each route inherits its own provider's original fold, not its peers'.
    const foldKey = row => byModel ? row.id : row.group.id
    const isFolded = row => matchFold?.get(foldKey(row)) ?? collapsed.has(row.group.id)
    const anyCollapsed = blocks.some(block => block.rows.some(isFolded))
    const fold = (targets, close) => {
      if (activeFilters) {
        const next = new Map(matchFold)
        for (const block of targets) {
          if (byModel && block.key !== undefined) next.set('model:' + block.key, close)
          for (const row of block.rows) next.set(foldKey(row), close)
        }
        setMatchFold(next)
      } else {
        const next = new Set(collapsed)
        for (const block of targets) { if (close) next.add(block.key); else next.delete(block.key) }
        setCollapsed(next); persistCollapsedGroups(next)
      }
    }
    const changeFilter = (set, value) => { setMatchFold(null); set(value) }
    const resetFilters = () => {
      setQuery(''); setFilter('all'); setVisibility('all'); setMultimodalOnly(false); setReasoningOnly(false)
      setContextRange('any'); setFamily(''); setOnlyFavorites(false); setMatchFold(null)
    }
    const hiddenWritable = snapshot.status === 'ready' && snapshot.writable && !snapshot.refreshing && !snapshot.pending
    const disabled = busy || !hiddenWritable || state.status !== 'ready'
    const runWrite = (work, failText) => {
      if (writeEpoch !== visibilityStore.getSnapshot().epoch || writeLock.current?.epoch === writeEpoch) return
      const job = { epoch: writeEpoch }
      writeLock.current = job; setOperation(job); setError(null)
      const report = () => { if (writeEpoch === visibilityStore.getSnapshot().epoch) setError({ epoch: writeEpoch, message: t(failText) }) }
      const send = async () => {
        try { if (await work() !== true) report() }
        catch { report() }
        finally { if (writeLock.current === job) { writeLock.current = null; setOperation(null) } }
      }
      void send()
    }
    const changeVisibility = (routes, visible) => {
      if (disabled || !routes.length) return
      runWrite(() => visibilityStore.writeRoutes(routes, visible, snapshot), 'page.visibilityFailed')
    }
    const startConfirm = (spec, event) => { setConfirm({ ...spec, epoch: state.epoch, visibilityInstance: snapshot.instance, visibilityRevision: snapshot.revision, trigger: event?.currentTarget ?? null }) }
    const cancelConfirm = () => { pendingFocus.current = [confirm?.trigger]; setConfirm(null) }
    const openEditor = (group, model, trigger) => {
      if (!canOpenEditor) return
      const id = overrideIdentity(group.id, model.id)
      editTrigger.current = trigger; pendingFocus.current = null
      setEditing({ id, epoch: overrideState.epoch, revision: overrideState.revisions.get(id) ?? null, entry: entryById.get(id) ?? { provider: group.id, model: model.id }, model, dirty: false })
      clientTrace('editor', 'open', { provider: group.id, model: model.id })
    }
    const closeEditor = (restoreFocus = true) => {
      pendingFocus.current = restoreFocus ? [editTrigger.current, editGroupTrigger.current] : null
      setEditing(null)
      editTrigger.current = null
    }
    const askEditor = (group, model, event) => {
      if (!canOpenEditor || overrideState.pending) return
      const id = overrideIdentity(group.id, model.id)
      const target = event?.currentTarget ?? null
      if (editing?.dirty) { startConfirm({ kind: 'discard', next: editing.id === id ? null : { group, model } }, event); return }
      if (editing?.id === id) closeEditor(); else openEditor(group, model, target)
    }
    const runCatalogAction = (hard) => {
      if (busy || reloading || (!hard && refreshing)) return
      const set = hard ? setReloading : setRefreshing
      if (hard) setRefreshing(false)
      set(true); setError(null)
      // Refresh the authoritative visibility mirror even when capability reads
      // time out or fall back. Each mirror publishes its own recovery or error.
      void Promise.all([visibilityStore.load(), hard ? overrides.load() : null, hard ? catalog.reload() : catalog.refresh()])
        .catch(() => {}).finally(() => set(false))
    }
    const activeGroup = editing ? active ? catalogById.get(editing.entry.provider) : state.groups.find(group => group.id === editing.entry.provider) : null
    const currentModel = activeGroup?.models?.find((model) => model.id === editing.entry.model)
    const editorModel = currentModel || editing?.model
    const editorGroup = editing ? blocks.find(block => byModel ? block.rows.some(row => row.id === editing.id) : block.key === editing.entry.provider) : undefined
    const editorRow = editorGroup?.rows.find(row => row.id === editing.id)
    const editorFolded = Boolean(editorGroup && isFolded(editorRow ?? editorGroup.rows[0]))
    const editedShown = Boolean(!editorFolded && editorRow)
    const currentRevision = editing ? overrideState.revisions?.get(editing.id) ?? null : null
    const reference = editorModel?.referenceReasoning
    const evidence = editorModel?.fieldEvidence
    const proof = reference ? evidence?.referenceReasoning : evidence?.reasoningEfforts ?? evidence?.reasoning
    const referenceSource = proof?.catalog || (reference ? editorModel.referenceReasoningSource : editorModel?.reasoningCatalog) || proof?.source || sourceOf(editorModel, 'reasoning')
    const referenceLabel = ['unknown', 'config', 'provider', 'adapter', 'manual', 'inferred', 'official', 'public', 'snapshot', 'catalog'].includes(referenceSource)
      ? sourceLabel(referenceSource, t) : referenceSource
    const editor = editing ? h(ModelOverrideEditor, {
      // Never nest this element inside a group or a row: React tracks this key among the SAME siblings,
      // even when the row is filtered out, folded, removed or re-ordered by a background catalog read.
      key: 'draft:' + editing.id, id: editorId, entry: editing.entry, revision: editing.revision, epoch: editing.epoch, hasOverride: editing.revision !== null,
      stale: editing.epoch !== overrideState.epoch || (overridesReady && currentRevision !== editing.revision), blocked: !canOpenEditor,
      folded: editorFolded, detached: !editedShown && !editorFolded, rootRef: editorRoot,
      missing: state.status === 'ready' && !currentModel, name: editorModel.name || editorModel.id,
      routeKind: kindOf(editorModel), t, overrides, canMap: features.includes('reasoningMappings'),
      canDirect: features.includes('effortDirect'), canReferencePrefill: features.includes('referencePrefill'),
      referenceEfforts: kindOf(editorModel) === 'chat' ? (reference || editorModel.reasoning)?.efforts : [],
      referenceSource: referenceLabel, referenceAlias: proof?.alias === true || (Boolean(reference) && editorModel.referenceReasoningAlias === true),
      onDirty: () => setEditing((previous) => previous?.id === editing.id && !previous.dirty ? { ...previous, dirty: true } : previous),
      onClose: event => editing.dirty ? startConfirm({ kind: 'discard', next: null }, event) : closeEditor(),
      onSaved: (result, action) => {
        const node = editorRoot.current
        const focused = document.activeElement
        closeEditor(Boolean(node && !node.closest('[hidden]') && (!focused || focused === document.body || node.contains(focused))))
        setReceipt({ route: editing.id, epoch: state.epoch, name: editing.entry.provider + ' / ' + editing.entry.model, message: providerWriteNote(result?.provider, t, action, result) })
        void catalog.afterChange({ fresh: false })
      },
    }) : null
    const note = receipt && receipt.epoch === state.epoch ? h('div', { key: 'write-receipt', className: 'mvp_receipt', role: 'status' }, h('strong', null, receipt.name), ' · ', receipt.message,
      h('button', { type: 'button', className: 'mvp_button mvp_button--quiet', onClick: () => setReceipt(null) }, t('page.dismissReceipt'))) : null
    let placedReceipt = false
    const rows = []
    if (editor && !editorGroup) rows.push(editor)
    for (const [index, block] of blocks.entries()) {
      const { key, rows: matches } = block
      const allCount = catalogById.get(key)?.models?.length ?? matches.length
      const name = byModel ? key : providerLabel(matches[0].group, t) || key
      const folded = byModel ? matchFold?.get('model:' + key) ?? matches.every(row => collapsed.has(row.group.id)) : isFolded(matches[0])
      const countId = groupId + '-' + index
      const ownsEditor = editorGroup === block
      const draftHintId = ownsEditor && editorFolded && editing.dirty ? countId + '-draft' : undefined
      const visible = block.hidden.length > 0
      const routes = visible ? block.hidden : block.shown
      const actionKey = visible ? activeFilters ? 'group.showFiltered' : 'group.showAll' : activeFilters ? 'group.hideFiltered' : 'group.hideAll'
      rows.push(h('div', { key: (byModel ? 'model:' : 'head:') + key, className: 'mvp_groupHead' },
        h('button', { type: 'button', className: 'mvp_groupTitle', ref: ownsEditor ? editGroupTrigger : undefined,
          'aria-expanded': !folded, 'aria-describedby': draftHintId ? countId + ' ' + draftHintId : countId,
          'aria-label': t(folded ? 'group.expandNamed' : 'group.collapseNamed', { name }), onClick: () => fold([block], !folded) },
          h('span', { className: 'mvp_chevron', 'aria-hidden': true }),
          h('span', { className: 'mvp_groupName', title: name }, name),
          h('span', { className: 'mvp_groupCount', id: countId }, byModel
            ? t('directory.family.count', { count: block.providers.size, enabled: block.shown.length, total: matches.length })
            : activeFilters ? t('group.matchCount', { matches: matches.length, total: allCount, enabled: block.shown.length })
              : t('group.count', { enabled: block.shown.length, total: allCount })),
          draftHintId ? h('span', { className: 'mvp_groupCount', id: draftHintId }, t('group.draftPending')) : null,
        ),
        h('button', { type: 'button', className: 'mvp_button mvp_button--quiet', disabled: disabled || !routes.length,
          onClick: (event) => startConfirm({ kind: 'visibility', routes, visible, group: key, byModel, scope: name }, event) }, t(actionKey, { count: routes.length })),
      ))
      if (ownsEditor && !editedShown) rows.push(editor)
      const keys = matches.map(row=>row.id)
      // Keep unfiltered positions even on the first move, before any order was saved.
      const fullKeys = !folded && !byModel && matches.length !== allCount
        ? catalogById.get(key).models.map(model => overrideIdentity(key, model.id)) : keys
      if (!folded) for (const [rowIndex, row] of matches.entries()) {
        const { group, model, id, shown, route } = row
        const label = byModel ? providerLabel(group, t) || group.id : null
        const provider = duplicateProviders.has(label) ? `${label} (${group.id})` : label
        if (isFolded(row)) {
          // The same keyed provider control stays in place as its details expand.
          rows.push(modelRow({ group, model, provider, rowId: id, t, folded: true, onFold: () => fold([{ rows: [row] }], false) }))
          continue
        }
        const order = rowOrder({prefs, disabled, group, model, keys, fullKeys, t, drag, epoch: snapshot.epoch,
          revision: snapshot.revision, index: rowIndex, byModel, announce,
          save: next => runWrite(() => visibilityStore.savePreferences(next,snapshot), 'page.visibilityFailed')})
        rows.push(modelRow({ order, group, model, provider, rowId: id, editorId, t, shown, disabled,
          onFold: byModel ? () => fold([{ rows: [row] }], true) : undefined,
          exposeEditor: supportsOverrides && overrideState.available !== false, canOpenEditor, editDisabled: busy || overrideState.pending,
          isEditing: editing?.id === id, editRef: editTrigger, edit: (event) => askEditor(group, model, event),
          toggle: () => changeVisibility([route], !shown), facts: facts === id, showFacts: (open) => setFacts(open ? id : null),
        }))
        if (editor && editing.id === id) rows.push(editor)
        if (note && receipt.route === id) { rows.push(note); placedReceipt = true }
      }
    }
    if (note && !placedReceipt) rows.unshift(note)
    const loading = state.status === 'loading' || state.status === 'idle'
    const options = [['all', total], ...Object.entries(kinds).filter(([key, count]) => key !== 'other' && (count || filter === key))]
    const failed = (state.providers ?? []).filter((provider) => provider && (provider.status === 'failed' || provider.status === 'unauthorized'))
    const filterButton = (key, label, pressed, action, tooltip) => h('button', { key, type: 'button', className: 'mvp_filter', 'aria-pressed': pressed, title: tooltip,
      onClick: () => { setMatchFold(null); action(); clientTrace('filters', 'change', { status: key }) } }, label)
    const actionButton = (label, title, action, off) => h('button', { type: 'button', className: 'mvp_button', disabled: off, title: t(title), onClick: action }, t(label))
    const banner = (text, warn = false) => h('div', { className: 'mvp_banner' + (warn ? ' mvp_banner--warn' : ''), role: warn ? 'alert' : 'status' }, text)
    let confirmation = null
    if (confirm?.kind === 'visibility') {
      const block = confirm.byModel === byModel && blocks.find(item => item.key === confirm.group)
      const current = confirm.group === undefined ? hiddenMatches : (confirm.visible ? block?.hidden : block?.shown) ?? []
      const currentIds = new Set(current.map((r) => overrideIdentity(r.provider, r.model)))
      const changed = confirm.epoch !== state.epoch || confirm.visibilityInstance !== snapshot.instance || confirm.visibilityRevision !== snapshot.revision || currentIds.size !== confirm.routes.length || confirm.routes.some((r) => !currentIds.has(overrideIdentity(r.provider, r.model)))
      const count = confirm.routes.length
      confirmation = h(SettingsConfirm, { title: t(confirm.visible ? 'page.confirmEnable' : 'page.confirmDisable', { count }),
        description: t('page.confirmScope', { scope: confirm.scope, count }), targets: confirm.routes, targetLabel: t('page.confirmTargets', { count }),
        confirmLabel: t(confirm.visible ? 'page.doEnable' : 'page.doDisable', { count }), cancelLabel: t('page.cancel'),
        disabled, changed: changed ? t('page.confirmChanged') : null,
        onCancel: cancelConfirm, onConfirm: () => { if (disabled || changed) return; changeVisibility(confirm.routes, confirm.visible); cancelConfirm() },
      })
    } else if (confirm?.kind === 'discard') {
      confirmation = h(SettingsConfirm, { title: t('override.discardTitle'), description: t('override.discardDescription', { name: editing?.entry.model ?? '' }),
        confirmLabel: t('override.discard'), cancelLabel: t('override.keepEditing'), disabled: overrideState.pending,
        onCancel: cancelConfirm, onConfirm: () => { if (overrideState.pending) return; setConfirm(null); if (confirm.next) openEditor(confirm.next.group, confirm.next.model, confirm.trigger); else closeEditor() },
      })
    }
    return h('section', {
      className: 'mvp_card mvp_directory', id: directoryId, 'aria-label': t('page.title'), hidden: !active,
    },
      h('div', { className: 'mvp_head' }, h('div', { className: 'mvp_headMain' }, h('h2', { className: 'mvp_title' }, t('page.title')),
        h('span', { className: 'mvp_summary', role: loading ? 'status' : undefined }, total ? t('page.summary', { visible: total - hiddenCount, total }) : t(loading ? 'page.loading' : 'page.empty'))),
        h('div', { className: 'mvp_headActions' },
          h(ModelCsvExport, { catalog, epoch: state.epoch, t }),
          actionButton(refreshing ? 'page.refreshing' : 'page.refresh', 'page.refreshTitle', () => runCatalogAction(false), busy || refreshing || reloading),
          actionButton(reloading ? 'page.reloading' : 'page.reload', features.includes('reload') ? 'page.reloadTitle' : 'page.reloadUnavailable', () => runCatalogAction(true), busy || reloading || !features.includes('reload')),
        ),
      ),
      rankHint ? h('div', {role:'status',className:'mvp_cardNote'},rankHint) : null,
      featureEnabled(state, 'backup') && h(BackupPanel, { key:'backups:'+state.epoch, t, active, onRestored: () => Promise.all([
        visibilityStore.load({supersede:true}),overrides.load({supersede:true}),catalog.afterChange({fresh:false})]) }),
      h('div', { className: 'mvp_filters' },
        h('div', { className: 'mvp_filterFields' },
          h('input', { className: 'mvp_searchInput', type: 'search', value: query, ref: searchInput, placeholder: t('page.searchPlaceholder'), 'aria-label': t('page.searchPlaceholder'),
            onInput: (event) => changeFilter(setQuery, event.target.value) }),
          h('select', { className: 'mvp_contextSelect', value: family, 'aria-label': t('directory.family'), onChange: (event) => changeFilter(setFamily, event.target.value) },
            h('option', { value: '' }, t('directory.family.all')),
            (family && !families.includes(family) ? [...families, family] : families).map(name => h('option', { key: name, value: name }, name === OTHER_FAMILY ? t('directory.family.other') : name))),
          h('select', { className: 'mvp_contextSelect', value: contextRange, 'aria-label': t('directory.context'), title: t('directory.rangeHint'), onChange: (event) => changeFilter(setContextRange, event.target.value) },
            CONTEXT_RANGES.map(key => h('option', { key, value: key }, t('directory.context.' + key)))),
          h('select', { className: 'mvp_contextSelect', value: visibility, 'aria-label': t('page.visibility.label'), onChange: (event) => changeFilter(setVisibility, event.target.value) },
            ['all', 'enabled', 'disabled'].map((key) => h('option', { key, value: key }, t('page.visibility.' + key)))),
        ),
        h('div', { className: 'mvp_filterGroup', role: 'group', 'aria-label': t('override.kind') }, options.map(([key, count]) => filterButton(key, t('page.filter.' + key) + ' ' + count, filter === key, () => setFilter(key)))),
        h('div', { className: 'mvp_filterGroup' },
          filterButton('favorites', t('order.only'), onlyFavorites, () => setOnlyFavorites(!onlyFavorites), t('order.rankHint')),
          filterButton('multimodal', t('page.capability.multimodal'), multimodalOnly, () => setMultimodalOnly(!multimodalOnly), t('page.capability.multimodalTitle')),
          filterButton('reasoning', t('page.capability.reasoning'), reasoningOnly, () => setReasoningOnly(!reasoningOnly), t('page.capability.reasoningTitle')),
        ),
      ),
      h('div', { className: 'mvp_listTools' },
        activeFilters ? h('span', { className: 'mvp_summary', role: 'status' }, t('page.matchCount', { count: matchCount })) : null,
        activeFilters ? h('button', { type: 'button', className: 'mvp_button mvp_button--quiet', onClick: resetFilters }, t('page.clearFilters')) : null,
        h('button', { type: 'button', className: 'mvp_button mvp_button--quiet', disabled: disabled || !hiddenMatches.length,
          onClick: (event) => startConfirm({ kind: 'visibility', visible: true, routes: hiddenMatches, scope: t(activeFilters ? 'page.scopeFiltered' : 'page.scopeCatalog') }, event) },
          t(activeFilters ? 'page.showMatches' : 'page.showAll', { count: hiddenMatches.length })),
        h('button', { type: 'button', className: 'mvp_button mvp_button--quiet', disabled: !blocks.length, onClick: () => fold(blocks, !anyCollapsed) },
          t(activeFilters ? anyCollapsed ? 'page.expandMatches' : 'page.collapseMatches' : anyCollapsed ? 'page.expandGroups' : 'page.collapseGroups')),
        h('details', { className: 'mvp_details' }, h('summary', null, t('page.listHelp')), h('p', null, t('page.listHint')), h('p', null, t('directory.filterHint')), h('p', null, t('directory.rangeHint'))),
      ),
      !hiddenWritable && !snapshot.refreshing && !snapshot.pending && snapshot.status !== 'loading' && snapshot.status !== 'idle' ? banner(t('page.visibilityReadOnly')) : null,
      failed.length ? banner(t('page.probeFailures', { names: failed.map((entry) => entry.name || entry.id).join(' · ') }), true) : null,
      state.source === 'catalog' && state.detailsError ? banner(t('page.metaFallback')) : null,
      state.failures.length ? banner(t('page.providerFailures', { names: state.failures.map((entry) => entry.name || entry.id).join(' · ') }), true) : null,
      supportsOverrides && overrideState.available === false ? banner(t('override.unavailable')) : null,
      supportsOverrides && overrideState.status === 'error' ? banner(h(React.Fragment, null, t('override.listFailed', { message: overrideState.error }), ' ',
        h('button', { type: 'button', className: 'mvp_button', onClick: () => { void overrides.load() } }, t('override.retryList'))), true) : null,
      error ? banner(error, true) : null,
      state.error ? banner(t('page.error', { message: state.error }), true) : null,
      h('div', { className: 'mvp_groups' }, rows),
      !matchCount && !loading && !state.error ? h('p', { className: 'mvp_note' }, t(total && activeFilters ? 'page.filterEmpty' : 'page.empty')) : null,
      active ? confirmation : null,
    )
  }

  function ModelVisibilitySection({ t, state }) {
    const [view, setView] = React.useState({ active: 'providers', catalog: false, tools: false, toolPage: 'tools', modules: false })
    const directoryId = React.useId()
    const toolsId = React.useId()
    const modulesId = React.useId()
    const featuresKnown = state.source === 'host' && Array.isArray(state.learned?.features)
    const features = featuresKnown ? state.learned.features : EMPTY
    const canSetSourceMode = features.includes('verifySourceModes')
    const supportsVerify = canSetSourceMode || features.includes('verifyWeb')
    const observeVerify = !featuresKnown || features.includes('verify') || supportsVerify
    const inTools = view.active === 'tools'
    const activeTools = inTools && view.toolPage === 'tools'
    const activeModules = inTools && view.toolPage === 'modules'
    const vis = useSource(visibilityStore)
    const [pickerError,setPickerError] = React.useState(false)
    // These tools have their own versioned, read-before-write APIs. Don't wait
    // for relay probes to finish, or destroy a draft on a temporary fallback.
    const canReadNotes = featureEnabled(state, 'subagent-descriptions') && (!featuresKnown || features.includes('subagentDescriptions'))
    const keepNotes = canReadNotes || Boolean(subagentDescriptions?.getSnapshot().snapshot)
    const tools = h('section', {
      className: 'mvp_modelTools', id: toolsId, 'aria-label': t('page.tools'), hidden: !activeTools,
    }, view.tools ? [
      h(SelectionOptions, {key:'selection',prefs:readPreferences(vis.value?.preferences),t,
        disabled:!vis.writable || vis.status !== 'ready' || vis.refreshing || vis.pending,
        save:async prefs=>{setPickerError(false);try{if(!await visibilityStore.savePreferences(prefs,vis))setPickerError(true)}catch{setPickerError(true)}}}),
      pickerError ? h('p',{key:'picker-error',role:'alert',className:'mvp_cardNote'},t('page.visibilityFailed')) : null,
      inTools && featureEnabled(state, 'command-mode') && commandMode && (!featuresKnown || features.includes('commandMode')) ? h(CommandModeSettings, { key: 'command', api: commandMode, t }) : null,
      subagentDescriptions && keepNotes ? h('div', { key: 'notes', hidden: !canReadNotes }, h(SubagentDescriptions, { api: subagentDescriptions, catalog: state, t })) : null,
      !canReadNotes && keepNotes ? h('p', { key: 'notes-paused', className: 'mvp_cardNote', role: 'status' }, t('directory.notesUnavailable')) : null,
      featureEnabled(state, 'capability-verifier') && h(VerifyPanel, { key: 'verify', active: activeTools, verify, catalog: state, t, observeVerify, canUse: featuresKnown && state.status === 'ready' && supportsVerify, onFinished: catalog.afterChange,
        canFullScan: supportsVerify && features.includes('verifyFullScan'), canSetMode: features.includes('verifyModes'), canSetSourceMode }),
      h(AboutPanel, { key: 'about:' + state.epoch, t, features, active: activeTools }),
    ] : null)
    const sections = [['providers', 'page.providers'], ['catalog', 'page.title', directoryId], ['tools', 'page.tools', view.toolPage === 'modules' ? modulesId : toolsId]]
    const toolPages = [['tools', 'page.tools', toolsId], ['modules', 'features.title', modulesId]]
    return h(React.Fragment, null,
      h('nav', { className: 'mvp_modelNav', 'aria-label': t('page.sections'), 'data-mvp-model-view': view.active },
        sections.map(([id, label, panel]) => h('button', {
          key: id, type: 'button', 'aria-pressed': id === view.active, 'aria-controls': panel,
          onClick: () => setView(previous => ({ ...previous, active: id, [id]: true })),
        }, t(label))),
      ),
      inTools && h('nav', { className: 'mvp_toolsNav', 'aria-label': t('features.sections'), 'data-mvp-tool-view': view.toolPage },
        toolPages.map(([id, label, panel]) => h('button', {
          key: id, type: 'button', 'aria-pressed': id === view.toolPage, 'aria-controls': panel,
          onClick: () => setView(previous => ({ ...previous, toolPage: id, [id]: true })),
        }, t(label))),
      ),
      h('div', { className: 'mvp_page', hidden: view.active === 'providers' },
        view.catalog ? h(ModelDirectory, { t, state, features, active: view.active === 'catalog', directoryId }) : h('section', { id: directoryId, hidden: true }),
        tools,
        h('section', { className: 'mvp_modules', id: modulesId, 'aria-label': t('features.title'), hidden: !activeModules },
          view.modules && h(FeatureOverview, { h, t, React, request, features: state.features }))),
    )
  }
  return function HostModelVisibilitySection({ t }) {
    const state = useSource(catalog)
    return h(ModelVisibilitySection, { key: state.epoch, t, state })
  }
}

export { makeSection }
