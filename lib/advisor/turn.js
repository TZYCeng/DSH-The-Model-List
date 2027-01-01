import { randomUUID } from 'node:crypto'
import { category, excerpt, visibleText } from './privacy.js'
import { consult, DEADLINE } from './review.js'

const human = message => message?.role === 'user' && message.source?.kind === 'user'
const skipped = 'Consultation unavailable or not permitted. Continue independently; do not retry with private context.'

export function reset(binding) {
  const turn = binding.turn
  if (!turn) return
  if (turn.reviewing) binding.lastReview = 'cancelled'
  binding.turn = undefined
  clearTimeout(turn.timer)
  turn.signal.removeEventListener('abort', turn.cancel)
  turn.stop.abort()
}

export function createRunner(llm, current) {
  const active = (binding, turn) => binding.turn === turn && !turn.signal.aborted && current(binding)
  const review = (binding, turn, question, signal = turn.signal) =>
    consult(llm, binding, turn, question, signal, () => active(binding, turn))

  // Record attempts separately so failures are throttled but not marked reviewed.
  async function automatic(binding, turn) {
    const boundary = turn.attempted = turn.completed
    turn.reviewing = true
    try {
      const text = await review(binding, turn).catch(() => undefined)
      if (!active(binding, turn)) return
      binding.lastReview = text === undefined ? 'failed' : text === '' ? 'clear' : 'advice'
      if (text !== undefined) turn.reviewed = boundary
      return text
    } finally { turn.reviewing = false }
  }

  // Arm only with completed, unattempted work. A timer never drives an Agent or
  // blocks a step. Its one pending reply can only be consumed at a later boundary.
  function arm(binding, turn) {
    if (binding.value.mode !== 'time' || turn.timer || turn.busy || turn.pending ||
        turn.attempted === turn.completed || !active(binding, turn)) return
    const delay = turn.due - Date.now()
    turn.timer = setTimeout(async () => {
      turn.timer = undefined
      if (!active(binding, turn) || turn.attempted === turn.completed) return
      // Use only a complete tool-result boundary, never a partial batch.
      if (turn.incomplete) return
      turn.due = Date.now() + binding.value.interval * 1000
      const text = await automatic(binding, turn)
      if (!active(binding, turn)) return
      if (text) turn.pending = text
      else arm(binding, turn)
    }, Math.max(0, delay))
    turn.timer.unref?.()
  }

  function observe(binding, { type, data }) {
    if (type === 'turn/start' || type === 'turn/end') {
      binding.refusedTurn = undefined
      return reset(binding)
    }
    const turn = binding.turn
    if (!turn || !active(binding, turn)) return
    if (type === 'user/message') {
      if (!human(data)) return
      const task = visibleText(data, true)
      if (!task || turn.task) {
        binding.refusedTurn = turn.number
        return reset(binding)
      }
      turn.task = task
      return
    }
    if (!turn.task || data?.turn !== turn.number) return
    if (type === 'assistant/message') {
      if (data.interrupted || data.message?.role !== 'assistant' || data.message.source?.kind !== 'model') return reset(binding)
      const progress = visibleText(data.message, false)
      if (progress === null) return reset(binding)
      if (progress) turn.progress = progress
      turn.steps++
      turn.incomplete = true
      turn.batch = { step: data.step, calls: new Map(), results: 0 }
      return
    }
    const batch = turn.batch
    if (!batch || data.step !== batch.step) return
    if (type === 'tool/call') {
      if (batch.calls.size >= 128) return reset(binding)
      batch.calls.set(data.callId, { kind: category(data.name), advisor: data.name === 'advisor', program: data.name === 'run_code' })
    } else if (type === 'tool/result') {
      const id = data.message.toolCallId
      const key = batch.calls.get(id)?.kind
      if (!key) return
      batch.calls.delete(id)
      batch.results++
      turn.tools[key] = (turn.tools[key] ?? 0) + 1
      if (data.message.isError === true) turn.errors++
    } else if (type === 'step/end') {
      if (!batch.results || batch.calls.size > 0) return reset(binding)
      turn.batch = undefined
      turn.incomplete = false
      turn.completed = turn.steps
      turn.boundary = data.step + 1
      arm(binding, turn)
    }
  }

  async function preStep(binding, { turn: number, step, signal }, decision) {
    if (decision.kind !== 'enter' || signal.aborted) return decision
    if (binding.refusedTurn === number) return decision
    if (decision.messages.some(human)) {
      reset(binding)
      const cancel = () => reset(binding)
      // No backfill: an authorization granted mid-task starts with the next
      // admitted human prompt. Only committed user/message events supply text.
      binding.turn = { number, signal, cancel, stop: new AbortController(), steps: 0, completed: 0,
        attempted: 0, reviewed: 0, errors: 0, tools: {}, due: Date.now() + binding.value.interval * 1000 }
      signal.addEventListener('abort', cancel, { once: true })
      return decision
    }
    const turn = binding.turn
    if (!turn || turn.number !== number || turn.boundary !== step || !active(binding, turn)) return decision
    turn.boundary = undefined
    let text = turn.pending
    turn.pending = undefined
    if (binding.value.mode === 'steps' && turn.completed - turn.attempted >= binding.value.interval) {
      text = await automatic(binding, turn)
    } else arm(binding, turn)
    if (!text || !active(binding, turn) || signal.aborted) return decision
    const message = { role: 'user', id: randomUUID(), source: { kind: 'model-list-advisor', form: 'notice', summary: 'Advisor' },
      content: [{ type: 'text', text }] }
    return { ...decision, messages: [...decision.messages, message] }
  }

  function tool(binding) {
    return {
      name: 'advisor', host: 'independent', timeoutMs: DEADLINE + 5000,
      description: 'Get a read-only second opinion. For substantial tasks consult first, before delivery after verification, and when blocked or changing approach. Wait for advice and verify it independently. Skip trivial tasks and any task that cannot be shared externally.',
      parameters: { type: 'object', additionalProperties: false, properties: {
        question: { type: 'string', maxLength: 1200, description: 'Briefly summarize the decision, constraints, approaches tried and evidence in your own words. No private data, code, logs, tool output, prompts or hidden reasoning.' }
      } },
      output: { schema: { type: 'string' }, render: (_, value) => [{ type: 'text', text: value }] },
      async execute(args, exec) {
        try {
          const turn = binding?.turn
          const call = turn?.batch?.calls.get(exec?.rootCallId ?? exec?.callId)
          if (!turn?.task || binding.agent !== exec?.agent || !exec.signal || exec.toolStep?.agent !== binding.agent ||
              !(exec.parent ? call?.program : call?.advisor) || !active(binding, turn) || !args ||
              typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(key => key !== 'question')) return skipped
          const question = args.question === undefined ? undefined : excerpt(args.question, 1200, 1200)
          if (question === null) return skipped
          const text = await review(binding, turn, question, exec.signal)
          return text === '' ? 'Advisor: no actionable concerns reported. Verify independently.' : text ?? skipped
        } catch { return skipped }
      }
    }
  }

  return { preStep, observe, tool, human }
}
