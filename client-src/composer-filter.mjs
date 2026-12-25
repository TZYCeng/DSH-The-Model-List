import { clientTrace } from './diagnostic-events.mjs'
import { createSelectorView, familyEnabled, familyOptions, rankModels } from './selector-models.mjs'
import { installFamilyPicker } from './selector-picker.mjs'

export { rankModels }

/** Patch one method while preserving its previous own/inherited shape. */
function replaceMethod(target, name, wrapper) {
  const original = Object.getOwnPropertyDescriptor(target, name)
  Object.defineProperty(target, name, {
    configurable: original?.configurable ?? true,
    enumerable: original?.enumerable ?? false,
    writable: original && 'writable' in original ? original.writable : true,
    value: wrapper,
  })
  return () => {
    if (Object.getOwnPropertyDescriptor(target, name)?.value !== wrapper) return
    if (original) Object.defineProperty(target, name, original)
    else delete target[name]
  }
}

/**
 * Only project the per-session reader. In particular do NOT patch the shared
 * catalog, RPC or LLM registry: the Models account check, subagent allowlist,
 * full management view and the native reasoning/routability checks need them.
 */
export function patchDirectoryStore(store, form, view = createSelectorView(form)) {
  const readBase = store.getSnapshot.bind(store)
  const publishBase = typeof store.set === 'function' ? store.set.bind(store) : null
  let active = true
  let snapshot = readBase()
  let published = snapshot
  let lastBase, lastProjection

  const current = () => {
    const baseSnapshot = readBase()
    if (!active) return baseSnapshot
    const project = view.getProjection()
    if (baseSnapshot === lastBase && project === lastProjection) return snapshot
    const next = project(baseSnapshot)
    // Keep useSyncExternalStore stable for edits that did not affect this session.
    const sameGroups = baseSnapshot === lastBase && next !== baseSnapshot && snapshot !== baseSnapshot &&
      next.groups.length === snapshot.groups.length && next.groups.every((group, index) => {
        const prior = snapshot.groups[index]
        return group === prior || (group.id === prior.id && group.models.length === prior.models.length &&
          group.models.every((model, modelIndex) => model === prior.models[modelIndex]))
      })
    lastBase = baseSnapshot
    lastProjection = project
    if (!sameGroups) snapshot = next
    return snapshot
  }

  const restoreSnapshot = replaceMethod(store, 'getSnapshot', current)
  // Existing subscribers must see attach, preference changes and detach. Only
  // republish a shallow copy of the FULL state; never write a filtered catalog.
  const notify = () => { if (publishBase) publishBase({ ...readBase() }) }
  return {
    emit() {
      if (published === current()) return
      notify()
      published = current()
    },
    restore({ notifyReaders = true } = {}) {
      if (!active) return
      const changed = current() !== readBase()
      active = false
      restoreSnapshot()
      if (changed && notifyReaders) notify()
      snapshot = published = lastBase = lastProjection = null
    },
  }
}

/**
 * Only /model separates popup headings from the provider in the chosen ID.
 * This optional, version-guarded adapter changes its options, never onSelect,
 * dispatch, availability, popup state or any other command. Unsupported/frozen
 * registries still get the ordinary filtered provider list via the directory.
 */
export function patchModelCommand(scope, form) {
  const contributions = scope.commandUi?.live?.contributions
  if (!(contributions instanceof Map)) return
  let active = true
  let attached, restore
  const attach = () => {
    if (!active) return
    const command = contributions.get('model')
    const ui = command?.ui
    if (ui === attached) return
    restore?.()
    restore = attached = undefined
    if (command?.name !== 'model' || ui?.kind !== 'popupSelect' || ui.searchMode !== 'fuzzy-label' ||
        typeof ui.options !== 'function' || typeof ui.onSelect !== 'function') return
    const original = ui.options
    try {
      restore = replaceMethod(ui, 'options', function (...args) {
        const result = original.apply(this, args)
        if (!active || attached !== ui || !familyEnabled(form.getSnapshot()?.value?.preferences)) return result
        return Promise.resolve(result).then(options => {
          if (!active || attached !== ui || args[1]?.aborted) return options
          try {
            const preferences = form.getSnapshot()?.value?.preferences
            if (!familyEnabled(preferences)) return options
            const snapshot = scope.modelDirectories.directoryFor(args[0].sessionId).store.getSnapshot()
            return familyOptions(options, snapshot, preferences)
          } catch {
            return options // The Session may have gone away while the catalog was loading.
          }
        })
      })
      attached = ui
    } catch { /* An immutable contribution stays native. */ }
  }
  attach()
  // The native contribution also waits for modelDirectories during startup.
  void Promise.resolve().then(attach)
  const unsubscribe = form.subscribe(attach)
  return () => {
    active = false
    unsubscribe()
    restore?.()
    attached = undefined
  }
}

/** Patch live and future directories without retaining closed sessions. */
export function installComposerFilter(scope, form, overrides) {
  const models = scope.modelDirectories
  const original = models.directoryFor
  if (typeof original !== 'function') return
  const view = createSelectorView(form, overrides)

  scope.effect(() => {
    let active = true
    const records = new Map()
    const notify = () => { for (const record of records.values()) record.emit() }
    let stopKinds
    const ensure = (directory) => {
      const store = directory?.store
      if (!active || !store || records.has(store)) return directory
      let record
      try {
        record = patchDirectoryStore(store, form, view)
        let restoreDispose
        const stop = (notifyReaders) => {
          if (!records.delete(store)) return
          if (!records.size) { stopKinds?.(); stopKinds = undefined }
          clientTrace('composer', 'detach', { count: records.size })
          restoreDispose?.()
          record.restore({ notifyReaders })
        }
        const dispose = directory.dispose
        if (typeof dispose !== 'function') throw new Error('Directory has no scope disposer')
        restoreDispose = replaceMethod(directory, 'dispose', function (...args) {
          stop(false)
          return dispose.apply(this, args)
        })
        records.set(store, { emit: record.emit, stop })
        // Settings alone needs no extra read. Share the override subscription
        // across live composer directories and release it with the final one.
        if (records.size === 1) stopKinds = overrides?.subscribe(notify, { selector: true })
        clientTrace('composer', 'attach', { count: records.size })
        record.emit()
      } catch {
        // An unwritable store or directory must not break model selection.
        const installed = records.get(store)
        if (installed) installed.stop(false)
        else record?.restore({ notifyReaders: false })
      }
      return directory
    }

    let restoreResolver
    try {
      restoreResolver = replaceMethod(models, 'directoryFor', function (...args) {
        return ensure(original.apply(this, args))
      })
    } catch {
      return
    }
    const live = models.live?.directories?.values
    if (live instanceof Set) for (const directory of live) ensure(directory)
    const stopForm = form.subscribe(notify)

    return () => {
      active = false
      restoreResolver()
      stopForm()
      for (const record of records.values()) record.stop(true)
    }
  }, 'the-model-list: filtered model directory')

  // Direct RPC callers have no trustworthy purpose or current Session field.
  // Picker plugins can opt in with ctx.modelListSelectors.project(value, current)
  // and subscribe(listener). Cordis owns this provision and all nested effects.
  try { scope.provide?.('modelListSelectors', view) } catch { /* already provided */ }
  scope.inject?.(['commandUi', 'sessions', 'remote', 'remote.session'], child => {
    child.effect(() => patchModelCommand(child, form), 'the-model-list: /model family headings')
  })
  scope.inject?.(['slots', 'locale', 'sessions', 'remote', 'remote.session'], child => {
    installFamilyPicker(child, form)
  })
}
