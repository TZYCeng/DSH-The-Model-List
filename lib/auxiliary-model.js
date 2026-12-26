const DEFAULT_TASK = Object.freeze({
  id: 'capability-checker',
  label: 'Model capability checker',
  defaultModel: 'auxiliary',
  defaultEffort: 'inherit',
})

function routeOf(value) {
  const route = value?.route ?? value
  if (route === null || typeof route !== 'object') return undefined
  const provider = typeof route.provider === 'string' ? route.provider.trim() : ''
  const model = typeof route.model === 'string' ? route.model.trim() : ''
  return provider && model ? { provider, model } : undefined
}

async function primaryOf(primary) {
  return routeOf(typeof primary === 'function' ? await primary() : primary)
}

/** Lazily binds the official DSH auxiliary slot and falls back to the primary route. */
export function createAuxiliarySlot(ctx, { task = DEFAULT_TASK, importer = spec => import(spec) } = {}) {
  const descriptor = Object.freeze({ ...DEFAULT_TASK, ...task })
  let bindingPromise
  const bind = async () => {
    if (!bindingPromise) bindingPromise = Promise.resolve().then(async () => {
      try {
        const mod = await importer('@deepseek-ai/dsh-auxiliary-model')
        const bindSlot = mod?.AuxiliaryModel?.bindSlot
        return typeof bindSlot === 'function' ? bindSlot(ctx, descriptor, 'builtin') : null
      } catch {
        return null
      }
    })
    return bindingPromise
  }
  return Object.freeze({ task: descriptor, bind, async resolve(primary, signal) {
    signal?.throwIfAborted?.()
    const binding = await bind()
    if (binding?.resolve) return binding.resolve(primary, signal)
    const route = await primaryOf(primary)
    if (!route) throw Object.assign(new Error('Select a primary or auxiliary model first.'), { code: 'AUXILIARY_MODEL_UNAVAILABLE' })
    return { route }
  } })
}

export async function resolveCheckerSelection(selection, { slot, primary, signal } = {}) {
  const source = selection?.source ?? 'fixed'
  if (source === 'auxiliary') {
    if (!slot || typeof slot.resolve !== 'function') throw Object.assign(new Error('The official auxiliary model is unavailable.'), { code: 'AUXILIARY_MODEL_UNAVAILABLE' })
    const resolved = await slot.resolve(primary, signal)
    const route = routeOf(resolved)
    if (!route) throw Object.assign(new Error('The auxiliary model did not resolve to a route.'), { code: 'AUXILIARY_MODEL_UNAVAILABLE' })
    return { ...route, ...(typeof resolved.configure === 'function' ? { configure: resolved.configure } : {}) }
  }
  if (source !== 'fixed') throw new TypeError('checker selection source must be fixed or auxiliary')
  const route = routeOf(selection)
  if (!route) throw new TypeError('fixed checker selection requires provider and model')
  return route
}

export { DEFAULT_TASK as OFFICIAL_AUXILIARY_TASK }