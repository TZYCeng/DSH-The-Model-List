/** Authenticated same-origin model-management routes. UI and verifier
 * use the same services; route handlers never own long-running tasks. */
import { stripWrittenFields, writeCapabilities } from './provider-write.js'
import { inferModelKind } from './capability-catalog.js'
import { VERIFY_SOURCE_MODES } from './check-catalog.js'
import { readOurFreeModelRoutes } from './provider-identity.js'
import { toModelListCsv } from './export-csv.js'
import { API, json, readControl } from './host-http.js'
import { resolveCheckerSelection } from './auxiliary-model.js'

export function registerCoreRoutes(scope, deps) {
  const { connection, service, probe, clearFallbackProfiles, overrides, learnedService,
    verifier, settings, configEditor, logger, liveList, trace, bulk, features } = deps
  scope.effect(
    () =>
      connection.fetch.register({
        path: `${API}/models`,
        methods: ['GET'],
        requestBody: 'buffered',
        async fetch(request) {
          let fresh = false
          let reload = false
          try {
            const params = new URL(request.url).searchParams
            fresh = params.get('fresh') !== null
            reload = params.get('reload') !== null
          } catch (_error) {
            // A malformed URL simply means "use the cached read".
          }
          // A hard reload is the page's "re-fetch capabilities" action: drop
          // every cache and any sweep already in flight, then read again. A
          // plain `fresh` read bypasses TTLs but still joins an in-flight
          // sweep, which can be exactly the stale read the user is trying to
          // escape.
          if (reload) {
            service.invalidate({ keepSnapshot: true })
            probe?.invalidate()
            clearFallbackProfiles()
            overrides.invalidate()
            learnedService.invalidate()
          }
          try {
            const catalog = await service.read({ fresh: fresh || reload })
            return json({ ok: true, value: { ...catalog, features, syncProviders: deps.sync?.list() ?? null } })
          } catch (error) {
            if (typeof logger.warn === 'function') {
              logger.warn('the-model-list: capability probe failed')
              logger.warn(error)
            }
            return json(
              {
                ok: false,
                error: {
                  code: 'model-info/failed',
                  message: error instanceof Error ? error.message : String(error),
                },
              },
              500,
            )
          }
        },
      }),
    'the-model-list: capability route',
  )

  if (deps.sync) scope.effect(() => connection.fetch.register({
    path: `${API}/sync-provider`, methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      const fail = (status, code) => json({ ok: false, error: { code: `provider-sync/${code}` } }, status)
      if (request.method !== 'POST') return fail(405, 'method')
      if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') ?? '')) return fail(415, 'body')
      let body
      try { body = await readControl(request, 4096) } catch { return fail(400, 'body') }
      if (Object.keys(body).length !== 1 || typeof body.provider !== 'string' || !body.provider) return fail(400, 'body')
      try {
        const value = await deps.sync.run(body.provider, request.signal)
        return json({ ok: true, value })
      } catch (error) {
        if (error?.code === 'SYNC_CONFLICT') return fail(409, 'changed')
        if (error?.code === 'SYNC_UNSUPPORTED') return fail(403, 'unsupported')
        if (error?.code === 'TIMEOUT') return fail(504, 'timeout')
        return fail(502, 'failed')
      }
    },
  }), 'the-model-list: synchronize provider models')

  scope.effect(
    () =>
      connection.fetch.register({
        path: `${API}/overrides`,
        methods: ['GET', 'POST'],
        requestBody: 'buffered',
        async fetch(request) {
          const method = String(request.method || 'GET').toUpperCase()
          if (method === 'GET') {
            try {
              return json({ ok: true, value: overrides.read() })
            } catch (error) {
              if (typeof logger.warn === 'function') {
                logger.warn('the-model-list: could not read model overrides')
                logger.warn(error)
              }
              return json(
                {
                  ok: false,
                  error: {
                    code: 'overrides/failed',
                    message: error instanceof Error ? error.message : String(error),
                  },
                },
                500,
              )
            }
          }
          if (method !== 'POST') {
            return json(
              { ok: false, error: { code: 'overrides/method', message: 'GET or POST' } },
              405,
            )
          }
          let body
          try {
            body = await readControl(request)
          } catch (_error) {
            return json(
              {
                ok: false,
                error: { code: 'overrides/body', message: 'expected a JSON override entry' },
              },
              400,
            )
          }
          // What the provider schema can express is mirrored into the
          // provider's own settings, so the composer and the adapter see the
          // same facts as this page. A refusal is not an error: the local
          // override still applies, and the response explains the reason.
          let provider = { written: false, fields: [], reason: 'skipped' }
          const providerId = typeof body?.provider === 'string' ? body.provider.trim() : ''
          const modelId = typeof body?.model === 'string' ? body.model.trim() : ''
          if (!providerId || !modelId || providerId.length > 512 || modelId.length > 1024 || (Object.hasOwn(body, 'expectedRevision')
            && body.expectedRevision !== null && typeof body.expectedRevision !== 'string')) {
            return json({ ok: false, error: { code: 'overrides/params', message: 'a provider, model and valid revision are required' } }, 400)
          }
          let localCleanup
          try {
            // Old clients did not send a revision; acquire the current one
            // for this request. Current clients submit the editor's revision,
            // including null for a previously absent override.
            const expected = Object.hasOwn(body, 'expectedRevision') ? body.expectedRevision : overrides.snapshot(providerId, modelId).revision
            const local = overrides.compareAndCommit(body.remove === true ? { provider: providerId, model: modelId } : body, expected)
            trace('overrides', 'local.commit', { provider: providerId, model: modelId, accepted: local.ok,
              fields: local.entry && Object.keys(local.entry).filter(k => !['provider','model','updatedAt','revision'].includes(k)) })
            if (!local.ok) {
              return json({ ok: false, error: { code: 'overrides/conflict', message: 'this model override changed; reopen the editor and review the current values' } }, 409)
            }
            service.invalidate()
            if (local.entry && body.applyToProvider === true) {
              provider = await writeCapabilities(settings, local.entry, {
                llm: scope.llm,
                configEditor,
                reasoningEffortMappings: body.reasoningEffortMappings,
                directEffort: body.directEffort === true, standardEffort: body.standardEffort === true,
                beforeDispatch: () => overrides.snapshot(providerId, modelId).revision === local.revision,
                referencePrefill: local.entry.referencePrefill === true || body.referencePrefill === true, trace,
              })
              trace('overrides', 'provider.receipt', { provider: providerId, model: modelId, accepted: provider.written === true, fields: provider.fields, reason: provider.reason })
              if (provider.written) {
                // The provider write is already confirmed. A conflict or lost
                // disk read in this separate cleanup must not erase its receipt.
                try {
                  const remaining = stripWrittenFields(local.entry, provider.fields, provider.localOnly)
                  const clean = overrides.compareAndCommit(remaining, local.revision)
                  if (!clean.ok) {
                    localCleanup = 'changed'
                    trace('overrides', 'prune.conflict', { provider: providerId, model: modelId })
                  }
                } catch {
                  localCleanup = 'unavailable'
                  trace('overrides', 'prune.failed', { provider: providerId, model: modelId })
                }
              }
            }
          } catch (error) {
            if (typeof logger.warn === 'function') {
              logger.warn('the-model-list: could not save a model override')
              logger.warn(error)
            }
            return json(
              {
                ok: false,
                error: {
                  code: 'overrides/failed',
                  message: error instanceof Error ? error.message : String(error),
                },
              },
              500,
            )
          }
          // The new entry outranks every cached capability fact. A provider
          // write also changed the settings document: refresh the profile
          // cache so the page immediately shows the declared values instead
          // of the stale ones (no network sweep is needed for that).
          service.invalidate()
          if (provider.written) {
            clearFallbackProfiles()
            probe?.noteSettingsChanged()
          }
          const receipt = { provider, ...(localCleanup ? { localCleanup } : {}) }
          try {
            return json({ ok: true, value: { ...overrides.read(), ...receipt } })
          } catch {
            // The local commit did succeed. Do not publish a fake empty list or
            // make a verified provider write appear to have failed.
            return json({ ok: true, value: { ...receipt, localReadUnavailable: true } })
          }
        },
      }),
    'the-model-list: override route',
  )

  // Download the model catalog with the current visibility preferences.
  scope.effect(
    () =>
      connection.fetch.register({
        path: `${API}/export`,
        methods: ['GET'],
        requestBody: 'buffered',
        async fetch(request) {
          if (new URL(request.url).searchParams.get('type') !== 'models') {
            return json({ ok: false, error: { code: 'export/type', message: 'Expected type=models.' } }, 400)
          }
          let body, modelCount
          try {
            const catalog = await service.read()
            modelCount = (catalog.groups ?? []).reduce((sum,group)=>sum+(group.models?.length??0),0)
            body = toModelListCsv(catalog, { hidden: liveList() })
          } catch (error) {
            return json(
              {
                ok: false,
                error: {
                  code: 'export/failed',
                  message: error instanceof Error ? error.message : String(error),
                },
              },
              500,
            )
          }
          const name = `models-${new Date().toISOString().replaceAll(':','-').replace('T','_')}-${modelCount}.csv`
          trace('export', 'csv.ready', { mode: 'models', bytes: Buffer.byteLength(body) })
          return new Response(body, {
            status: 200,
            headers: {
              'Content-Type': 'text/csv; charset=utf-8',
              'Content-Disposition': `attachment; filename="${name}"`,
              'Cache-Control': 'no-store',
            },
          })
        },
      }),
    'the-model-list: export route',
  )

  // The verify sweep: state reads are instant, a start posts and the Host
  // runs batches in the background without holding the HTTP call open.
  if (verifier) scope.effect(
    () =>
      connection.fetch.register({
        path: `${API}/verify`,
        methods: ['GET', 'POST'],
        requestBody: 'buffered',
        async fetch(request) {
          const method = String(request.method || 'GET').toUpperCase()
          if (method === 'GET') {
            return json({ ok: true, value: { state: verifier.snapshot(), learned: learnedService.meta() } })
          }
          let body
          try {
            body = await readControl(request)
          } catch (_error) {
            return json({ ok: false, error: { code: 'verify/body', message: 'Expected a JSON object' } }, 400)
          }
          if (body !== null && typeof body === 'object' && body.cancel === true) {
            if (typeof body.runId !== 'string' || !body.runId || body.runId.length > 80) {
              return json({ ok: false, error: { code: 'verify/run-id', message: 'Refresh the verification panel before cancelling a run.' } }, 409)
            }
            const result = verifier.cancel(body.runId)
            if (!result?.cancelled) return json({ ok: false, error: { code: 'verify/stale-run', message: 'This run is no longer active.' } }, 409)
            return json({ ok: true, value: { state: verifier.snapshot() } })
          }
          let provider = typeof body?.provider === 'string' ? body.provider : undefined
          let model = typeof body?.model === 'string' ? body.model : undefined
          const mode = body?.mode
          if (mode !== undefined && !VERIFY_SOURCE_MODES.includes(mode)) {
            return json({ ok: false, error: { code: 'verify/params', message: 'invalid verification mode' } }, 400)
          }
          const useChecker = mode === undefined ? body?.useChecker !== false : mode !== 'public'
          let auxiliaryChecker
          if (useChecker && body?.checkerSource === 'auxiliary') {
            if (verifier.isRunning()) return json({ ok: false, error: { code: 'BUSY', message: 'Verification in progress' } }, 409)
            try {
              auxiliaryChecker = await resolveCheckerSelection({ source: 'auxiliary' }, { slot: deps.auxiliarySlot, signal: request.signal })
              provider = auxiliaryChecker.provider
              model = auxiliaryChecker.model
            } catch {
              return json({ ok: false, error: { code: 'AUXILIARY_UNAVAILABLE', message: 'Choose a DSH auxiliary model or select a checker manually.' } }, 400)
            }
          }
          if (useChecker && (!provider?.trim() || !model?.trim())) {
            return json(
              { ok: false, error: { code: 'verify/params', message: 'provider and model are required' } },
              400,
            )
          }
          if (useChecker) {
            if (readOurFreeModelRoutes(scope.llm, configEditor).has(provider.trim())) {
              return json({ ok: false, error: { code: 'verify/checker-excluded', message: 'This managed provider is excluded from verification.' } }, 400)
            }
            // Check local evidence only. Never contact a suspect model just to see if it is a chatbot.
            const record = learnedService.getExact?.(model.trim())
            const cached = service.peek?.()?.groups?.find(group => group.id === provider.trim())?.models?.find(row => row.id === model.trim())
            const kind = overrides.get(provider.trim(), model.trim())?.kind ?? cached?.kind ?? record?.publicFacts?.type ?? record?.type ?? inferModelKind(model)
            if (kind !== 'chat') return json({ ok: false, error: { code: 'verify/checker-kind', message: 'Choose a conversation model as the checker.' } }, 400)
          }
          // The sweep runs in the background: the response only reports that
          // it was accepted, and polling GET observes the progress state.
          // `concurrency` is a per-run choice (how many checker calls may be
          // in flight), so a fast relay can use more threads than the default.
          const concurrency = Number.isFinite(body?.concurrency) ? body.concurrency : undefined
          if (verifier.isRunning()) {
            return json({ ok: false, error: { code: 'verify/running', message: 'a verification run is already active' } }, 409)
          }
          const batch = bulk?.inspect()
          const overwrite = batch?.enabled === true && batch.overwrite === true
          if (batch?.previewId || batch?.running) return json({ ok: false, error: { code: 'verify/bulk-busy', message: 'Finish reviewing the current batch first.' } }, 409)
          if (overwrite && mode !== 'checker' && body.fullScan !== true) {
            return json({ ok: false, error: { code: 'verify/full-scan-required', message: 'Full recheck is required for replacement.' } }, 409)
          }
          void verifier.start({
            mode, checker: useChecker ? auxiliaryChecker ?? { provider, model } : undefined, useChecker,
            fuzzyMatch: typeof body?.fuzzyMatch === 'boolean' ? body.fuzzyMatch : undefined, overwrite, writeBack: !overwrite && !(batch?.enabled && batch.preview) && body?.writeBack === true,
            webSearch: useChecker && body?.webSearch !== false, fullScan: body?.fullScan === true, concurrency,
          }).catch(error => logger.warn?.('the-model-list: could not start verification', error))
          return json({ ok: true, value: { state: verifier.snapshot(), accepted: true } })
        },
      }),
    'the-model-list: verify route',
  )

}
