import { API, json, readControl } from '../host-http.js'
import { bounded } from './review.js'
import { createRunner, reset } from './turn.js'

const fail = (status, reason) => {
  const code = `advisor/${reason}`
  return json({ ok: false, error: { code, message: code } }, status)
}
const ok = value => json({ ok: true, value })
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 256 && id.trim() === id && !/[\p{Cc}\p{Cf}]/u.test(id)
const off = revision => ({ mode: 'off', provider: '', model: '', interval: 0, revision })
const only = (body, fields) => Object.keys(body).every(key => fields.includes(key))

function selection(body) {
  const { mode, provider, model } = body
  if (mode === 'off') return off(body.revision + 1)
  if (!validId(provider) || !validId(model)) return
  const range = { tool: [0, 0, 0], steps: [1, 100, 10], time: [30, 3600, 240] }
  if (typeof mode !== 'string' || !Object.hasOwn(range, mode)) return
  const [min, max, fallback] = range[mode]
  const interval = body.interval === undefined ? fallback : body.interval
  if (!Number.isInteger(interval) || interval < min || interval > max) return
  return { mode, provider, model, interval, revision: body.revision + 1 }
}

// Installed code only. All state, hooks and transport registrations belong to
// this Cordis injection; no changes to the main model, preset, profile or log.
export function registerAdvisor({ scope, connection, isEnabled, onDisable }) {
  scope.inject(['agents', 'tools'], ctx => {
    const { agents, tools } = ctx
    const llm = scope.llm
    const bindings = new Map()
    let disposed = false
    let epoch = Date.now()
    function clear() {
      for (const binding of bindings.values()) reset(binding)
      bindings.clear()
      epoch = Math.max(epoch + 1, Date.now())
    }
    function enabled() {
      if (disposed) return false
      try { if (isEnabled() === true) return true } catch { /* fail closed */ }
      if (bindings.size) clear()
      return false
    }
    const live = agent => agent && agents.get(agent.id) === agent && agent.session?.id === agent.id
    const current = binding => enabled() && bindings.get(binding.agent.id) === binding && live(binding.agent)
    const runner = createRunner(llm, binding => current(binding) && (!binding.tool || allowed(binding)))
    const registration = runner.tool()
    let available = false
    function lookup(agent) {
      // DSH checks the unscoped declaration for conflicts/allow-lists. That
      // declaration never executes; only an exact Agent can get a bound tool.
      if (agent === undefined) return registration
      const binding = bindings.get(agent.id)
      if (binding?.agent === agent && binding.tool && current(binding)) return binding.tool
    }
    try {
      tools.include({ get: (name, agent) => name === 'advisor' ? lookup(agent) : undefined,
        getAll(agent) { const tool = lookup(agent); return tool ? [tool] : [] } })
      available = true
    } catch { /* Never shadow another plugin's advisor. */ }

    function allowed(binding) {
      if (!available) return false
      try { return tools.getRegistration('advisor', binding.agent) === binding.tool }
      catch { return false }
    }
    async function handle(request) {
      if (!enabled()) return fail(409, 'disabled')
      const site = request.headers.get('sec-fetch-site')
      if (request.method !== 'POST' || (site && site !== 'same-origin') ||
          request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return fail(403, 'policy')
      let body
      try { body = await readControl(request, 4096) }
      catch (error) { return fail(error?.code === 'BODY_TOO_LARGE' ? 413 : 400, 'body') }
      const { action, sessionId, revision } = body
      if (!validId(sessionId) || !['get', 'set'].includes(action) || !only(body, action === 'get' ? ['action', 'sessionId'] :
        ['action', 'sessionId', 'mode', 'provider', 'model', 'interval', 'revision', 'consent'])) return fail(400, 'body')
      if (!enabled()) return fail(409, 'disabled')
      const agent = agents.get(sessionId)
      if (!live(agent) || agent.id !== sessionId) return fail(404, 'session')
      const header = agent.session.header
      if (!header || header.origin === 'subagent' || header.origin === 'side' || header.delegationDepth > 0) return fail(403, 'policy')
      let previous = bindings.get(sessionId)
      if (previous && previous.agent !== agent) { reset(previous); previous = undefined; bindings.delete(sessionId) }
      if (!previous) {
        previous = { agent, value: off(++epoch) }
        bindings.set(sessionId, previous)
      }
      if (action === 'get') return ok({ ...previous.value, lastReview: previous.lastReview })
      if (previous.value.revision !== revision) return fail(409, 'stale')
      const value = selection(body)
      if (!value) return fail(400, 'body')
      const binding = { agent, value }
      if (value.mode !== 'off') {
        if (body.consent !== true) return fail(403, 'consent')
        const exists = await bounded(request.signal, 8000, () => llm.isModelInCatalog(value.provider, value.model))
        if (!enabled()) return fail(409, 'disabled')
        if (request.signal.aborted || !current(previous)) return fail(409, 'stale')
        if (exists === false) return fail(422, 'route')
        if (exists !== true) return fail(503, 'catalog')
        if (value.mode === 'tool') {
          binding.tool = runner.tool(binding)
          // Synchronous lookup through DSH's inherited restrictions. No caller
          // sees a grant while awaiting an async catalog check.
          bindings.set(sessionId, binding)
          if (!allowed(binding)) { bindings.set(sessionId, previous); return fail(403, 'policy') }
        }
      }
      bindings.set(sessionId, binding)
      epoch = Math.max(epoch, value.revision)
      reset(previous)
      return ok(value)
    }

    ctx.effect(() => connection.fetch.register({ path: `${API}/advisor`, methods: ['POST'], requestBody: 'buffered',
      fetch: request => handle(request).catch(() => fail(503, 'unavailable')) }), 'model-visibility: advisor')
    ctx.effect(() => {
      const detach = onDisable?.(clear)
      return () => { disposed = true; clear(); detach?.() }
    }, 'model-visibility: advisor lifetime')
    ctx.on('agent/disposed', ({ agent }) => {
      const binding = bindings.get(agent.id)
      if (binding?.agent === agent) { bindings.delete(agent.id); reset(binding) }
    })
    ctx.on('agent/inbox/inserted', ({ agent, message }) => {
      const binding = bindings.get(agent.id)
      if (binding?.agent === agent && runner.human(message)) reset(binding)
    })
    ctx.on('session/event', (session, event) => {
      const binding = bindings.get(session.id)
      if (binding?.agent.session !== session || binding.value.mode === 'off') return
      try { if (current(binding)) runner.observe(binding, event) }
      catch { reset(binding) }
    })
    ctx.on('agent/pre-step', async (payload, next) => {
      const decision = await next()
      const binding = bindings.get(payload.agent.id)
      if (binding?.agent !== payload.agent || binding.value.mode === 'off') return decision
      try { if (current(binding)) return await runner.preStep(binding, payload, decision) }
      catch { reset(binding) }
      return decision
    })
  })
}
