import { replaceMethod } from '../composer-filter.mjs'
import { createFamilyStore, familyEnabled, familyOptions } from '../selector-family.mjs'
import { installFamilyPicker } from '../selector-picker.mjs'

/**
 * Only /model separates popup headings from the provider in the chosen ID.
 * This optional, version-guarded adapter changes its options, never onSelect,
 * dispatch, availability, popup state or any other command. Unsupported/frozen
 * registries still get the ordinary filtered provider list via the directory.
 */
export function patchModelCommand(scope, form, featureStore, originalOf) {
  const contributions = scope.commandUi?.live?.contributions
  if (!featureStore || !(contributions instanceof Map)) return
  const enabled = () => familyEnabled(form.getSnapshot()?.value?.preferences, featureStore.getSnapshot()?.features)
  let active = true
  let attached, restore
  let generation = 0
  const attach = () => {
    if (!active) return
    const command = enabled() ? contributions.get('model') : undefined
    const ui = command?.ui
    if (ui === attached) return
    const currentGeneration = ++generation
    restore?.()
    restore = attached = undefined
    if (command?.name !== 'model' || ui?.kind !== 'popupSelect' || ui.searchMode !== 'fuzzy-label' ||
        typeof ui.options !== 'function' || typeof ui.onSelect !== 'function') return
    const original = ui.options
    try {
      restore = replaceMethod(ui, 'options', function (...args) {
        const result = original.apply(this, args)
        if (!active || currentGeneration !== generation || !enabled()) return result
        return Promise.resolve(result).then(options => {
          if (!active || currentGeneration !== generation || args[1]?.aborted) return options
          try {
            const preferences = form.getSnapshot()?.value?.preferences
            const features = featureStore.getSnapshot()?.features
            if (!familyEnabled(preferences, features)) return options
            const snapshot = scope.modelDirectories.directoryFor(args[0].sessionId).store.getSnapshot()
            return familyOptions(options, snapshot, preferences, features, originalOf)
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
  const stopFeatures = featureStore.subscribe(attach)
  return () => {
    active = false
    unsubscribe()
    stopFeatures()
    restore?.()
    attached = undefined
  }
}

export function installPicker({ scope, React, visibility, row, originalModel }) {
  const store = createFamilyStore(row)
  const remove = installFamilyPicker(scope, visibility, store, React, originalModel)
  let command
  try {
    command = scope.inject(['commandUi'], child => {
      child.effect(() => patchModelCommand(child, visibility, store, originalModel), 'the-model-list: /model family headings')
    })
  } catch (error) {
    remove()
    store.dispose()
    throw error
  }
  return () => {
    store.update(undefined)
    command?.dispose()
    remove()
    store.dispose()
  }
}
