/** Authenticated, same-origin backup directory, download and two-phase restore. */
import { randomUUID } from 'node:crypto'
import { API, json, readControl } from './host-http.js'
import { decodeBackup, encodeBackup, MAX_BACKUP_BYTES, refuse } from './backup-csv.js'
import { listBackups, openBackupFolder, readBackup, saveBackup } from './backup-files.js'
import { applyRestore, captureBackup, planRestore } from './backup-restore.js'

const validUntil = 5 * 60 * 1000
const ok = value => json({ ok: true, value })
const fail = (status, code) => json({ ok: false, error: { code: 'backup/' + code, message: code } }, status)
const exact = (body, ...keys) => Object.keys(body).length === keys.length && keys.every(k => Object.hasOwn(body, k))

export function registerBackupRoutes(scope, { connection, settings, configEditor, service, overrides, learnedService,
  liveList, namespace, refreshAfterWrite }) {
  scope.effect(() => {
    const deps = { llm: scope.llm, settings, configEditor, overrides, liveList, namespace }
    const previews = new Map()
    let active = true, writing = false
    function check() {
      if (!active || writing) refuse('busy', 409)
    }
    async function capture() {
      const catalog = service.peek?.() ?? await service.read()
      check()
      return captureBackup(deps, catalog)
    }
    async function handle(request) {
      if (!active) refuse('busy', 409)
      if (request.method === 'GET') {
        const query = new URL(request.url).searchParams
        if (!query.size) return ok({ files: listBackups() })
        if (!query.has('download') || query.size !== 1) refuse('params')
        const name = query.get('download')
        // Even a file edited by hand must validate. Canonical re-encoding ensures
        // a spreadsheet-safe download; never serve unvalidated bytes by name.
        const csv = encodeBackup(readBackup(name))
        return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store',
          'content-disposition': `attachment; filename="${name}"`, 'x-content-type-options': 'nosniff' } })
      }
      if (request.method !== 'POST') refuse('method', 405)
      let body
      try { body = await readControl(request, 2 * MAX_BACKUP_BYTES + 1024) }
      catch (e) { return e?.code === 'BODY_TOO_LARGE' ? fail(413, 'limit') : fail(400, 'body') }
      check()
      if (body.action === 'open' && exact(body, 'action')) {
        try { await openBackupFolder() } catch { return fail(503, 'open') }
        return ok({ opened: true })
      }
      if (body.action === 'create' && exact(body, 'action')) {
        const current = await capture()
        check()
        const file = saveBackup(current.snapshot)
        const configured = current.snapshot.rows.filter(row => row.config !== null).length
        return ok({ file, configured, skipped: current.skipped })
      }
      for (const [key, item] of previews) if (item.until <= Date.now()) previews.delete(key)
      if (body.action === 'preview') {
        const name = exact(body, 'action', 'name') ? body.name : undefined
        const source = name !== undefined ? readBackup(name) : exact(body, 'action', 'csv') ? decodeBackup(body.csv) : refuse('params')
        const current = await capture()
        check()
        const plan = planRestore(source, current)
        if (!plan.actions.length) return ok({ ...plan.preview, token: null })
        const token = randomUUID()
        if (previews.size >= 4) previews.delete(previews.keys().next().value)
        const owners = new Map(plan.actions.map(a => [a.row.provider, current.targets.get(a.row.provider).registration]))
        previews.set(token, { until: Date.now() + validUntil, name, source: name ? null : source, fingerprint: plan.fingerprint, owners })
        return ok({ ...plan.preview, token })
      }
      if (body.action !== 'restore' || !exact(body, 'action', 'token', 'confirm') || body.confirm !== true) refuse('params')
      const item = previews.get(body.token)
      if (!item) refuse('stale', 409)
      previews.delete(body.token)
      const source = item.name ? readBackup(item.name) : item.source
      const current = await capture()
      check()
      const plan = planRestore(source, current)
      if (item.until <= Date.now() || plan.fingerprint !== item.fingerprint ||
        [...item.owners].some(([p, owner]) => owner !== current.targets.get(p)?.registration)) refuse('stale', 409)
      writing = true
      try {
        let safety
        try { safety = saveBackup(current.snapshot, true) } catch { return fail(503, 'safety') }
        const result = await applyRestore(deps, current, plan, () => active)
        try {
          // Learned evidence is model-global, not route-local: never import it.
          learnedService?.invalidate?.()
          if (refreshAfterWrite) await refreshAfterWrite()
          else service.invalidate?.()
        } catch { result.refreshFailed = true }
        return ok({ ...result, safety })
      } finally { writing = false }
    }
    const off = connection.fetch.register({ path: API + '/backups', methods: ['GET', 'POST'], requestBody: 'buffered',
      async fetch(request) {
        try { return await handle(request) } catch (error) {
          // Never send a filesystem path, interpolated setting or upstream exception.
          return error?.backupError ? fail(error.status, error.backupError) : fail(503, 'unavailable')
        }
      },
    })
    return () => { active = false; previews.clear(); return off?.() }
  }, 'the-model-list: CSV backups and guarded migration')
}
