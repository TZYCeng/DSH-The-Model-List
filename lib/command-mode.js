import { randomUUID } from 'node:crypto'
import { isMainAgent } from './agent-scope.js'
import { API, json, readControl } from './host-http.js'

export const COMMAND_MODE_FIELD = 'commandModeInPrompt'

const commandModePrompt = `## Command mode

This role applies only to the main agent. A subagent reading inherited context should carry out its assignment normally. As the main agent, own planning, task dispatch, review and acceptance, summaries, and all user communication. Discuss and answer ordinary questions directly. Use tools for coordination, inspection, and verification; delegate execution work such as implementation, file edits, artifact creation, and operational changes to subagents.

Turn the request into assignments with clear scope, constraints, deliverables, and acceptance checks. Choose an available subagent suited to each task. Parallelize independent work only when assignments cannot interfere; sequence dependent work and hand off verified results. Preserve user approvals and session permissions when delegating. Do not use a subagent to bypass a restriction.

Review actual changes and evidence against the acceptance criteria. Send specific issues back for correction and verify the revision before accepting it. Keep the user informed of material decisions, progress, and blockers. If delegation is unavailable or fails, explain the blocker instead of taking over execution. Report what was delivered, what was verified, and what remains unresolved.`

export function registerCommandModePrompt(ctx, isEnabled) {
  if (typeof ctx.systemPrompt?.section !== 'function') return
  const order = ctx.systemPrompt.getSectionOrder?.('TOOL_SUBAGENT')
  return ctx.systemPrompt.section({
    name: 'the-model-list:command-mode',
    order: Number.isFinite(order) ? order + 2 : 2802,
    interpolate: false,
    text: ({ agent, scope, signal }) => agent === scope && !signal?.aborted && isMainAgent(agent) && isEnabled() ? commandModePrompt : '',
  })
}

const path = API + '/command-mode'
const isRevision = value => Number.isSafeInteger(value) && value >= 0
const fail = (status, code) => json({ ok: false, error: { code: 'command-mode/' + code, message: code } }, status)
const ok = value => json({ ok: true, value })

/** Persist only this flag through the Host's revision-checked settings service. */
export function registerCommandModeRoute(scope, { connection, getSettings, namespace }) {
  scope.effect(() => {
    const instance = randomUUID()
    let active = true
    const snapshot = settings => {
      const rows = settings?.describe?.({ redactSecrets: true })?.filter(row => row.ns === namespace)
      const row = rows?.length === 1 ? rows[0] : undefined
      const enabled = row?.value?.[COMMAND_MODE_FIELD]
      if (!isRevision(row?.revision) || typeof enabled !== 'boolean') return null
      return { instance, revision: row.revision, enabled, writable: settings.writable !== false && typeof settings.mutate === 'function' }
    }
    const unregister = connection.fetch.register({ path, methods: ['GET', 'POST'], requestBody: 'buffered',
      async fetch(request) {
        if (!active) return fail(409, 'instance')
        let body
        if (request.method === 'POST') {
          try { body = await readControl(request, 2048) }
          catch (error) { return fail(error?.code === 'BODY_TOO_LARGE' ? 413 : 400, 'body') }
          if (!active || body.instance !== instance) return fail(409, 'instance')
          if (Object.keys(body).length !== 3 || !isRevision(body.expectedRevision) || typeof body.enabled !== 'boolean') return fail(400, 'params')
        } else if (request.method !== 'GET') return fail(405, 'method')

        const settings = getSettings()
        let before
        try { before = snapshot(settings) } catch { /* The settings document may be rebuilding. */ }
        if (!before) return fail(503, 'unavailable')
        if (request.method === 'GET') return ok(before)
        if (!before.writable) return fail(403, 'read-only')
        if (before.revision !== body.expectedRevision) return fail(409, 'conflict')
        if (before.enabled === body.enabled) return ok(before)
        try {
          await settings.mutate(namespace, [{ op: 'set', path: [COMMAND_MODE_FIELD], value: body.enabled }], before.revision)
        } catch (error) {
          return error?.code === 'SETTINGS_CONFLICT' ? fail(409, 'conflict') : fail(503, 'unconfirmed')
        }
        try {
          const after = active ? snapshot(getSettings()) : null
          if (after && after.revision > before.revision && after.enabled === body.enabled) return ok(after)
        } catch { /* The write may have committed even when its receipt is unavailable. */ }
        return fail(503, 'unconfirmed')
      },
    })
    return () => { active = false; return unregister?.() }
  }, 'the-model-list: command mode settings')
}
