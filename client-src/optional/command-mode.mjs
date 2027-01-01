import { CommandModeSettings } from '../command-mode-view.mjs'
import { COMMAND_CSS } from './command-style.mjs'

const dict = {
  zh: {
    'commandMode.title': '注入指挥指令',
    'commandMode.description': '从下一次请求起，提示主智能体拆分任务、委派给子智能体并汇总结果。',
    'commandMode.help': '从下一次模型请求起，为主 Agent 加入指挥指令。完全接管系统提示的预设（如极简模式）不接收附加指令。委派使用当前预设提供的工具。',
    'commandMode.loading': '正在读取设置…',
    'commandMode.saving': '正在保存…',
    'commandMode.enabled': '已开启',
    'commandMode.disabled': '已关闭',
    'commandMode.readOnly': '当前设置只读。',
    'commandMode.loadFailed': '无法读取指挥指令注入设置。',
    'commandMode.saveFailed': '未能确认保存结果，请重新读取后核对。',
    'commandMode.unconfirmed': '连接已切换，之前的保存结果未确认。',
    'commandMode.retry': '重新读取',
  },
  en: {
    'commandMode.title': 'Inject command instructions',
    'commandMode.description': 'Starting with the next request, prompt the main agent to split tasks, delegate to subagents and summarize their results.',
    'commandMode.help': 'Add command instructions to the main Agent’s system prompt on the next request. Presets that supply a complete system prompt ignore additions. Delegation uses the current preset’s tools.',
    'commandMode.loading': 'Reading settings…',
    'commandMode.saving': 'Saving…',
    'commandMode.enabled': 'Enabled',
    'commandMode.disabled': 'Disabled',
    'commandMode.readOnly': 'These settings are read-only.',
    'commandMode.loadFailed': 'Could not read the setting for command instructions.',
    'commandMode.saveFailed': 'Could not confirm the save. Reload and check the setting.',
    'commandMode.unconfirmed': 'The connection changed before the save was confirmed.',
    'commandMode.retry': 'Reload',
  },
}

const emptySnapshot = () => ({ status: 'idle', snapshot: null, error: null, pending: false })
const snapshotOf = (value) => ({ status: 'ready', snapshot: value })

export function createCommandModeApi({ request, mirror, failureText }) {
  const path = '/command-mode'
  const decode = value => {
    if (typeof value.instance !== 'string' || !value.instance || !Number.isSafeInteger(value.revision) || value.revision < 0 ||
      typeof value.enabled !== 'boolean' || typeof value.writable !== 'boolean') throw new Error('Malformed command mode settings.')
    return snapshotOf(value)
  }
  const store = mirror({ name: 'command-mode', initial: emptySnapshot(), warnOnLost: () => true,
    read: async signal => decode(await request(path, signal)) })

  return { ...store, async save(enabled, displayed) {
    const state = store.getSnapshot()
    const current = state.snapshot
    if (state.status !== 'ready' || state.pending || state.refreshing || !current?.writable) return false
    if (typeof enabled !== 'boolean' || state.epoch !== displayed?.epoch || current.instance !== displayed.snapshot?.instance ||
        current.revision !== displayed.snapshot?.revision) return false
    const { instance, revision: expectedRevision } = current
    try {
      await store.mutate('save', signal => request(path, signal, { instance, expectedRevision, enabled }), value => {
        const next = decode(value)
        if (value.instance !== instance || value.revision < expectedRevision || value.enabled !== enabled) {
          throw new Error('Unconfirmed command mode settings receipt.')
        }
        return next
      }, error => ({ ...store.getSnapshot(), error: failureText(error) }))
      return true
    } catch (error) {
      if (store.getSnapshot().epoch === state.epoch) {
        await store.invalidate({ reset: error?.code === 'command-mode/instance' })
      }
      return false
    }
  } }
}

export function createSettings(services) {
  return { View: CommandModeSettings, api: createCommandModeApi(services), dict, css: COMMAND_CSS,
    available: features => !features || features.includes('commandMode') }
}
