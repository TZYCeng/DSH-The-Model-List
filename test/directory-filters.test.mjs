import assert from 'node:assert/strict'
import test from 'node:test'
import { modelFamily, OTHER_FAMILY } from '../client-src/model-family.mjs'
import { CONTEXT_RANGES, computeFilteredGroups, contextRangeOf } from '../client-src/pure.mjs'
import { directoryFamilies, directoryGroups } from '../client-src/directory-groups.mjs'
import { DIRECTORY_ZH, DIRECTORY_EN } from '../client-src/directory-dict.mjs'

test('family names come from model IDs and names, never a relay namespace', () => {
  for (const [id, name, family] of [
    ['vendor/claude-sonnet-4-5', '', 'Claude'], ['claude/gpt-4o', '', 'GPT'], ['X/GPT5.2-Mini', '', 'GPT'],
    ['openai/o3-mini', '', 'GPT'], ['kIMi-k2', '', 'Kimi'], ['relay/moonshot-v1-8k', '', 'Kimi'],
    ['deepseek-ai/DeepSeek-R1-Distill-Qwen-32B', '', 'DeepSeek'], ['relay/local', 'Deep Seek V3', 'DeepSeek'],
    ['custom', 'Claude Haiku 4.5', 'Claude'], ['google/gemini-2.5-pro', '', 'Gemini'],
    ['repack', '通义千问 3', 'Qwen'], ['org/chatglm3-6b', '', 'GLM'], ['proxy/Grok-4', '', 'Grok'],
    ['claude/proxy-local', 'Local', OTHER_FAMILY], ['proxygpt', '', OTHER_FAMILY],
    [undefined, null, OTHER_FAMILY], ['the-new-family', 'opaque', OTHER_FAMILY],
  ]) assert.equal(modelFamily(id, name), family, id)
})

test('context ranges partition known tokens and unknown values at every decimal boundary', () => {
  const windows = [
    [1, 'below128k'], [127999, 'below128k'], [128000, '128k'], [255999, '128k'], [256000, '256k'],
    [511999, '256k'], [512000, '512k'], [999999, '512k'], [1000000, '1m'], [1048576, '1m'],
    ...[undefined, null, '128000', NaN, Infinity, 0, -1].map(value => [value, 'unknown']),
  ]
  for (const [contextWindow, expected] of windows) {
    const groups = [{ id: 'provider', models: [{ id: 'm', contextWindow }] }]
    assert.equal(contextRangeOf(contextWindow), expected)
    assert.deepEqual(CONTEXT_RANGES.filter(contextRange => computeFilteredGroups(groups, { contextRange }).length), ['any', expected])
  }
  assert.deepEqual(Object.keys(DIRECTORY_ZH).sort(), Object.keys(DIRECTORY_EN).sort())
  for (const range of CONTEXT_RANGES) for (const dict of [DIRECTORY_ZH, DIRECTORY_EN]) assert.ok(dict['directory.context.' + range])
})

test('cross-provider comparison never loses the actual provider, model ID, kind or visibility', () => {
  const groups = [
    { id: 'a/b', name: 'Same', models: [{ id: 'gpt-5', name: 'First', kind: 'chat' }, { id: 'gpt-5-mini', kind: 'chat' }] },
    { id: 'a', name: 'Same', models: [{ id: 'b/gpt-5', name: 'Second', kind: 'image' }, { id: 'mistral-large' }] },
    { id: 'gpt', name: 'GPT', models: [{ id: 'opaque' }] },
  ]
  const hidden = { hasRoute: (provider, model, kind, name) => provider === 'a' && model === 'b/gpt-5' && kind === 'image' && name === 'Second' }
  assert.deepEqual(directoryFamilies(groups.flatMap(group => group.models)), ['GPT', 'Mistral', OTHER_FAMILY])
  const family = 'GPT'
  const blocks = directoryGroups(computeFilteredGroups(groups, { family }), hidden, true)
  assert.deepEqual(blocks.map(block => block.key), ['gpt-5', 'gpt-5-mini'])
  const [first, second] = blocks[0].rows
  assert.notEqual(first.id, second.id)
  assert.equal(first.model, groups[0].models[0]); assert.equal(second.model, groups[1].models[0])
  assert.deepEqual(blocks[0].shown, [{ provider: 'a/b', model: 'gpt-5', name: 'First', kind: 'chat' }])
  assert.deepEqual(blocks[0].hidden, [{ provider: 'a', model: 'b/gpt-5', name: 'Second', kind: 'image' }])
  const filtered = computeFilteredGroups(groups, { family, visibility: 'disabled', hidden, filter: 'image', query: 'SECOND' })
  assert.deepEqual(filtered, [{ ...groups[1], models: [groups[1].models[0]] }])
  assert.deepEqual(directoryGroups(groups, hidden, false).map(block => block.key), ['a/b', 'a', 'gpt'])
})
