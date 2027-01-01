/**
 * Host half of the the-model-list plugin.
 *
 * Wires the directory, verifier, guarded reasoning operations and diagnostics.
 * Visibility preferences have two additional lifecycle rules:
 *
 * 1. Own the `the-model-list` settings namespace: `hidden` is a volatile
 *    Config field, so the Host settings document persists the browser's choices
 *    and `settings.describe` projects them back to the Client. The generated
 *    configuration page is disabled because the plugin's own settings section
 *    is the editing surface.
 * 2. Keep a shadow copy of that list outside the profile patch layer
 *    (profile-scoped `hidden.json` from profile-store.js), because the patch layer is
 *    rebuilt from scratch in several ordinary situations — a profile repair,
 *    a plugin reinstall, or any write whose value equals the inherited default
 *    (the settings writer then deletes the row). Without a shadow copy the row
 *    silently disappears and every model becomes visible again after the next
 *    reload. The schema default is seeded from that file, so a rebuilt patch
 *    layer restores the last known list instead of an empty one.
 *
 * Each entry is an opaque `provider/model` key; the Client never parses it.
 *
 * @module index.js
 */
import fs from 'node:fs'
import z from '@deepseek-ai/schemastery'

import { createModelInfoService } from './lib/model-info.js'
import { createLearnedCatalog } from './lib/learned-catalog.js'
import { createOverrideStore } from './lib/model-overrides.js'
import { createCapabilityVerifier } from './lib/check-catalog.js'
import { createCheckerSearchBridge } from './lib/checker-search-bridge.js'
import { createProviderProbe, readProviderProfiles } from './lib/provider-probe.js'
import { createProviderSync } from './lib/provider-sync.js'
import { registerCoreRoutes } from './lib/host-routes.js'
import { registerSupportRoutes, wrapConnection } from './lib/host-http.js'
import { createDebugTrace } from './lib/debug-trace.js'
import { createVersionInfo } from './lib/version-info.js'
import { createBulkEffortService } from './lib/bulk-efforts.js'
import { profileDataFile } from './lib/profile-store.js'
import { withStoreLock } from './lib/store-lock.js'
import { registerVisibilityRoute } from './lib/visibility-route.js'
import { registerVisibleCatalog } from './lib/visible-catalog.js'
import { createFeatureRegistry } from './lib/feature-registry.js'
import { DEFAULT_FEATURE_IDS, FEATURE_DEFINITIONS } from './lib/feature-catalog.js'
import { createFeatureManager } from './lib/feature-manager.js'
import { registerFeatureManagementRoutes } from './lib/feature-management-routes.js'
import { createAuxiliarySlot } from './lib/auxiliary-model.js'

// Keep the settings schema stable across installs without loading optional code.
const COMMAND_MODE_FIELD = 'commandModeInPrompt'
const SUBAGENT_DESCRIPTION_FIELDS = {
  enabled: 'subagentDescriptionsEnabled', injectIntoPrompt: 'subagentDescriptionsInPrompt', entries: 'subagentModelDescriptions',
}
const MAX_SUBAGENT_DESCRIPTION_LENGTH = 160, MAX_SUBAGENT_DESCRIPTIONS = 256
const MAX_SUBAGENT_PROVIDER_LENGTH = 512, MAX_SUBAGENT_MODEL_LENGTH = 1024

/** Settings namespace this entry owns; also the loader row id. */
const ENTRY = 'the-model-list'
/** Config field carrying the hidden model keys. */
const FIELD = 'hidden'
/** Shadow store location below `$DSH_HOME`. */
const STORE_FILE = 'hidden.json'

/** Absolute path of the shadow copy. */
function storeFile() {
  return profileDataFile(STORE_FILE)
}

/** Keep only string entries, so a hand-edited file can never break the schema. */
function asKeyList(value) {
  if (!Array.isArray(value)) return []
  return value.filter((key) => typeof key === 'string')
}

/** Read the shadow copy; a missing or unreadable file simply yields an empty list. */
function readStored() {
  try {
    const parsed = JSON.parse(fs.readFileSync(storeFile(), 'utf8'))
    return asKeyList(Array.isArray(parsed) ? parsed : parsed?.[FIELD])
  } catch (_error) {
    return []
  }
}

/** Replace the shadow copy atomically; a failure must never break the plugin. */
function writeStored(list) {
  const file = storeFile()
  withStoreLock(file, () => {
    // An incomplete external edit is not an empty list. Leave its contents intact.
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (!Array.isArray(parsed) && !Array.isArray(parsed?.[FIELD])) throw new Error('Unreadable visibility state')
    }
    const temp = `${file}.${process.pid}.tmp`
    try {
      fs.writeFileSync(temp, `${JSON.stringify({ [FIELD]: list }, null, 2)}\n`, { mode: 0o600 })
      fs.renameSync(temp, file)
    } finally { try { fs.unlinkSync(temp) } catch (e) { if (e.code !== 'ENOENT') throw e } }
  })
}

/**
 * Restored default: a rebuilt settings document keeps the last hidden list
 * instead of falling back to "everything visible".
 */
const RESTORED = readStored()

/** Model keys the composer must stop offering, in the order they were hidden. */
export const Config = z.object({
  hidden: z.array(z.string()).default(RESTORED).volatile(),
  pickerPreferences: z.object({
    takeover: z.boolean().default(true), byFamily: z.boolean().default(true),
    favorites: z.array(z.string()).default([]), pins: z.array(z.string()).default([]), order: z.array(z.string()).default([]),
  }).default({}).volatile(),
  [COMMAND_MODE_FIELD]: z.boolean().default(false).volatile(),
  [SUBAGENT_DESCRIPTION_FIELDS.enabled]: z.boolean().default(false).volatile(),
  [SUBAGENT_DESCRIPTION_FIELDS.injectIntoPrompt]: z.boolean().default(false).volatile(),
  [SUBAGENT_DESCRIPTION_FIELDS.entries]: z.array(z.object({
    provider: z.string().min(1).max(MAX_SUBAGENT_PROVIDER_LENGTH).required(),
    model: z.string().min(1).max(MAX_SUBAGENT_MODEL_LENGTH).required(),
    description: z.string().min(1).max(MAX_SUBAGENT_DESCRIPTION_LENGTH).required(),
  })).max(MAX_SUBAGENT_DESCRIPTIONS).default([]).volatile(),
  /** Probe relay endpoints for capability metadata (set THE_MODEL_LIST_PROBE=0 to disable). */
  probe: z.boolean().default(true),
  /** Optional feature packs; the core catalog remains mandatory. */
  features: z.array(z.string()).default(DEFAULT_FEATURE_IDS).volatile(),
})

/**
 * Disable the generated configuration page and keep the shadow copy current.
 * @param ctx - plugin context.
 * @param config - resolved plugin config; `hidden` is a stable volatile reference.
 */
export function apply(ctx, config) {
  const logger = ctx.logger ?? console
  const featureRegistry = createFeatureRegistry({ logger })
  for (const definition of FEATURE_DEFINITIONS) featureRegistry.register(definition)
  let featureFile
  try { featureFile = profileDataFile('features.json', { importLegacy: false }) }
  catch { logger.warn?.('Feature preferences unavailable; using configured defaults.') }
  const manager = createFeatureManager({ ctx, selected: config.features, file: featureFile })
  const featureManifest = manager.manifest()
  const enabled = id => featureManifest.features.some(feature => feature.id === id && feature.enabled)
  const auxiliarySlot = enabled('official-auxiliary-model') ? createAuxiliarySlot(ctx) : null
  void auxiliarySlot?.bind()
  ctx.effect(() => () => featureRegistry.dispose(), 'the-model-list: feature registry')
  ctx.inject(['settings'], (child) => {
    child.effect(() => child.settings.configure({ auto: false }, ctx.fiber))
  })
  const readField = field => {
    const value = config?.[field]
    return typeof value?.get === 'function' ? value.get() : value
  }
  const optedIn = field => readField(field) === true
  const commandMode = manager.host('command-mode')
  const descriptions = manager.host('subagent-descriptions')
  if (commandMode) ctx.inject(['systemPrompt'], scope => {
    commandMode.registerCommandModePrompt(scope, () => manager.isEnabled('command-mode') && optedIn(COMMAND_MODE_FIELD))
  })
  // Register discovery before adding optional subagent notes, so both use
  // the same snapshot policy without modifying DSH's authorization service.
  const diagnostics = createDebugTrace()
  const { trace } = diagnostics
  ctx.effect(() => () => diagnostics.dispose(), 'the-model-list: debug journal')
  const overrides = createOverrideStore({ file: profileDataFile('overrides.json'), logger, trace })
  const liveList = () => asKeyList(readField(FIELD))
  const visibilityState = {}
  const { createRouteFilter, readCatalog } = registerVisibleCatalog(ctx, {
    liveList, overrides, getPreferences: () => readField('pickerPreferences'),
    getSettings: () => ctx.settings, namespace: ENTRY, visibilityState,
  })
  const descriptionServices = scope => ({
    createRouteFilter,
    getSettings: () => scope.settings, namespace: ENTRY, tools: scope.tools, sessionProjections: scope.sessionProjections,
    getSubagentModelSelection: () => scope.get('subagentModelSelection'),
  })
  const notesEnabled = field => manager.isEnabled('subagent-descriptions') && optedIn(field)
  if (descriptions) ctx.inject(['settings', 'tools', 'sessionProjections'], (scope) => {
    descriptions.registerSubagentDescriptionHook(scope, { ...descriptionServices(scope), isSharingEnabled: () => notesEnabled(SUBAGENT_DESCRIPTION_FIELDS.enabled) })
  })
  if (descriptions) ctx.inject(['settings', 'tools', 'sessionProjections', 'systemPrompt'], (scope) => {
    descriptions.registerSubagentDescriptionPrompt(scope, {
      ...descriptionServices(scope), isPromptEnabled: () => notesEnabled(SUBAGENT_DESCRIPTION_FIELDS.injectIntoPrompt),
    })
  })

  // The learned capability snapshot replaces the abandoned static catalog:
  // the online verification run seeds it, and every same-named model served
  // later resolves against the cached rows. See `lib/learned-catalog.js`.
  // Tests may inject a store through the inject scope (`scope.get('learned')`).
  let learned = null
  const learnedFor = () => {
    if (learned !== null) return learned
    learned = createLearnedCatalog({ file: profileDataFile('learned.json'), logger, trace })
    return learned
  }

  let written
  const persist = () => {
    const list = liveList()
    const signature = JSON.stringify(list)
    if (signature === written) return
    try {
      writeStored(list)
      trace('visibility', 'shadow.saved', { count: list.length })
      written = signature
    } catch (error) {
      if (typeof logger.warn === 'function') {
        trace('visibility', 'shadow.failed', { ok: false })
        logger.warn('the-model-list: could not write the shadow copy')
        logger.warn(error)
      }
    }
  }

  ctx.effect(() => {
    const disposers = []
    /**
     * A volatile-only settings write updates the reference in place and emits
     * `loader/volatile-update`; the settings document event covers the same
     * change when the loader reports it differently.
     */
    const onConfigChanged = (paths) => {
      if (
        Array.isArray(paths) &&
        !paths.some((item) => Array.isArray(item) && item[0] === FIELD)
      ) {
        return
      }
      persist()
    }
    if (typeof ctx.on === 'function') {
      disposers.push(
        ctx.on('loader/volatile-update', (paths) => {
          onConfigChanged(paths)
        }),
      )
      disposers.push(
        ctx.on('settings/document-updated', (ns) => {
          if (ns === ENTRY) onConfigChanged()
        }),
      )
    }
    return () => {
      for (const dispose of disposers) {
        try {
          if (typeof dispose === 'function') dispose()
        } catch (_error) {
          // A listener may already be gone during teardown.
        }
      }
    }
  }, 'the-model-list: shadow copy')

  ctx.effect(() => {
    persist()
    return () => persist()
  }, 'the-model-list: shadow baseline')

  // The capability catalog is a read-only projection of the live LLM registry,
  // enriched with the provider profile (settings) and the relay's own model
  // listing. It is served over an authenticated same-origin route because the
  // shipped `session.modelCatalog` projection drops context windows and
  // modalities, and a custom relay reports `input: []` for almost everything.
  ctx.inject(['llm', 'connection'], (scope) => {
    const connection = scope.connection
    if (scope.llm === undefined) {
      if (typeof logger.warn === 'function') {
        logger.warn('the-model-list: llm service unavailable; capability route not registered')
      }
      return
    }
    if (connection === undefined || typeof connection.fetch?.register !== 'function') {
      if (typeof logger.warn === 'function') {
        logger.warn('the-model-list: connection.fetch unavailable; capability route not registered')
      }
      return
    }

    // Optional services: without them the page still renders adapter + catalog
    // facts, it just cannot probe relay endpoints.
    const settings = scope.get?.('settings')
    const credentials = scope.get?.('credentials')
    const configEditor = scope.get?.('configEditor')
    const probeEnabled = config?.probe !== false && process.env.THE_MODEL_LIST_PROBE !== '0'
    const probe =
      probeEnabled && settings !== undefined
        ? createProviderProbe({ settings, llm: scope.llm, configEditor, credentials, logger, trace })
        : null

    // Reads and guarded writes both need local declarations, even without network probes.
    let fallbackProfiles = null
    const readLocalProfiles = () => {
      if (fallbackProfiles !== null) return fallbackProfiles
      if (typeof settings?.describe !== 'function') return new Map()
      try {
        fallbackProfiles = readProviderProfiles(settings.describe(), { llm: scope.llm, configEditor })
      } catch (_error) {
        fallbackProfiles = new Map()
      }
      return fallbackProfiles
    }
    const clearFallbackProfiles = () => {
      fallbackProfiles = null
    }

    const learnedService =
      (typeof scope.get === 'function' ? scope.get('learned') : undefined) ?? learnedFor()

    // Use the same exact declarations for the catalog's degradation path and
    // guarded provider writes. Do not wait for network enrichment to
    // see a Provider's explicit configuration.
    const localEnrichment = () => ({
      ...probe?.peek(),
      profiles: probe === null ? readLocalProfiles() : probe.profiles(),
    })
    const service = createModelInfoService(scope.llm, {
      settings,
      configEditor, trace,
      enrichment: probe === null ? localEnrichment : request => probe.read(request),
      fallbackEnrichment: localEnrichment,
      overrides,
      learned: learnedService,
      context: () => ({ ...localEnrichment(), overrides, learned: learnedService }),
    })

    const refreshAfterWrite = () => {
      clearFallbackProfiles()
      probe?.noteSettingsChanged()
      service.invalidate()
    }
    const versions = createVersionInfo()
    const bulk = enabled('bulk-efforts') ? createBulkEffortService({ settings, llm: scope.llm, configEditor, learned: learnedService,
      overrides, readCatalog: service.peek, isCatalogStale: service.isStale, onBatchApplied: refreshAfterWrite, trace }) : null

    const traced = wrapConnection(connection, trace)
    registerVisibilityRoute(scope, { connection: traced, settings, namespace: ENTRY, visibilityState, readCatalog })
    const optionalSettings = id => () => manager.isEnabled(id) ? scope.get?.('settings') : undefined
    commandMode?.registerCommandModeRoute(scope, { connection: traced, namespace: ENTRY, getSettings: optionalSettings('command-mode') })
    descriptions?.registerSubagentDescriptionsRoute(scope, {
      connection: traced, namespace: ENTRY, getEntry: () => ctx.fiber?.entry,
      getSettings: optionalSettings('subagent-descriptions'), getConfigEditor: () => scope.get?.('configEditor'),
    })
    const optionalScope = id => ({
      scope, connection: traced, isEnabled: () => manager.isEnabled(id),
      onDisable: callback => manager.onDisable(id, callback),
    })
    manager.host('advisor-mode')?.registerAdvisor(optionalScope('advisor-mode'))
    manager.host('native-media')?.registerNativeMedia(optionalScope('native-media'))
    const sync = createProviderSync({ llm: scope.llm, refreshAfterWrite,
      get settings() { return scope.get?.('settings') },
      get configEditor() { return scope.get?.('configEditor') },
      get credentials() { return scope.get?.('credentials') },
    })
    registerSupportRoutes(scope, { connection: traced, diagnostics, versions, bulk, features: featureManifest })
    registerFeatureManagementRoutes({ scope, connection: traced, manager })
    // The online capability verifier: the user's chosen checker model plus
    // public directories fill the learned snapshot and (optionally) write
    // back into the provider settings documents.
    const verifier = enabled('capability-verifier') ? createCapabilityVerifier({
      llm: scope.llm,
      settings,
      configEditor, overrides, trace, auxiliarySlot,
      automaticWriteFact: service.automaticWriteFact,
      onLearned: event => {
        // An earlier sweep cannot become a replacement simply because the switch changed mid-run.
        const mode = bulk?.inspect?.()
        if (mode?.enabled && Boolean(mode.overwrite) === Boolean(event.overwrite)) bulk.reconcile(event)
      },
      onSettled: () => service.invalidate(),
      web: typeof scope.get === 'function' ? scope.get('web') : undefined,
      searchBridge: createCheckerSearchBridge({
        trace, getTools: () => scope.get?.('tools'),
        getSettings: () => scope.get?.('settings'),
      }),
      learned: learnedService,
      logger,
      onApplied: refreshAfterWrite,
    }) : null
    scope.effect(
      () => async () => {
        // Stop new bulk dispatches before waiting on workers.
        bulk?.dispose?.()
        sync.dispose()
        versions.dispose()
        await Promise.allSettled([probe?.dispose?.(), service.dispose?.(), verifier?.dispose?.()])
      },
      'the-model-list: catalog and verifier cleanup',
    )
    registerCoreRoutes(scope, { connection: traced, service, probe, sync, clearFallbackProfiles, overrides, learnedService,
      verifier, auxiliarySlot, settings, configEditor, logger, liveList, trace, bulk, features: featureManifest })

    // A route/credential change invalidates both the capability cache and (when
    // it actually changed routing facts) the relay-probe cache. Ordinary
    // settings writes can affect provider metadata. Our own visibility and picker
    // preferences are projected separately and never change the raw catalog.
    scope.effect(() => {
      const offs = []
      const invalidateAll = () => {
        service.invalidate()
        probe?.invalidate()
        clearFallbackProfiles()
      }
      const noteSettings = (namespace) => {
        if (namespace === ENTRY) return
        service.invalidate()
        probe?.noteSettingsChanged()
        clearFallbackProfiles()
      }
      if (typeof scope.on === 'function') {
        offs.push(scope.on('llm/adapters-updated', invalidateAll))
        offs.push(scope.on('llm/models-updated', invalidateAll))
        offs.push(scope.on('settings/document-updated', noteSettings))
        for (const event of ['credentials/record-updated', 'credentials/reference-updated']) {
          try {
            offs.push(scope.on(event, invalidateAll))
          } catch (_error) {
            // Older hosts do not emit every credential event.
          }
        }
      }
      return () => {
        for (const off of offs) {
          try {
            if (typeof off === 'function') off()
          } catch (_error) {
            // The service may already be gone during teardown.
          }
        }
      }
    }, 'the-model-list: capability cache')
  })
}
