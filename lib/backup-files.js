/** Only Host-generated basenames beneath this profile. Never accept an upload path. */
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { storageRoot } from './profile-store.js'
import { decodeBackup, encodeBackup, MAX_BACKUP_BYTES, refuse } from './backup-csv.js'

const namePattern = /^the-model-list-(backup|before-restore)-(\d{8}-\d{6}-\d{3})-(\d{1,5})-models-[a-f0-9]{8}\.csv$/
const info = name => {
  const match = typeof name === 'string' && namePattern.exec(name)
  if (!match || match[0] !== name) refuse('name')
  return { name, automatic: match[1] === 'before-restore', timestamp: match[2], count: Number(match[3]) }
}
const timestamp = date => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString()
  .replace(/[-:]/g, '').replace(/[T.]/g, '-').slice(0, -1)

function folder(create) {
  const { current } = storageRoot()
  const root = path.resolve(current)
  const directory = path.join(root, 'backups')
  if (create) fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  if (create) {
    try { fs.mkdirSync(directory, { mode: 0o700 }) } catch (e) { if (e.code !== 'EEXIST') throw e }
  }
  const stat = fs.lstatSync(directory, { throwIfNoEntry: false })
  if (!stat && !create) return null
  if (!stat?.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(directory) !== path.join(fs.realpathSync(root), 'backups')) refuse('folder', 409)
  return directory
}

export function listBackups() {
  const directory = folder(false)
  if (!directory) return []
  return fs.readdirSync(directory, { withFileTypes: true })
    .filter(file => file.isFile() && namePattern.test(file.name)).map(file => info(file.name))
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 250)
}

export function readBackup(name) {
  const file = info(name)
  const directory = folder(false)
  if (!directory) refuse('file', 404)
  const filename = path.join(directory, name)
  const stat = fs.lstatSync(filename, { throwIfNoEntry: false })
  if (!stat?.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) refuse('file', 404)
  if (stat.size > MAX_BACKUP_BYTES) refuse('limit', 413)
  const fd = fs.openSync(filename, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
  try {
    const after = fs.fstatSync(fd)
    if (!after.isFile() || after.nlink !== 1 || after.ino !== stat.ino || after.dev !== stat.dev || after.size !== stat.size) refuse('file', 409)
    const buffer = Buffer.alloc(stat.size + 1)
    let offset = 0
    while (offset < buffer.length) {
      const n = fs.readSync(fd, buffer, offset, buffer.length - offset, null)
      if (!n) break
      offset += n
    }
    if (offset !== stat.size) refuse('file', 409)
    const snapshot = decodeBackup(buffer.toString('utf8', 0, offset))
    if (file.count !== snapshot.rows.length) refuse('file', 409)
    return snapshot
  } finally { fs.closeSync(fd) }
}

export function saveBackup(snapshot, automatic = false) {
  const csv = encodeBackup(snapshot)
  // Fail closed before any live changes if the generated safety copy wouldn't import.
  decodeBackup(csv)
  const name = `the-model-list-${automatic ? 'before-restore' : 'backup'}-${timestamp(new Date())}-${snapshot.rows.length}-models-${randomBytes(4).toString('hex')}.csv`
  const file = info(name)
  const fd = fs.openSync(path.join(folder(true), name), 'wx', 0o600)
  try {
    fs.writeFileSync(fd, csv, 'utf8')
    fs.fsyncSync(fd)
  } finally { fs.closeSync(fd) }
  return file
}

/** Fixed executable and one fixed absolute argument; no shell or client paths. */
export function openBackupFolder() {
  const directory = folder(true)
  const executable = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [directory], { shell: false, stdio: 'ignore', windowsHide: true })
    child.once('error', reject)
    child.once('spawn', () => { child.unref(); resolve() })
  })
}
