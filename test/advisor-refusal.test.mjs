import assert from 'node:assert/strict'
import test from 'node:test'
import { createRunner, reset } from '../lib/advisor/turn.js'

const refusal = [
  '这轮顾问禁用，检查排序。', '本轮外发禁止，检查排序。',
  '本轮谢绝外传，检查排序。', '此次暂停顾问，检查排序。',
  'Advisor off for this turn. Check sorting.', 'External sharing is prohibited. Check sorting.',
  'Do not consult the advisor. Check sorting.', '不要外发，检查排序。',
]

for (const mode of ['steps', 'time', 'tool']) {
  test(`explicit refusal prevents ${mode} consultation for one turn only`, async t => {
    if (mode === 'time') t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    let lookups = 0, streams = 0
    const runner = createRunner({
      async isModelInCatalog() { lookups++; return true },
      stream() { streams++; return [] },
    }, () => true)
    const agent = {}, binding = { agent, value: { mode, interval: 1 } }
    t.after(() => reset(binding))
    let turn = 0
    const run = async text => {
      const signal = new AbortController().signal
      const human = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] }
      const step = 0, callId = 1
      turn++
      await runner.preStep(binding, { turn, step, signal }, { kind: 'enter', messages: [human] })
      runner.observe(binding, { type: 'user/message', data: human })
      const emit = (type, data = {}) => runner.observe(binding, { type, data: { turn, step, ...data } })
      emit('assistant/message', { message: { role: 'assistant', source: { kind: 'model' },
        content: [{ type: 'text', text: 'Checking sort order.' }] } })
      if (mode === 'tool') {
        emit('tool/call', { callId, name: 'advisor' })
        await runner.tool(binding).execute({}, { agent, callId, signal, toolStep: { agent } })
      } else {
        emit('tool/call', { callId, name: 'read' })
        emit('tool/result', { message: { toolCallId: callId } })
        emit('step/end')
        if (mode === 'time') {
          t.mock.timers.tick(1000)
          await new Promise(resolve => setImmediate(resolve))
        }
        await runner.preStep(binding, { turn, step: step + 1, signal }, { kind: 'enter', messages: [] })
      }
    }
    await run('Check sort order.')
    assert.deepEqual([lookups, streams], [1, 1])
    for (const text of refusal) await run(text)
    assert.deepEqual([lookups, streams], [1, 1])
    await run('[no-advisor] Check sort order.')
    await run('/no-advisor Check sort order.')
    await run('检查排序。'.repeat(150) + '顾 问 暂 停')
    assert.deepEqual([lookups, streams], [1, 1])
    await run('Check sort order again.')
    assert.deepEqual([lookups, streams], [2, 2])
  })
}
