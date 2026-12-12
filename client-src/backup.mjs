const React = require('react')
const h = React.createElement
import { API } from './constants.mjs'

export const BACKUP_CSS = `
.mvp_backup{min-width:0;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary);font-size:12px;line-height:1.55}
.mvp_backup summary{cursor:pointer;font-weight:500;width:fit-content;max-width:100%}
.mvp_backup :focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.mvp_backup p{margin:6px 0;color:var(--dsw-alias-label-secondary)}
.mvp_backupActions{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:8px}
.mvp_backupActions .mvp_select{flex:1 1 175px;min-width:0;max-width:100%;text-overflow:ellipsis}
.mvp_backupResult{border-top:1px solid var(--dsw-alias-border-l2);padding-top:8px;margin-top:8px}
.mvp_backupResult ul{padding:0;list-style:none;max-height:210px;overflow:auto;margin:6px 0}
.mvp_backupResult li{padding:5px 0;border-top:1px solid var(--dsw-alias-border-l2);white-space:pre-wrap}
.mvp_backupResult code{display:block;white-space:pre-wrap;font-size:11px;color:var(--dsw-alias-label-secondary)}
.mvp_backup [role=alert]{color:var(--dsw-alias-state-warn-primary);margin-top:6px}
.mvp_backup [role=status]:not(:empty){margin-top:6px}
`
const endpoint = API + '/backups'
const limit = 4 * 1024 * 1024

async function request(body, signal) {
  const response = await fetch(endpoint, { method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', signal,
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })
  const data = await response.json()
  if (!response.ok || !data?.ok) throw new Error(data?.error?.code ?? 'backup/unavailable')
  return data.value
}

function reason(code, tr) {
  switch (code) {
    case 'provider': return tr('非可写自定义提供商，或当前未注册', 'Not a writable custom provider or not registered')
    case 'missing': return tr('清单行无可迁移配置', 'Inventory only; no configuration to migrate')
    case 'unsafe': return tr('配置含表达式或来源不明确', 'Expression or unverified configuration')
    case 'default': return tr('与当前默认推理档位冲突', 'Conflicts with the default reasoning level')
    case 'visibility': return tr('显隐偏好未确认', 'Visibility not confirmed')
    case 'manual': return tr('本地标注未确认', 'Manual labels not confirmed')
    case 'conflict': return tr('配置发生变化', 'Configuration changed')
    default: return tr('写入或回读未确认，请刷新核对', 'Write unconfirmed; refresh and check')
  }
}
function errorText(code, tr) {
  switch (code) {
    case 'backup/limit': return tr('备份上限为 4 MiB、10,000 个模型。', 'Backups are limited to 4 MiB and 10,000 models.')
    case 'backup/version': return tr('请使用本面板生成的 v1 备份 CSV，普通模型报表不能恢复。', 'Use a v1 backup CSV from this panel, not the model report.')
    case 'backup/duplicate': return tr('备份含重复的提供商与模型组合。', 'Duplicate provider/model pair in backup.')
    case 'backup/file': case 'backup/name': return tr('找不到该备份，或文件已变更。请刷新。', 'Backup missing or changed. Refresh the list.')
    case 'backup/config': case 'backup/csv': case 'backup/preferences': case 'backup/manual':
      return tr('CSV 格式或字段无效。请检查备份内容与 UTF-8 编码。', 'Invalid CSV or fields. Check the backup and UTF-8 encoding.')
    case 'backup/safety': return tr('无法创建恢复前的备份，未写入。', 'Could not save the pre-restore backup. No changes made.')
    case 'backup/stale': case 'backup/busy': return tr('预览已过期、正在恢复或配置已变化。请重新预览。', 'Preview expired, busy or settings changed. Preview again.')
    case 'backup/open': return tr('无法打开主机备份目录。', 'Cannot open the backup folder on the host.')
    default: return tr('操作未确认。请检查主机连接与备份目录，刷新后再试。', 'Operation unconfirmed. Check the host and backup folder, then refresh.')
  }
}
function routeLabel(row) { return h('bdi', null, row.provider, ' · ', row.model) }
function problems(rows, tr) {
  if (!rows?.length) return null
  return h('details', null, h('summary', null, tr('查看原因', 'View reasons') + ` (${rows.length})`),
    h('ul', { tabIndex: 0 }, rows.map((row, i) => h('li', { key: i }, routeLabel(row), ' — ', reason(row.code, tr)))))
}
function diff(label, before, after, tr) {
  const show = value => value == null ? tr('无', 'None') : JSON.stringify(value)
  return h('code', null, label, ': ', show(before), ' → ', show(after))
}
function describe(file, tr) {
  const stamp = file.timestamp.replace(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-\d{3}$/, '$1-$2-$3 $4:$5:$6')
  return `${stamp} · ${file.count} ${tr('个模型', 'models')}${file.automatic ? tr(' · 恢复前', ' · pre-restore') : ''}`
}

export function BackupPanel({ t, onRestored }) {
  const zh = /[\u3400-\u9fff]/u.test(t('export.models'))
  const tr = (cn, en) => zh ? cn : en
  const [files, setFiles] = React.useState([])
  const [choice, setChoice] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [message, setMessage] = React.useState('')
  const [preview, setPreview] = React.useState(null)
  const [result, setResult] = React.useState(null)
  const [page, setPage] = React.useState(0)
  const upload = React.useRef(null)
  const lock = React.useRef(null)
  React.useEffect(() => () => lock.current?.abort(), [])
  const reset = () => { setPreview(null); setResult(null); setError(''); setMessage(''); setPage(0) }
  async function run(job) {
    if (lock.current) return
    const controller = new AbortController()
    lock.current = controller
    const timer = setTimeout(() => controller.abort(), 120000)
    setBusy(true); setError(''); setMessage('')
    try { await job(controller.signal) } catch (e) { setError(errorText(e?.message, tr)) }
    finally { clearTimeout(timer); lock.current = null; setBusy(false) }
  }
  const refresh = () => run(async signal => {
    const list = (await request(null, signal)).files
    setFiles(list); setChoice(prev => list.some(file => file.name === prev) ? prev : list[0]?.name ?? '')
  })
  const selectFile = file => {
    setFiles(prev => [file, ...prev.filter(f => f.name !== file.name)].slice(0, 250)); setChoice(file.name)
  }
  const create = () => run(async signal => {
    reset()
    const data = await request({ action: 'create' }, signal)
    selectFile(data.file)
    setMessage(tr(`已备份 ${data.file.count} 个模型，其中 ${data.configured} 个含配置。跳过 ${data.skipped} 项。`,
      `Saved ${data.file.count} models, ${data.configured} configured. Skipped ${data.skipped}.`))
  })
  const open = () => run(async signal => {
    await request({ action: 'open' }, signal)
    setMessage(tr('已请求在主机打开目录。', 'Requested folder on the host.'))
  })
  const inspect = file => run(async signal => {
    reset()
    if (file && file.size > limit) throw new Error('backup/limit')
    const source = file ? { csv: await file.text() } : { name: choice }
    const data = await request({ action: 'preview', ...source }, signal)
    setPreview({ ...data, label: file?.name ?? choice })
  })
  const restore = () => run(async signal => {
    const token = preview.token
    setPreview(null)
    const data = await request({ action: 'restore', token, confirm: true }, signal)
    setResult(data); selectFile(data.safety)
    try { await onRestored?.(data) } catch { setError(tr('恢复已返回结果，请手动刷新目录。', 'Restore finished; refresh the catalog manually.')) }
  })
  const button = (label, onClick, disabled = false, primary = false) => h('button', { type: 'button', disabled: busy || disabled,
    className: 'mvp_button' + (primary ? ' mvp_button--primary' : ''), onClick }, label)
  const counts = preview?.totals
  const offset = page * 30
  return h('details', { className: 'mvp_card mvp_backup', onToggle: event => {
    if (event.target === event.currentTarget && event.currentTarget.open && !preview) refresh()
  } },
  h('summary', null, tr('CSV 备份与迁移', 'CSV backup & migration')),
  h('p', null, tr('备份模型清单、自定义提供商的输入、上下文、推理映射、本地标注和显隐。不含密钥或地址。仅支持此处生成的 CSV。',
    'Back up inventory, custom-provider input, context, reasoning maps, labels and visibility. No keys or URLs. Only CSVs made here can be restored.')),
  h('div', { className: 'mvp_backupActions' }, button(tr('创建备份', 'Back up'), create), button(tr('打开主机目录', 'Open host folder'), open),
    button(tr('上传 CSV 预览', 'Preview upload'), () => upload.current?.click()),
    h('input', { type: 'file', accept: '.csv,text/csv', hidden: true, ref: upload, disabled: busy, onChange: event => {
      const file = event.target.files?.[0]; event.target.value = ''; if (file) inspect(file)
    } })),
  h('div', { className: 'mvp_backupActions' },
    h('select', { className: 'mvp_select', value: choice, disabled: busy || !files.length, 'aria-label': tr('已存备份', 'Saved backups'),
      title: choice, onChange: event => { reset(); setChoice(event.target.value) } },
    files.length ? files.map(f => h('option', { value: f.name, key: f.name }, describe(f, tr))) : h('option', { value: '' }, tr('暂无备份', 'No backups yet'))),
    button(tr('刷新', 'Refresh'), refresh),
    choice && !busy ? h('a', { className: 'mvp_button', href: endpoint + '?download=' + encodeURIComponent(choice), download: choice }, tr('下载', 'Download')) : null,
    button(tr('预览恢复', 'Preview restore'), () => inspect(), !choice)),
  h('div', { role: 'status' }, busy ? tr('处理中…', 'Working…') : message),
  error ? h('div', { role: 'alert' }, error) : null,
  preview ? h('div', { className: 'mvp_backupResult' },
    h('strong', null, tr('变更预览：', 'Preview: '), preview.label),
    h('p', { role: 'status' }, tr(`新增 ${counts.add} · 修改 ${counts.update} · 标注 ${counts.manual} · 显隐 ${counts.visibility} · 不变 ${counts.unchanged} · 跳过 ${preview.skipped.length}`,
      `Add ${counts.add} · Update ${counts.update} · Labels ${counts.manual} · Visibility ${counts.visibility} · Unchanged ${counts.unchanged} · Skipped ${preview.skipped.length}`)),
    problems(preview.skipped, tr),
    preview.token ? h(React.Fragment, null,
      h('ul', { key: page, tabIndex: 0 }, preview.changes.slice(offset, offset + 30).map((row, i) => h('li', { key: i },
        row.add ? tr('新增 ', 'Add ') : '', routeLabel(row),
        row.after !== undefined ? diff(tr('配置', 'Config'), row.before, row.after, tr) : null,
        row.manualAfter !== undefined ? diff(tr('标注', 'Labels'), row.manualBefore, row.manualAfter, tr) : null,
        row.hidden !== undefined ? h('code', null, row.hidden ? tr('隐藏', 'Hide') : tr('显示', 'Show')) : null))),
      preview.changes.length > 30 ? h('div', { className: 'mvp_backupActions' }, button(tr('上一页', 'Previous'), () => setPage(page - 1), page === 0),
        `${page + 1} / ${Math.ceil(preview.changes.length / 30)}`, button(tr('下一页', 'Next'), () => setPage(page + 1), offset + 30 >= preview.changes.length)) : null,
      h('p', null, tr('仅按完全相同的提供商和模型 ID 恢复。可能清除已列出的配置或标注；不删除模型，不新建提供商。写入前自动备份。',
        'Matches exact provider and model IDs. Listed fields or labels may be cleared. No models deleted or providers created. A backup is saved first.'))) : null,
    h('div', { className: 'mvp_backupActions' }, preview.token ? button(tr('确认恢复', 'Confirm restore'), restore, false, true) : null,
      button(tr('关闭预览', 'Close preview'), reset))) : null,
  result ? h('div', { className: 'mvp_backupResult' },
    h('strong', { role: result.failures.length ? 'alert' : 'status' }, tr(`已确认 ${result.applied} · 未完全确认 ${result.failures.length} · 跳过 ${result.skipped}`,
      `Confirmed ${result.applied} · Incomplete ${result.failures.length} · Skipped ${result.skipped}`)),
    h('p', null, tr('恢复前备份：', 'Pre-restore backup: '), result.safety.name), problems(result.failures, tr),
    result.refreshFailed ? h('p', null, tr('请手动刷新目录。', 'Please refresh the catalog.')) : null) : null)
}
