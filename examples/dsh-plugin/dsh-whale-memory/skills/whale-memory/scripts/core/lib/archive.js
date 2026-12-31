// 记忆目录的打包与恢复：导出、校验、导入共用这一份。CLI 的 export/import、tools/backup.mjs、tools/restore-check.mjs 都走这里
// 导出包 = 记忆目录里每个文件的原样副本 + manifest.json（每个文件的大小与 SHA-256，最后一项是清单自己的 SHA-256）
// 记忆目录里自己就有一个 manifest.json 时，它按原名原样打进包里，包的清单改叫 whale-memory-export.json
// 导入前先校验全部文件，坏一个就一个字节都不写；路径越界（正反斜杠、绝对路径、盘符、..）一律拒绝
// 只有清单自己对不上、列着的文件都没坏时，加了 force 才收，回执里写明（见 verifyArchive）
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { lineSplitter, strictDecoder, readWhole } from './jsonl-stream.js'
import { pathToFileURL } from 'node:url'
import { checkImportSource, otherImportLibrary } from './env.js'
import { loadAll } from './self-experience.js'
import { writeFileAtomic, fsyncDir, internals as lock, outerWriteLockPath, withOuterWriteLock } from './file-lock.js'
import { conflictMessage, IMPORT_JOURNAL_FORMAT, importJournalPath, readImportJournal, journalArtifacts, scanInterruptedSiblings } from './import-state.js'
export { importJournalPath, importInterrupted } from './import-state.js'
import { appendLog } from './append-line.js'
import { fileVersion } from './file-version.js'
import { KNOWN_FILES, skipInBackup, skipNestedInBackup } from './storage-files.js'
import { DB_FILE, RECORDS_FILE, EVENT_KINDS, sqliteAvailable, openDatabase, readSnapshot, eraseReadiness, checkFileSources, compareStorage, insertEvent, sourceVersions, writeSources } from './sqlite-store.js'
import * as tombstones from './tombstones.js'
import { planJoint, readStoreEntries, readStoreEventLines, purgeStore, storeLeftovers, visibilityOf, newlyVisible, EVENT_OWNERS, DERIVED_OWNERS, ownersOf, tombKeys, tornWithdrawal } from './withdrawal-plan.js'
import * as sealEvents from './seal-events.js'
import { buildIdentityTable, classifyRow, sealState } from './identity.js'
import { isValid as factValid } from './fact-key.js'
import { assertSealStorage } from './seal-storage.js'

export const FORMAT = 'whale-memory-export'

// 包的清单平常叫 manifest.json。记忆目录第一层自己就有一个 manifest.json（不分大小写；比如宿主插件自己的快照清单）时，
// 那个文件按原名原样打进包里，包的清单改叫 whale-memory-export.json，谁也不覆盖谁。校验、导入两种包都认。
// 以前遇到这种目录是报错拒绝备份，结果备份一直打不成。
const MANIFEST = 'manifest.json'
const ALT_MANIFEST = 'whale-memory-export.json'
const isPackManifest = (m) => Boolean(m) && typeof m === 'object' && m.format === FORMAT && Array.isArray(m.files)
// 清单里点名了第一层的 manifest.json（不分大小写；叫这个名字的目录里的文件也算）：改名的清单就是为它才改的
const namesTopManifest = (m) => m.files.some((f) => String((f && f.name) || '').split('/')[0].toLowerCase() === MANIFEST)

function readJson(file) {
  let raw = null
  try {
    raw = fs.readFileSync(file)
    // 旧的记事本存 UTF-8 会在开头加 BOM：读得成 JSON，只是和自己的校验值对不上了
    return { raw, json: JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, '')) }
  } catch (error) { return { raw, error } }
}

// 清单自己的校验值，写在最后一项。算法：整份清单按写出去的字节，把这 64 位换成 0，再算 SHA-256。
// 每个文件的 SHA-256 管不到清单自己：打包时间、条数坏了，以前看不出来。
// 0.46.0 和更早打的包没有这个值（version 是 1）：照样能恢复，只是清单本身没法核。
const OWN_SUM = 'manifestSha256'
const BLANK_SUM = '0'.repeat(64)
const ownSumField = (sum) => JSON.stringify(OWN_SUM) + ': ' + JSON.stringify(sum)

function manifestText(manifest) {
  const text = JSON.stringify({ ...manifest, [OWN_SUM]: BLANK_SUM }, null, 2) + '\n'
  return text.replace(ownSumField(BLANK_SUM), () => ownSumField(sha256(text)))
}

// true 对得上；false 对不上（version 2 起一定有这个值，没有也算对不上）；null 旧版本打的，没法核
function ownSumMatches(raw, manifest) {
  const sum = manifest[OWN_SUM]
  if (sum === undefined) return Number(manifest.version) >= 2 ? false : null
  // latin1 一个字节对一个字，换来换去不丢字节
  const blanked = raw.toString('latin1').replace(ownSumField(sum), () => ownSumField(BLANK_SUM))
  return sha256(Buffer.from(blanked, 'latin1')) === sum
}

function readNamed(src, name) {
  const file = path.join(src, name)
  return fs.existsSync(file) ? { name, file, ...readJson(file) } : null
}

// 读不成 JSON 了也看得出是不是库写的：坏一个字节，不会把这两个记号一起坏掉
const ours = (m) => Boolean(m && m.raw) && (m.raw.includes(FORMAT) || m.raw.includes(OWN_SUM))

// 找包的清单：先看 whale-memory-export.json——是包清单、而且点名了第一层的 manifest.json，就用它
// （这时第一层的 manifest.json 是记忆目录里原有的文件，它自己也可能是一份旧的包清单，所以先看改名的这个）；
// 否则第一层的 manifest.json 是包清单就用它（老包、平常的包都是这样）。
// 打包时保证了记忆目录里不会同时有这两个名字，也不会有一个本身就是包清单的 whale-memory-export.json，所以不会认错。
// 两个文件都在、改名的那个却认不成清单：要么它是你自己的文件（平常的清单里点着它的名），要么就是它坏了，报它，
// 别把你自己那份 manifest.json 说成坏的。
function findManifest(src) {
  const alt = readNamed(src, ALT_MANIFEST)
  if (alt && isPackManifest(alt.json) && namesTopManifest(alt.json)) return { name: ALT_MANIFEST, manifest: alt.json, raw: alt.raw }
  const main = readNamed(src, MANIFEST)
  const mainOk = Boolean(main) && isPackManifest(main.json)
  if (mainOk && (!alt || main.json.files.some((f) => String((f && f.name) || '').toLowerCase() === ALT_MANIFEST))) {
    return { name: MANIFEST, manifest: main.json, raw: main.raw }
  }
  if (!main && !alt) throw new Error('Not a then-later export directory (manifest.json is missing): ' + src + '（不是 then-later 导出目录（缺 manifest.json）：' + src + '）')
  const bad = !main || (alt && (mainOk || ours(alt))) ? alt : main
  if (bad.error) throw new Error('Cannot read ' + bad.name + ': ' + bad.file + '（' + bad.name + ' 读不出来：' + bad.file + '）')
  throw new Error(bad.name + ' is malformed: ' + bad.file + '（' + bad.name + ' 格式不对：' + bad.file + '）')
}

/**
 * 这个目录是备份包、或者在备份包里头：返回 { root: 包的目录, manifestName }；不是就返回 null。
 * 包里改一个字节、多一个文件，就和清单对不上，好好的备份再也导不进去：要写目录的命令，动手前先问这一句。
 * 按真实路径认，走链接进来的也算；清单坏了、读不成 JSON，看得出是库写的也算。你自己的 manifest.json 不算。
 */
export function packageAround(dir) {
  let root = fs.realpathSync(dir)
  for (;;) {
    const manifestName = packManifestIn(root)
    if (manifestName) return { root, manifestName }
    const up = path.dirname(root)
    if (up === root) return null
    root = up
  }
}

function packManifestIn(dir) {
  try { return findManifest(dir).name } catch {
    return [ALT_MANIFEST, MANIFEST].find((name) => ours(readNamed(dir, name))) || ''
  }
}

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex')
export const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)

// 导入日志：rename(旧目录→备份) 与 rename(暂存→新目录) 之间没有事务，进程被强杀/断电时
// target 会短暂不存在。动手改目录之前先把「target / backup / stage 各在哪」写到 target 旁边的
// <memDir>.import-journal.json（原子写 + fsync），下次 import/export 进来先按它恢复。
const IMPORT_JOURNAL_VERSION = 1

function writeImportJournal(target, details) {
  const journal = {
    format: IMPORT_JOURNAL_FORMAT,
    version: IMPORT_JOURNAL_VERSION,
    target,
    ...details,
    pid: process.pid,
    hostname: os.hostname(),
    updatedAt: new Date().toISOString()
  }
  writeFileAtomic(importJournalPath(target), JSON.stringify(journal, null, 2) + '\n')
  fsyncDir(path.dirname(target))
  return journal
}

// 日志的主人还活着：说明另一个进程正在导入（日志只在真正搬运目录前写，窗口很短），
// 这时候绝不能把它的备份/暂存当成断电残留清掉。
function journalOwnerAlive(journal) {
  const pid = Number(journal?.pid)
  const hostname = typeof journal?.hostname === 'string' ? journal.hostname : ''
  if (!Number.isInteger(pid) || pid <= 0) return false
  if (pid === process.pid) return false // 当前进程没有正在进行的 import，日志应是残留
  if (hostname && hostname !== os.hostname()) return false // 跨机无法校验 pid，按残留处理
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

function importPaths(target, stage, backup) {
  return ' 目标 / Target: ' + target + '，暂存 / Stage: ' + (stage || '—')
    + '，旧库路径，请保留原件 / Original (keep): ' + (backup || '—')
    + '，日志 / Journal: ' + importJournalPath(target)
}

function removeArtifact(file, recursive) {
  try { fs.rmSync(file, { recursive, force: true }) } catch { /* 以实际残留为准 */ }
  try { return !!fs.lstatSync(file, { throwIfNoEntry: false }) } catch { return true }
}

const installedStatus = '新库已装好。New library installed.'
const restoredStatus = '旧库已还原到目标。Original restored to target.'

function cleanupImport(target, stages, backup, status, { journal = true, stage = stages.join(', ') } = {}) {
  const leftovers = stages.filter(p => removeArtifact(p, true))
  // 暂存没清完时保留日志，下次按日志重试，不凭目录名字删。
  if (journal) {
    const file = importJournalPath(target)
    if (leftovers.length ? fs.existsSync(file) : removeArtifact(file, false)) leftovers.push(file)
    fsyncDir(path.dirname(target))
  }
  if (!leftovers.length) return {}
  return { leftovers, warning: status + ' 未清理 / Cleanup pending: ' + leftovers.join(', ') + importPaths(target, stage, backup) }
}

function restoreFailure(target, stage, backup, error) {
  return recoverResult(target, 'restore-failed', {
    backup, stage,
    error: '未能恢复，请保留原件。Recovery failed. Keep all copies.' + importPaths(target, stage, backup) + ' ' + error.message
  })
}

function recoverResult(target, action, extra = {}) {
  return {
    recovered: false,
    action,
    target,
    journal: importJournalPath(target),
    backup: '',
    ...extra
  }
}

/**
 * 恢复被打断的导入。返回 { recovered, action, target, journal, backup }。
 * - 正常：no-journal / cleaned-journal，什么也不动。
 * - target 不见了、备份还在：把备份改回 target（回滚到导入前，数据不丢）。
 * - target 不见了、只有完整暂存目录：把暂存目录装回 target（空目录导入时）。
 * - 装好新目录但日志没来得及删：保留新目录与备份，只清日志。
 * 自动恢复失败时保留日志与产物（这就是“可恢复标识”），action 会指出卡在哪一步。
 */
export function recoverImport(memDir) {
  const target = path.resolve(String(memDir || ''))
  const journalFile = importJournalPath(target)
  let journal, journalExists
  try {
    journalExists = fs.lstatSync(journalFile, { throwIfNoEntry: false })
    journal = readImportJournal(target, true)
  } catch {
    return recoverResult(target, 'restore-failed', {
      error: '恢复日志暂时读不了，请稍后再试。Cannot read the import journal. Try again later. ' + journalFile
    })
  }
  const targetExists = fs.existsSync(target)

  if (!journal) {
    if (targetExists) {
      if (!journalExists) return recoverResult(target, 'no-journal')
      const { stages, backups } = scanInterruptedSiblings(target)
      return recoverResult(target, 'journal-unreadable-target-intact', stages.length && backups.length ? {
        error: conflictMessage + importPaths(target, stages.join(', '), backups.join(', '))
      } : {})
    }
    // 日志丢了（老版本崩溃/被手工删掉）时按老命名兜底：备份与暂存同时存在才动手
    const siblings = scanInterruptedSiblings(target)
    if (!journalExists && siblings.backups.length && siblings.stages.length) {
      const backup = siblings.backups[siblings.backups.length - 1]
      try { fs.renameSync(backup, target) } catch (error) {
        return restoreFailure(target, siblings.stages.join(', '), backup, error)
      }
      return recoverResult(target, 'restored-backup-fallback', {
        recovered: true, backup, ...cleanupImport(target, siblings.stages, backup, restoredStatus)
      })
    }
    if (!journalExists) return recoverResult(target, 'no-journal')
    return recoverResult(target, 'missing-target-and-artifacts', {
      error: '恢复日志读不懂，请核对后再试。Check the import journal and retry.'
        + importPaths(target, siblings.stages.join(', '), siblings.backups.join(', '))
    })
  }

  if (journalOwnerAlive(journal)) return recoverResult(target, 'in-progress')
  const { backup, stage, backupExists, stageExists } = journalArtifacts(target, journal)

  if (!targetExists) {
    if (!backupExists && !stageExists) {
      return recoverResult(target, 'missing-target-and-artifacts', {
        backup, stage, error: '未找到可恢复的目录。No copy found.' + importPaths(target, stage, backup)
      })
    }
    try { fs.renameSync(backupExists ? backup : stage, target) } catch (error) {
      return restoreFailure(target, stage, backup, error)
    }
    return recoverResult(target, backupExists ? 'restored-backup' : 'installed-stage', {
      recovered: true, backup: backupExists ? backup : '',
      ...cleanupImport(target, backupExists && stageExists ? [stage] : [], backup, backupExists ? restoredStatus : installedStatus, { stage })
    })
  }

  if (backupExists && stageExists) return recoverResult(target, 'target-conflict', {
    backup, stage, error: conflictMessage + importPaths(target, stage, backup)
  })

  const status = backupExists ? installedStatus : '目标目录已保留。Target kept.'
  return recoverResult(target, stageExists ? 'kept-target' : 'kept-installed', {
    recovered: true, backup: backupExists ? backup : '',
    ...cleanupImport(target, stageExists ? [stage] : [], backup, status, { stage })
  })
}

function recoveryNeedsAttention(recovery) {
  return recovery.action === 'target-conflict' || (recovery.action === 'journal-unreadable-target-intact' && Boolean(recovery.error)) || recovery.action === 'restore-failed' || recovery.action === 'missing-target-and-artifacts'
}

function recoveryBusyError() {
  return new Error('Another import is still running on this memory directory; try again after it finishes.（另一个进程正在导入这个记忆目录，等它结束再试）')
}

function manualRecoveryError(recovery) {
  if (recovery.action === 'target-conflict' || recovery.action === 'journal-unreadable-target-intact') return Object.assign(new Error(recovery.error || conflictMessage), { code: 'IMPORT_TARGET_CONFLICT', archiveStatus: recovery.error })
  return new Error(
    'An earlier import was interrupted and could not be recovered automatically. Keep the journal and inspect the backup/stage directories: '
    + recovery.journal + '（上一次导入被打断，没能自动恢复。请保留这个日志文件并检查旁边的备份/暂存目录：' + recovery.journal + '）' + (recovery.error || importPaths(recovery.target, recovery.stage, recovery.backup))
  )
}

// 导出的文件清单：只跳过库自己产生的锁、临时文件和可重建的旁文件（规则在 storage-files.js，和体检同一套），
// 其余按相对路径收。以前按「名字以 .lock 结尾或带 .tmp-」跳，会把用户自己放进来的同名文件也漏掉。
// 子目录里只按完整的相对路径跳（只有 prompt-overlay/ 里那几个确定的位置）；符号链接不跟（体检会单独提醒）。
// 不分大小写的盘上，LATER-EVENTS.JSONL.LOCK 和标准名是同一把锁：按磁盘上是不是同一个条目来认，认出来也跳过。
export function collectFiles(root) {
  const out = []
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const type = e.isSymbolicLink() ? 'link' : e.isDirectory() ? 'dir' : e.isFile() ? 'file' : 'other'
      const next = rel ? rel + '/' + e.name : e.name
      if (!rel ? (skipInBackup(e.name, type) || runtimeAlias(dir, e.name, type)) : skipNestedInBackup(next, type)) continue
      const abs = path.join(dir, e.name)
      if (type === 'dir') { walk(abs, next); continue }
      if (type === 'file') out.push({ name: next, abs })
    }
  }
  walk(root, '')
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

// 第一层的名字改了大小写、其实就是库自己的那个锁或临时文件（全小写的拼法在磁盘上解析到同一个条目）
function runtimeAlias(dir, name, type) {
  const lower = name.toLowerCase()
  if (lower === name || !skipInBackup(lower, type)) return false
  return sameEntry(dir, name, lower)
}

// 两个名字在磁盘上是不是同一个条目（不分大小写的盘上，只差大小写的两个名字就是同一个）
function sameEntry(dir, a, b) {
  try {
    const x = fs.lstatSync(path.join(dir, a), { bigint: true })
    const y = fs.lstatSync(path.join(dir, b), { bigint: true })
    return Boolean(x.ino) && x.ino === y.ino && x.dev === y.dev
  } catch { return false }
}

// 每个要打包的文件现在的大小和修改时间：拷之前、拷之后各取一次，对不上就说明拷的时候有人在写
function fileStates(memDir, files = collectFiles(memDir)) {
  const states = new Map()
  for (const f of files) {
    try {
      const st = fs.statSync(f.abs, { bigint: true })
      states.set(f.name, st.size + ':' + st.mtimeNs)
    } catch (error) {
      states.set(f.name, 'gone:' + String(error && error.code))
    }
  }
  return states
}

const sameStates = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v)

function sleepBlocking(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

// 墓碑和归属仍按原来的文本核对。坏字节一经解码就变成了「�」，写回只能用原来的字节。
function readEntries(file) {
  const buf = readWhole(file)
  const entries = []
  const split = lineSplitter((text, offset, length) => {
    if (!text.trim()) return
    let row = null
    try { row = JSON.parse(text) } catch { row = null }
    entries.push({ text, row, bytes: buf.subarray(offset, offset + length + 1) })
  })
  split.push(buf, 0)
  split.end()
  return entries
}

// 原来的行尾也照样留。末行没有换行的不能补：补上以后，没写完的半行就成了中间的一行坏行。
function writeEntries(file, entries) {
  fs.writeFileSync(file, Buffer.concat(entries.map((e) => e.bytes)))
}

function readTextOrNull(file, { log, source, encoding = 'utf8' } = {}) {
  let buf
  try { buf = readWhole(file) } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
  if (log) {
    let line = 1
    const split = lineSplitter(text => {
      if (text.trim() && !log.isValid(JSON.parse(text))) throw new Error()
      line++
    }, strictDecoder())
    try { split.push(buf, 0); split.end() } catch {
      throw new Error(source + ' ' + path.basename(file) + ' 第 ' + line + ' 行无法解析（invalid UTF-8 or record, line ' + line + '）')
    }
  }
  return buf.toString(encoding)
}

function sealLines(text) {
  return String(text || '').split('\n').filter((line) => line.trim())
}

const isPrefix = (a, b) => a.length <= b.length && a.every((line, i) => line === b[i])

// 保留原顺序与重复行。只按前缀合并，绝不按时间猜顺序。
function mergeSealHistory(stage, live, staged) {
  const a = sealLines(staged?.replaceAll('\r\n', '\n'))
  const b = sealLines(live?.replaceAll('\r\n', '\n'))
  if (isPrefix(b, a)) return // 现有目录是备份前缀：用备份（已经在 stage）
  if (isPrefix(a, b)) {
    if (live !== null) fs.writeFileSync(path.join(stage, 'seal-events.jsonl'), live, 'utf8')
    return // 备份是现有目录前缀：用更长的现有日志
  }
  throw Object.assign(new Error('Import refused: the current library and the backup have different seal histories. Compare them by hand.（现有目录与备份的封存日志分叉，拒绝导入；请人工裁决。）[IMPORT_SEAL_LOG_DIVERGED]'), { code: 'IMPORT_SEAL_LOG_DIVERGED' })
}

function diverged(source, reason) {
  return Object.assign(new Error(source + ' ' + reason), { code: 'IMPORT_STORAGE_DIVERGED', publicMessage: true })
}

// 只比较两边都认领的键。单边独有的经历仍然参与计数。
function identityClaims(entries) {
  const claims = new Map()
  for (const { row, pk } of entries) {
    const { ok, cur, raw } = classifyRow(row)
    if (!ok) continue
    const pair = JSON.stringify([cur, raw])
    for (const key of [cur, raw, pk]) {
      if (!key) continue
      if (!claims.has(key)) claims.set(key, new Set())
      claims.get(key).add(pair)
    }
  }
  return claims
}

function hasStore(dir, source) {
  if (fs.existsSync(path.join(dir, DB_FILE))) return true
  if (fs.statSync(path.join(dir, DB_FILE + '-wal'), { throwIfNoEntry: false })?.size) {
    throw diverged(source, '只有 memory.sqlite-wal，请先找回配套的 memory.sqlite。Restore the matching database first.')
  }
  return false
}

function assertImportStorage(dir, current) {
  try {
    if (current) for (const name of [...storeFiles, 'seal-events.jsonl']) {
      const file = path.join(current, name)
      if (fs.existsSync(file)) fs.copyFileSync(file, path.join(dir, name))
    }
    if (!assertSealStorage(dir).present) return
    const json = identityClaims(lines(current || dir, RECORDS_FILE))
    const sql = identityClaims(readStoreEntries(dir))
    for (const [key, pairs] of json) {
      const other = sql.get(key)
      if (other && (pairs.size !== other.size || [...pairs].some(pair => !other.has(pair)))) {
        throw diverged(current ? '现库 / current' : '备份 / backup', '经历身份不一致，请先核对 JSONL 和 memory.sqlite 的主键、当前和旧 id。Check the IDs in both copies first.')
      }
    }
  } catch (error) {
    if (error.code === 'IMPORT_STORAGE_DIVERGED') throw error
    throw Object.assign(new Error('Import refused: the database and the JSONL files disagree on what is sealed.（导入前核对，库和 JSONL 的封存对不上，拒绝导入。）[IMPORT_STORAGE_DIVERGED: ' + String(error?.message || error) + ']'), { code: 'IMPORT_STORAGE_DIVERGED', cause: error })
  }
}

// SQLite 的旁文件：有 node:sqlite 时库用 VACUUM INTO 打成一份一致的单文件，这几个不单独拷
const SQLITE_SIDE_FILES = new Set([DB_FILE + '-wal', DB_FILE + '-journal', DB_FILE + '-shm'])
const EXPORT_ATTEMPTS = 3

// 库能不能走 VACUUM INTO：主库是这次清单里的普通文件（不是链接，名字大小写和标准名一致）、不是 0 字节，
// 旁文件（-wal / -journal / -shm）要么不存在、要么也是普通文件。别的情况原样拷，不去打开链接指向的库、
// 不让 SQLite 顺着链接往记忆目录外面写共享内存，也不让它把 0 字节的坏库当空库打开再写出一个新库来。
function vacuumable(memDir, list) {
  if (!list.some((f) => f.name === DB_FILE)) return false
  try {
    if (fs.lstatSync(path.join(memDir, DB_FILE)).size === 0) return false
    for (const side of [DB_FILE + '-wal', DB_FILE + '-journal', DB_FILE + '-shm']) {
      let st = null
      try { st = fs.lstatSync(path.join(memDir, side)) } catch (error) {
        if (error && error.code === 'ENOENT') continue
        return false
      }
      if (!st.isFile()) return false
    }
  } catch { return false }
  return true
}

function countLines(file) {
  try {
    return readWhole(file).toString('utf8').split('\n').filter((l) => l.trim()).length
  } catch (error) {
    // 没有、或者是个同名的目录：没有日志可数。被占着、读到一半的照样报错，不能写成 0 行
    if (error.code === 'ENOENT' || error.code === 'EISDIR') return 0
    throw error
  }
}

// a 是否等于 b 或在 b 里面（都按解析后的绝对路径比）
export function inside(a, b) {
  const relative = path.relative(physicalPath(b), physicalPath(a))
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
}

// Resolve existing parents too, so junctions and differently cased Windows paths
// cannot disguise overlapping source and destination directories.
function physicalPath(file) {
  const abs = path.resolve(file)
  try { return realPath(abs) } catch (error) {
    if (error.code !== 'ENOENT') throw error
    const parent = path.dirname(abs)
    if (parent === abs) throw error
    return path.join(physicalPath(parent), path.basename(abs))
  }
}

// 有的虚拟盘（内存盘一类）答不了系统的真实路径，退回逐段解析
function realPath(abs) {
  try { return fs.realpathSync.native(abs) } catch (error) {
    if (error.code === 'ENOENT') throw error
    return fs.realpathSync(abs)
  }
}

// 硬链接没有唯一的真实路径，要比磁盘和文件编号。只走实际子目录，不顺着目录链接去扫别处。
function containsFile(dir, target) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (containsFile(file, target)) return true
    } else {
      const st = fs.statSync(file, { bigint: true, throwIfNoEntry: false })
      if (st && st.dev === target.dev && st.ino === target.ino) return true
    }
  }
  return false
}

export function exportFilePath(memDir, file) {
  const target = path.resolve(file)
  const st = fs.statSync(target, { bigint: true, throwIfNoEntry: false })
  // 原子替换会改链接本身，直接写会改它指到的文件，两处都要查。断链无法确定落点。
  if (inside(target, memDir) || inside(path.dirname(target), memDir) ||
      (!st && fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) ||
      (st && fs.statSync(memDir, { throwIfNoEntry: false }) && containsFile(memDir, st))) {
    throw archiveArgument('--out', 'Choose an output outside the memory directory, without links to its files（请导出到记忆目录之外，不要使用指向库文件的链接）')
  }
  return target
}

// 导出包里的相对路径：正反斜杠、绝对路径、盘符相对路径、任何 '..' 段都拒绝，
// 再用解析后的绝对路径确认确实落在 root 里面（不靠枚举写法）
export function safeJoin(root, name) {
  const n = String(name || '')
  if (!n || n.includes('\0')) throw new Error('Suspicious path in export: ' + JSON.stringify(name) + '（导出里有可疑路径：' + JSON.stringify(name) + '）')
  if (path.isAbsolute(n) || path.win32.isAbsolute(n) || /^[a-zA-Z]:/.test(n)) throw new Error('Absolute path in export: ' + n + '（导出里有绝对路径：' + n + '）')
  if (n.split(/[\\/]+/).includes('..')) throw new Error('Path in export escapes the export directory: ' + n + '（导出里有越界路径：' + n + '）')
  const rootAbs = path.resolve(root)
  const abs = path.resolve(rootAbs, n)
  if (abs !== rootAbs && !abs.startsWith(rootAbs + path.sep)) throw new Error('Path in export escapes the export directory: ' + n + '（导出里有越界路径：' + n + '）')
  return abs
}

// 包的清单用哪个名字。记忆目录第一层自己就有一个 manifest.json（不分大小写：不分大小写的盘上 Manifest.json 和
// manifest.json 是同一个文件；叫这个名字的目录也算）：它按原名原样打进包里，包的清单改叫 whale-memory-export.json。
function manifestNameFor(files) {
  const topNamed = (lower) => files.filter((f) => f.name.split('/')[0].toLowerCase() === lower)
  const alt = topNamed(ALT_MANIFEST)
  if (topNamed(MANIFEST).length) {
    if (alt.length) {
      throw new Error('The memory directory contains both manifest.json and ' + ALT_MANIFEST + ', so there is no free name for the export manifest. Rename or move one of them, then export again.（记忆目录里同时有 manifest.json 和 ' + ALT_MANIFEST + '，备份包的清单没有名字可用；先把其中一个改名或挪走再备份）')
    }
    // 原有的 manifest.json 本身是一份旧的包清单也照样打包（比如以前把备份包整个拷回记忆目录时留下的）：校验时先认改名的清单
    return ALT_MANIFEST
  }
  // 记忆目录里一个本身就是包清单的 whale-memory-export.json：校验时会被先认成这个包的清单，拒绝，说清楚
  for (const f of alt.filter((x) => !x.name.includes('/'))) {
    if (isPackManifest(readJson(f.abs).json)) {
      throw new Error('The memory directory contains ' + f.name + ', which is itself a then-later export manifest and would be taken for the package manifest. Rename or move it, then export again.（记忆目录里的 ' + f.name + ' 本身就是一份 then-later 备份包的清单，校验时会被当成这个包的清单；先把它改名或挪走再备份）')
    }
  }
  return MANIFEST
}

// 刚写完就读回，校验通过也可能只读到了缓存。轮换会据此删掉上一份。
function syncFiles(dir, names) {
  const dirs = new Set([dir])
  for (const name of names) {
    const file = safeJoin(dir, name)
    const fd = fs.openSync(file, process.platform === 'win32' ? 'r+' : 'r')
    try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
    for (let parent = path.dirname(file); !dirs.has(parent); parent = path.dirname(parent)) dirs.add(parent)
  }
  for (const parent of [...dirs].sort((a, b) => b.length - a.length)) fsyncDir(parent)
}

// 打包：outDir 下新建 <name>/（默认 memory-export-<时间>），不能和记忆目录互相包含
export function exportArchive(memDir, outDir, { name = '' } = {}) {
  // 写者停在墓碑和正文之间时，文件大小和时间都不会变。只在碰到写者时排队，只读目录也能导出。
  const writing = () => lock.otherWriterActive(memDir)
  if (writing()) withOuterWriteLock(memDir, () => {})
  // 若上次导入正好崩在两次 rename 之间，先自动恢复，别对着一个不存在的目录导出
  const recovery = recoverImport(memDir)
  if (recovery.action === 'in-progress') throw recoveryBusyError()
  if (recoveryNeedsAttention(recovery)) throw manualRecoveryError(recovery)
  if (recovery.warning) console.warn(recovery.warning)
  if (!fs.existsSync(memDir)) throw archiveArgument('--data', 'Memory directory not found: ' + memDir + '（没有找到记忆目录：' + memDir + '）')
  const target = path.resolve(outDir, name || 'memory-export-' + stamp())
  if (inside(target, memDir) || inside(memDir, target)) throw archiveArgument('--out', 'Export directory and memory directory must not be inside each other: ' + target + '（导出目录不能和记忆目录互相包含：' + target + '）')
  const conflict = () => archiveArgument('--out', 'Export directory already exists: ' + target + '（导出目录已存在：' + target + '）')
  if (fs.existsSync(target)) throw conflict()

  // 包的清单叫什么：先按拷之前的文件定一次（要拒绝的话，一个文件都还没拷）；每一轮拷的时候再按那一轮的文件定一次
  const first = collectFiles(memDir)
  let manifestName = manifestNameFor(first)
  // 分大小写的盘上，用户自己的 MEMORY.SQLITE-WAL 这类文件和库的旁文件是两个文件；拷到不分大小写的盘上就成了同一个，
  // SQLite 会把它当旁文件处理掉（或者当成库的一部分读坏）。磁盘上不是同一个条目的，拒绝导出，说清是哪个文件（0.38 复核实测）。
  if (first.some((f) => f.name === DB_FILE)) {
    const sqliteNames = new Set([DB_FILE, ...SQLITE_SIDE_FILES])
    const clash = first.filter((f) => !f.name.includes('/') && !sqliteNames.has(f.name) && sqliteNames.has(f.name.toLowerCase()) && !sameEntry(memDir, f.name, f.name.toLowerCase()))
    if (clash.length) {
      const names = clash.map((f) => f.name).join(', ')
      throw new Error('These files differ from the SQLite files only in letter case: ' + names + '. On a case-insensitive disk they would be taken as part of ' + DB_FILE + ' and lost. Rename or move them, then export again.（这些文件和 ' + DB_FILE + ' 自己的文件只差大小写：' + names + '。拷到不分大小写的盘上会被当成库的一部分、被删掉或读坏；先把它们改名或挪走再备份）')
    }
  }

  // 尽量拷出一个前后对得上的快照：文件是一个一个拷的，拷的时候有人在写，就可能拷到前后对不上的组合
  // （经历是撤回前的、墓碑是撤回后的；库和 -wal 不是同一时刻的）。所以拷之前、拷之后各看一遍每个文件的
  // 大小和修改时间，对不上（或者拷的时候有文件不见了）就整个重来；重试几次还在变就报错，让人先停掉写入。
  // 两次取样之间还要核对写锁，挡住跨过取样边界的写入。不走这把锁的外部写者仍要先停。
  // 库：用 VACUUM INTO 在一个读事务里打出一份一致的单文件，不再分别拷 -wal / -shm。条件见 vacuumable()；
  // 不满足（拿不到 node:sqlite、库打不开、0 字节、是链接……）时原样拷库文件和旁文件，坏掉的库也把原字节留下来。
  let useVacuum = sqliteAvailable() && vacuumable(memDir, first)
  let manifestFiles = []
  let bytes = 0
  let done = false
  const cleanTarget = (cause) => {
    if (!removeArtifact(target, true)) return
    const error = cause || new Error('无法重新导出。Cannot retry export.')
    error.leftovers = [target]
    error.archiveStatus = '半包未清理，请另选目录。Incomplete export remains. Use another folder: ' + target
    error.message += ' ' + error.archiveStatus
    throw error
  }
  for (let attempt = 1; attempt <= EXPORT_ATTEMPTS && !done; attempt += 1) {
    if (attempt > 1) {
      cleanTarget()
      sleepBlocking(200 * attempt)
    }
    fs.mkdirSync(path.dirname(target), { recursive: true })
    // 每一轮都要独占新目录，抢不到就退出，不能清理别人的包。
    try { fs.mkdirSync(target) } catch (error) {
      if (error.code === 'EEXIST') throw conflict()
      throw error
    }
    manifestFiles = []
    bytes = 0
    // 先开库并读一下：有中断事务留下的回滚日志时，SQLite 在这一步把库恢复原样（之后才取「拷之前」）
    let db = null
    if (useVacuum) {
      try {
        db = openDatabase(memDir)
        if (db) db.prepare('SELECT count(*) AS n FROM sqlite_master').get()
      } catch {
        if (db) { try { db.close() } catch { } }
        db = null
        useVacuum = false
      }
    }
    try {
      const before = fileStates(memDir)
      if (writing()) {
        withOuterWriteLock(memDir, () => {})
        continue
      }
      const add = (name, content) => {
        manifestFiles.push({ name, bytes: content.length, sha256: sha256(content) })
        bytes += content.length
      }
      const copy = (f) => {
        const content = readWhole(f.abs)
        const dest = path.join(target, f.name)
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        fs.writeFileSync(dest, content)
        add(f.name, content)
      }
      const all = collectFiles(memDir)
      // 拷的时候才冒出来（或才没了）的 manifest.json 也要算上，不然它会被包的清单覆盖
      manifestName = manifestNameFor(all)
      // 不分大小写的盘上，MEMORY.SQLITE-WAL 和 memory.sqlite-wal 是同一个文件：VACUUM 已经把它的内容收进库里了，
      // 单独拷进包会被目标目录里新建的库当成自己的旁文件处理掉，清单里就多出一个包里没有的文件（第四轮复核实测）。
      // 只认磁盘上确实是同一个条目的；分大小写的盘上那是用户自己的另一个文件，照常拷。
      const isDbFile = (f) => f.name === DB_FILE || SQLITE_SIDE_FILES.has(f.name)
        || (!f.name.includes('/') && SQLITE_SIDE_FILES.has(f.name.toLowerCase()) && sameEntry(memDir, f.name, f.name.toLowerCase()))
      for (const f of all) if (!(db && isDbFile(f))) copy(f)
      if (db) {
        const dest = path.join(target, DB_FILE)
        let vacuumed = false
        // 目标上已经有同名文件（不分大小写的盘上，大小写不同的同一个名字已经按原样拷过来了）：不碰它，库也按原样拷
        if (!fs.existsSync(dest)) {
          try {
            db.prepare('VACUUM INTO ?').run(dest)
            vacuumed = true
          } catch {
            // 只删这一次 VACUUM 自己写出来的半成品
            try { fs.rmSync(dest, { force: true }) } catch { }
          }
        }
        if (vacuumed) add(DB_FILE, fs.readFileSync(dest))
        else for (const f of all) if (isDbFile(f)) copy(f)
      }
      done = !writing() && sameStates(before, fileStates(memDir))
    } catch (error) {
      // 拷的时候有文件不见了（被改名、被删）：也是「目录在变」，重来；别的错照原样抛，半成品清掉
      if (!(error && error.code === 'ENOENT')) {
        if (db) { try { db.close() } catch { } }
        db = null
        cleanTarget(error)
        throw error
      }
      done = false
    } finally {
      if (db) { try { db.close() } catch { } }
    }
  }
  if (!done) {
    cleanTarget()
    throw new Error('The memory directory kept changing while it was being copied (' + EXPORT_ATTEMPTS + ' attempts). Stop the processes that write to it, then try again.（记忆目录在备份期间一直在变（试了 ' + EXPORT_ATTEMPTS + ' 次），先停掉正在写它的进程再备份）')
  }
  manifestFiles.sort((a, b) => a.name.localeCompare(b.name))
  // 条数按打进包里的那一份数，和包的内容一致
  const buildManifest = () => ({
    format: FORMAT,
    version: 2,
    exportedAt: new Date().toISOString(),
    files: manifestFiles,
    counts: {
      experiences: loadAll(target, { allowSealCorrupt: true, includeSealed: true, reason: 'backup:count' }).length,
      diaries: countLines(path.join(target, 'autobiography.jsonl')),
      laterEvents: countLines(path.join(target, 'later-events.jsonl')),
      recallEvents: countLines(path.join(target, 'recall-events.jsonl')),
      unfinishedEvents: countLines(path.join(target, 'unfinished-events.jsonl')),
      sealEvents: countLines(path.join(target, 'seal-events.jsonl')),
      linkEvents: countLines(path.join(target, 'link-events.jsonl')),
      chapterEvents: countLines(path.join(target, 'chapter-events.jsonl')),
      unsaidEvents: countLines(path.join(target, 'unsaid-events.jsonl'))
    }
  })
  let manifest
  try { manifest = buildManifest() } catch (error) {
    cleanTarget(error)
    throw error
  }
  try {
    syncFiles(target, manifestFiles.map(f => f.name))
    fs.writeFileSync(path.join(target, manifestName), manifestText(manifest), 'utf8')
    syncFiles(target, [manifestName])
    fsyncDir(path.dirname(target))
  } catch (cause) {
    const error = new Error('导出未能落盘，保留旧备份。检查可用空间和写权限后重试。（Export could not be saved. Older backups were kept. Check disk space and permissions, then retry.）', { cause })
    cleanTarget(error)
    throw error
  }
  return { ok: true, dir: target, files: manifestFiles.length, bytes, counts: manifest.counts }
}

const some = (names, sep) => names.slice(0, 5).join(sep) + (names.length > 5 ? ' …' : '')

// 清单动过、列着的文件一个没坏：数据多半都在，只是说不准清单里少没少列。报错和导入的回执共用这两句
const DOUBT = {
  zh: (n, extra) => '清单动过，列着的 ' + n + ' 个文件都没坏；清单里会不会少列了几个，没法保证。' + (extra.length ? '包里有 ' + extra.length + ' 个文件清单没列：' + some(extra, '、') + '。' : ''),
  en: (n, extra) => 'The files it lists (' + n + ') are all intact; whether it should list more cannot be verified.' + (extra.length ? ' ' + extra.length + ' file(s) in the package are not in the manifest: ' + some(extra, ', ') + '.' : '')
}

// 清单动过、又没列这三个文件里哪一个的，写明了 force 也不收：照它导进来会怎样
const MUST_LIST = {
  [RECORDS_FILE]: ['一条经历都没有', 'not one experience would come in'],
  'tombstones.jsonl': ['撤回过的经历会重新看得见', 'withdrawn experiences would be readable again'],
  'seal-events.jsonl': ['封存的经历会重新看得见', 'sealed experiences would be readable again']
}

// 校验导出包：清单读得出、格式对、和自己的校验值对得上，每个文件都在且 SHA-256 一致；不对就抛错，说清是哪一个。
// 清单平常是 manifest.json；记忆目录里原有 manifest.json 的包，清单是 whale-memory-export.json（见 findManifest）
// 只有清单自己对不上、列着的文件都没坏时（打包时间坏了一个字、用编辑器存过），抛出的错误带 code ARCHIVE_MANIFEST_MISMATCH、
// 那份清单和包里没列的文件：恢复演练照着它接着核，导入要人写明 force 才收。
export function verifyArchive(fromDir) {
  const src = path.resolve(fromDir)
  const { name: manifestName, manifest, raw } = findManifest(src)
  const edited = ownSumMatches(raw, manifest) === false
  let problem = null
  let extra = []
  try { verifyListed(src, manifest); extra = unlistedFiles(src, manifestName, manifest) } catch (error) { problem = error }
  // 反过来也核：包里实际有、清单里却没有的文件（清单被改过、或者有人往包里放了东西）。
  // 导入只按清单拷，这些文件会被悄悄丢掉；所以宁可校验不通过，也不放过。
  // 清单自己动过的，点出名来让人定；没列的里面有那三个的，还是不通过。
  // 漏列的两本账可能来自不分大小写的盘。只在判定风险时折叠，报错仍用原名。
  const vital = Object.keys(MUST_LIST).flatMap(key =>
    extra.filter(name => name === key || (key !== RECORDS_FILE && name.toLowerCase() === key)))
  if (extra.length && (!edited || vital.length)) {
    problem = new Error('Files in the export that are not in ' + manifestName + ': ' + some(extra, ', ') + vital.map((name) => '. Without ' + name + ', ' + MUST_LIST[name.toLowerCase()][1]).join('')
      + '（导出目录里有 ' + extra.length + ' 个文件不在清单里：' + some(extra, '、') + '。导入只按清单拷，它们会被丢掉' + vital.map((name) => '；没有 ' + name + '，' + MUST_LIST[name.toLowerCase()][0]).join('') + '）')
  }
  if (!edited) {
    if (problem) throw problem
    return manifest
  }
  // 清单坏了，按它对出来的毛病就不一定是文件的毛病：先说清单，再把对出来的话带上
  const why = 'Checksum mismatch: ' + manifestName + '. This is the package manifest, and it was damaged or edited after the backup was made.（文件校验不通过：' + manifestName + '。它是备份包的清单，打好以后坏了，或者被改过）'
  if (problem) throw new Error(why + ' ' + String(problem.message || problem))
  const n = manifest.files.length
  throw Object.assign(new Error(why + ' ' + DOUBT.en(n, extra) + '（' + DOUBT.zh(n, extra) + '）'),
    { code: 'ARCHIVE_MANIFEST_MISMATCH', publicMessage: true, manifest, manifestName, unlisted: extra })
}

function verifyListed(src, manifest) {
  for (const f of manifest.files) {
    const n = String(f.name || '')
    const abs = safeJoin(src, n)
    if (!fs.existsSync(abs)) throw new Error('File missing from export: ' + n + '（导出缺少文件：' + n + '）')
    if (!inside(abs, src)) throw new Error('File link escapes export directory: ' + n + '（文件链接越出导出目录）')
    const buf = fs.readFileSync(abs)
    if (sha256(buf) !== f.sha256) throw new Error('Checksum mismatch: ' + n + '（文件校验不通过：' + n + '）')
    if (buf.length !== f.bytes) throw new Error('File size mismatch: ' + n + '（文件大小校验不通过）')
  }
}

// 包里实际有、清单里却没有的文件。
// 按原名逐项对账，不折叠大小写：不同的磁盘文件（比如 K.txt 和开尔文符号 K.txt）不能被当成同一个
function unlistedFiles(src, manifestName, manifest) {
  const listed = new Set(manifest.files.map((f) => String(f.name || '')))
  const extra = []
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const next = rel ? rel + '/' + e.name : e.name
      if (!rel && e.name === manifestName) continue
      if (e.isDirectory() && !e.isSymbolicLink()) { walk(path.join(dir, e.name), next); continue }
      if (!listed.has(next)) extra.push(next)
    }
  }
  walk(src, '')
  return extra
}

// 剔前剔后的可见性核对用：JSONL 这一侧的经历行、五类事件行和封存日志
function jsonlVisibilityInputs(dir) {
  const recFile = path.join(dir, 'self-experience.jsonl')
  const records = fs.existsSync(recFile) ? readEntries(recFile).map((e) => e.row) : []
  const lines = []
  for (const spec of EVENT_OWNERS) {
    const file = path.join(dir, spec.name)
    if (!fs.existsSync(file)) continue
    for (const e of readEntries(file)) lines.push({ group: spec.name, text: e.text, row: e.row, keys: ownersOf(e.row, spec.keys) })
  }
  return { records, lines, seals: sealEvents.readAll(dir).rows }
}

function storeVisibilityInputs(dir) {
  const { events, seals } = readStoreEventLines(dir)
  return { records: (readStoreEntries(dir) || []).map((e) => e.row), lines: events, seals }
}

// 同名的是个目录，就当没有这份日志，和打包时一样
const lines = (dir, name) => fs.statSync(path.join(dir, name), { throwIfNoEntry: false })?.isFile() ? readEntries(path.join(dir, name)) : []

function importVisibility(dir) {
  return sealState(buildIdentityTable(lines(dir, RECORDS_FILE).map(e => e.row), tombstones.readAll(dir).rows), sealEvents.lastActionsByExp(dir))
}

// 预检时不能在任一目录生成 SQLite 旁文件。immutable 看不到尚未合入的日志，有日志就不能据此放行。
function importIdentities(dir, seals) {
  const records = new Map()
  const add = (row) => {
    const one = classifyRow(row)
    if (!one.ok) throw new Error()
    records.set(one.cur, one)
  }
  for (const name of [RECORDS_FILE, DB_FILE, 'tombstones.jsonl', 'seal-events.jsonl']) {
    const file = path.join(dir, name)
    if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() && (!seals || !fs.existsSync(file))) throw new Error()
  }
  const file = path.join(dir, DB_FILE)
  if (fs.statSync(file, { throwIfNoEntry: false })) {
    if (['-wal', '-journal'].some((suffix) => fs.statSync(file + suffix, { throwIfNoEntry: false })?.size)) throw new Error()
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
    const db = new DatabaseSync(pathToFileURL(file).href + '?immutable=1', { readOnly: true })
    try {
      for (const row of db.prepare('SELECT json FROM records').all()) add(JSON.parse(row.json))
      if (seals) {
        const log = db.prepare("SELECT json FROM events WHERE kind = 'seal' ORDER BY seq").all()
        if (!log.every((r, i) => JSON.stringify(JSON.parse(r.json)) === JSON.stringify(seals.rows[i]))) throw new Error()
      }
    } finally { db.close() }
  }
  const recordsFile = path.join(dir, RECORDS_FILE)
  if (fs.statSync(recordsFile, { throwIfNoEntry: false })) {
    for (const entry of readEntries(recordsFile)) add(entry.row)
  }
  return records
}

function checkOtherHome(src, target) {
  let withdrawn = 0, sealed = 0
  const refuse = (message) => Object.assign(new Error(message
    + ' 请恢复到原库，或加 --allow-restoring-withdrawn-or-sealed true 允许这些经历重新可见。'
    + ' Restore to the original library or use --allow-restoring-withdrawn-or-sealed true to allow these experiences to reappear.'), { code: 'IMPORT_OTHER_HOME', publicMessage: true })
  try {
    const other = otherImportLibrary(target)
    if (!other) return
    const marks = tombstones.readAll(other)
    if (marks.bad) throw new Error()
    const seals = sealEvents.readAll(other)
    const actions = sealEvents.lastActions(seals, { strict: true })
    const live = importIdentities(other, seals)
    if (!marks.rows.length && !actions.size && ![...live.values()].some((row) => row.inline)) return
    const incoming = importIdentities(src)
    const state = sealState(buildIdentityTable([...live.values()], marks.rows), actions)
    // 已经撤回的行通常不在现库里了。包里的行内封存不算另一库的决定。
    const table = buildIdentityTable([...incoming.values()].map((row) => ({ ...row, inline: false })), marks.rows)
    const fallback = sealState(table, actions)
    for (const [id, row] of fallback.byCur) {
      if (row.retired) withdrawn++
      else if ((state.byCur.get(id) ?? row).isHidden) sealed++
    }
  } catch {
    throw refuse('无法核对另一默认库的撤回和封存，已停止导入。Cannot check withdrawals and seals in the other default library. Import stopped.')
  }
  if (withdrawn || sealed) throw refuse('备份中的经历在另一默认库已撤回 ' + withdrawn + ' 条、当前封存 ' + sealed + ' 条，已停止导入。'
    + ' In the other default library: ' + withdrawn + ' withdrawn, ' + sealed + ' sealed. Import stopped.')
}

// JSON 对象的键顺序无关，数组顺序和同一行出现的次数都算。坏行保留原文，坏字节不能用 � 比。
function lineKey({ row, text, bytes }) {
  if (bytes && !isUtf8(bytes)) return 'bytes:' + bytes.toString('latin1').replace(/\r?\n$/, '')
  if (row === null && text.trim() !== 'null') return 'bad:' + text.replace(/\r$/, '')
  // 合法 JSON 中，字符串外每个冒号对应一个键。重复键（包括转义写法）解析后会少一个。
  let keys = 0
  for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|:|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
    if (token === ':') { keys++; continue }
    if (token[0] !== '"' && (/[eE]/.test(token) || token.replace(/[-.]/g, '').replace(/^0+/, '').length > 15)) return 'raw:' + text.replace(/\r$/, '')
  }
  const normalized = JSON.stringify(row, (_, v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v
    const names = Object.keys(v).sort()
    keys -= names.length
    return Object.fromEntries(names.map(k => [k, v[k]]))
  })
  return keys ? 'raw:' + text.replace(/\r$/, '') : normalized
}

const recordFiles = Object.keys(KNOWN_FILES).filter(name => name.endsWith('.jsonl') && ['memory', 'record'].includes(KNOWN_FILES[name].category))
const storeFiles = [DB_FILE, DB_FILE + '-wal', DB_FILE + '-journal']

function recordDay(row) {
  for (const value of [row?.day, row?.at, row?.date]) {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d(?:T(?:[01]\d|2[0-3]):\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?)?$/.test(value)) continue
    const day = value.slice(0, 10)
    if (Number.isFinite(Date.parse(value)) && new Date(day).toJSON()?.startsWith(day)) return day
  }
  return Number.isFinite(row?.ts) && new Date(row.ts).toJSON()?.slice(0, 10)
}

// 先抵掉两个容器的共同份数，剩下的才是库里独有的行。
function subtract(counts, key) {
  const n = counts.get(key)
  if (n === 1) counts.delete(key)
  else if (n) counts.set(key, n - 1)
  return n
}

function onlyInCurrent(current, stage, purgedKeys, copy) {
  const files = lines(current, RECORDS_FILE), store = copy ? readStoreEntries(copy) : []
  const events = new Map()
  let count = 0, newest = '', containsBackup = true
  const missing = row => {
    count++
    const day = recordDay(row)
    if (day && day > newest) newest = day
  }
  if (copy) {
    const db = openDatabase(copy, { readOnly: true })
    try {
      for (const { kind, raw } of db.prepare('SELECT kind, CAST(json AS BLOB) AS raw FROM events ORDER BY seq').all()) {
        const bytes = Buffer.from(raw), text = bytes.toString()
        const name = EVENT_KINDS[kind]?.file
        let row = null
        try { row = JSON.parse(text) } catch { }
        if (!name) { missing(row); continue } // 未知类型没有对应的 JSONL，每一行都算
        if (!events.has(name)) events.set(name, [])
        events.get(name).push({ row, text, bytes })
      }
    } finally { db.close() }
  }
  const records = [], eventKeys = new Set()
  const marks = tombstones.readAll(stage).rows
  const plan = marks.length && planJoint([{ name: 'live', entries: files }, { name: 'db', entries: store }], marks)
  // 现库正文可能已删，只有包里还认得事件上的旧 id。
  const keys = new Set([...purgedKeys, ...(plan ? plan.eventKeys : [])])
  const everWithdrawn = new Set([...keys, ...tombKeys(marks)])
  if (plan) for (const id of plan.claimed) {
    keys.delete(id)
    everWithdrawn.delete(id)
    plan.withdrawn.delete(id)
  }
  for (const name of recordFiles) {
    const remaining = new Map()
    const owner = EVENT_OWNERS.find(spec => spec.name === name)
    for (const entry of lines(stage, name)) {
      if (owner) for (const key of ownersOf(entry.row, owner.keys)) eventKeys.add(key)
      const key = lineKey(entry)
      remaining.set(key, (remaining.get(key) || 0) + 1)
    }
    const spec = plan && (owner || DERIVED_OWNERS.find(s => s.name === name))
    const gone = spec && (spec.valid ? everWithdrawn : keys)
    const shared = new Map()
    const sources = name === RECORDS_FILE ? [files, store] : [lines(current, name), events.get(name) || []]
    for (const [side, entries] of sources.entries()) for (const [i, entry] of entries.entries()) {
      const { row } = entry
      const key = lineKey(entry)
      if (!side && sources[1].length) shared.set(key, (shared.get(key) || 0) + 1)
      if (side && subtract(shared, key)) continue
      if (name === RECORDS_FILE) {
        records.push(row)
        if (plan && row && plan.doomed.get(side ? 'db' : 'live').has(i)) continue
      }
      if (plan && (spec || name === RECORDS_FILE) && tornWithdrawal(entry, spec ? spec.keys : ['id'], plan.withdrawn)) continue
      if (spec && ((spec.valid && !spec.valid(row)) || ownersOf(row, spec.keys).some(id => gone.has(id)))) continue
      if (subtract(remaining, key)) continue
      missing(row)
    }
    if (remaining.size) containsBackup = false
  }
  return { count, newest, containsBackup, records, eventKeys }
}

function wouldLose({ count, newest, containsBackup }) {
  const en = (containsBackup ? 'The current library already has everything in the backup. ' : '')
    + 'Replacing it would lose ' + count + ' record(s), latest date ' + (newest || 'unknown') + '. To look at the backup first, restore it to a new folder with --into <new-data-root>. To replace the current library anyway, add --drop-newer true.'
  const zh = (containsBackup ? '备份里的，现库都有。' : '')
    + '覆盖会少 ' + count + ' 条记录，最近一条' + (newest ? '在 ' + newest : '日期不明') + '。想先看看备份，用 --into <新的数据根> 恢复到新文件夹；确定要换，加 --drop-newer true。'
  return Object.assign(new Error(en + '（' + zh + '）'), { code: 'IMPORT_WOULD_LOSE', count, newest, publicMessage: true })
}

// 两边可能用不同的当前 id。现库只剩账时，也要在备份身份上重放现库的决定。
function keepSeals(current, { records, eventKeys }, stage) {
  const marks = tombstones.readAll(current).rows, actions = sealEvents.lastActionsByExp(current)
  const live = sealState(buildIdentityTable(records, marks), actions)
  const after = importVisibility(stage)
  const incoming = buildIdentityTable(after.table.rows.map(row => ({ ...row, inline: false })), marks)
  const keep = sealState(incoming, actions).hidden
  const unclear = () => new Error('Ambiguous seal owner.（分不清封存属于哪条经历，已停止导入。）')
  for (const [id, row] of actions) if (row.action === 'seal' && (incoming.W_all.has(id) || live.W_all.has(id))) throw unclear()
  for (const id of live.hidden) {
    const keys = [...live.S(id)]
    if (keys.some(key => incoming.W_all.has(key)) || [...live.W(id)].some(key => incoming.resolve(key).cur)) throw unclear()
    const matches = new Set(keys.map(key => incoming.resolve(key).cur).filter(Boolean))
    if (matches.size > 1) throw unclear()
    for (const cur of matches) {
      const owners = [...incoming.get(cur).S].map(key => live.resolve(key))
      if (owners.some(hit => hit.kind === 'ambiguous' || (hit.cur && hit.cur !== id))) throw unclear()
      keep.add(cur)
    }
  }
  // 正文或旧 id 已不在备份里，事件仍可能单独读出。
  const protect = [...eventKeys].filter(id => live.H_all.has(id) && !after.H_all.has(id)
    && (live.H_exist.has(id) || actions.get(id)?.action === 'seal'))
  for (const id of protect) {
    if (live.W_all.has(id) || after.W_all.has(id)) throw unclear()
    if (!keep.has(after.resolve(id).cur)) keep.add(id)
  }
  const seals = [...keep].filter(id => !after.isHidden(id)).map(id => JSON.stringify(sealEvents.buildRow({ id, action: 'seal', note: 'import:keep-current-seal' })))
  if (seals.length) appendLog(sealEvents.eventsFile(stage), seals.join('\n') + '\n')
  if (protect.length) {
    const installed = importVisibility(stage)
    if (protect.some(id => !installed.H_all.has(id))) throw unclear()
  }
  return seals.length
}

// 暂存和目标在同一目录，改的是目录名，里面各文件的版本键不变。只补封存尾巴，逐行核过才签。
// 迁移以后照常写，结案、后记这些默认只进 JSONL，库自然会旧。这样的备份照样恢复，库一个字不改、不签：
// 按文件读不受影响，按库读会报过期。返回签上了没有。
function signDatabase(stage) {
  const { jsonl, store } = assertSealStorage(stage)
  const db = openDatabase(stage)
  try {
    db.exec('BEGIN IMMEDIATE')
    for (const row of jsonl.slice(store.length)) insertEvent(db, 'seal', row)
    try { compareStorage(db, stage) } catch {
      db.exec('ROLLBACK')
      return false
    }
    writeSources(db, sourceVersions(stage))
    db.exec('COMMIT')
  } finally { db.close() }
  readSnapshot(stage)
  return true
}

// 只标注参数，保留库原有错误和存储异常的错误码。
function archiveArgument(archiveOption, message) {
  return Object.assign(new Error(message), { archiveOption })
}

function requireNew(target) {
  if (fs.lstatSync(importJournalPath(target), { throwIfNoEntry: false })) throw new Error('Finish the interrupted import first.（目标旁还有导入日志，请先完成上次恢复。）')
  if (fs.lstatSync(target, { throwIfNoEntry: false })) throw archiveArgument('--into', '--into must not exist, even as an empty folder or link.（--into 路径已存在，空文件夹和断开的联接也不能用。）')
}

// 恢复：先整包校验；目标已有数据时默认拒绝，force 会先把现有目录改名备份
//
// 崩溃窗口（2026-11 修）：rename(target→backup) 之后、rename(stage→target) 之前进程被强杀，
// 以前会只剩一个 pre-import-* 备份、记忆目录整个消失，只能人工认领。现在动手前先原子写
// <memDir>.import-journal.json（fsync），记录 target/backup/stage；同一函数入口以及
// exportArchive 入口都会先调 recoverImport：
// - 崩在两次 rename 之间：把备份改回 target，删除暂存目录，等这次 import 重新来；
// - 崩在装好之后、清日志之前：保留新目录与备份，只清日志；
// - 自动恢复失败时保留日志与产物，报错并指出日志路径（可恢复标识）。
export function importArchive(fromDir, memDir, opts = {}) {
  const fresh = opts.into !== undefined
  if (fresh && !opts.into?.trim()) throw archiveArgument('--into', '--into needs a new folder.（--into 要写新文件夹的路径。）')
  const entry = path.resolve(fresh ? opts.into : memDir)
  const identity = () => {
    if (memDir) checkImportSource(memDir)
    const st = memDir && fs.statSync(memDir, { bigint: true, throwIfNoEntry: false })
    if (st && !st.isDirectory()) throw archiveArgument('--data', 'Not a memory directory.（这不像记忆目录。）')
    return st && st.dev + ':' + st.ino
  }
  const original = fresh && identity()
  if (fresh) requireNew(entry)
  let target = entry
  // rename 会挪走联接本身。锁、日志、暂存和旧副本都得跟着真目录走。
  for (let dir = entry; ; dir = path.dirname(dir)) {
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false })
    if (stat?.isSymbolicLink()) {
      try {
        if (!fs.statSync(dir).isDirectory()) throw new Error()
        if (dir === entry) target = realPath(entry)
      } catch {
        throw new Error('Import target link does not resolve to a directory.（导入目标联接断开或指向的目录不可读，拒绝导入。）')
      }
    }
    if (stat || path.dirname(dir) === dir) break
  }
  if (inside(fromDir, target) || inside(target, fromDir)) throw archiveArgument('--from', 'Import source and target directories must not overlap（导入源与目标目录不能互相包含）')
  if (opts.allowRestoringWithdrawnOrSealed !== true) checkOtherHome(fromDir, entry)
  // 代码审3-应改2：记下这次要新建的上级目录，导入没装上就把它们（仍是空的）删掉，不留新目录。
  // 合并 ③ 后要在拿外锁之前记：外锁是 <父目录>/.<目录名>.write.lock，拿锁时就会把上级目录建出来；
  // 也要在放锁之后删：锁还在时上级目录不是空的。
  const createdParents = []
  for (let dir = path.dirname(target); !fs.existsSync(dir); dir = path.dirname(dir)) {
    createdParents.push(dir)
    if (path.dirname(dir) === dir) break
  }
  try {
    if (fresh) {
      const version = () => {
        if (identity() !== original) throw new Error('Current library disappeared or was replaced.（现库目录已消失或被替换，请核实后重试。）')
        return original && [tombstones, sealEvents].map(log => fileVersion(log.eventsFile(memDir))).join('|')
      }
      for (let attempt = 0; attempt < 2; attempt++) {
        requireNew(target)
        const before = version()
        const live = original && fs.readdirSync(memDir).length ? memDir : null
        if (live && ![...recordFiles, ...storeFiles].some(name => fs.statSync(path.join(live, name), { throwIfNoEntry: false })?.isFile())) {
          const nested = path.join(live, 'plugin-data', 'biomimetic-memory')
          throw archiveArgument('--data', 'Not a memory directory.（这不像记忆目录。）' + (fs.existsSync(nested) ? 'Use / 请填 ' + nested : ''))
        }
        if (original && (inside(entry, memDir) || inside(memDir, entry))) throw archiveArgument('--into', '--into and the current library must not overlap.（新目录与现库不能互相包含。）')
        const changed = () => version() !== before
        // 现库在只读的盘上：旁边建不了锁，不等那三十秒。明说没权限、只读才算；碰巧占着的（EBUSY 之类）照旧去等锁。
        const lockable = () => {
          let probe
          try { probe = fs.mkdtempSync(outerWriteLockPath(memDir) + '.probe-') } catch (error) {
            return !['EROFS', 'EACCES', 'EPERM'].includes(error?.code)
          }
          try { fs.rmdirSync(probe) } catch { /* 空目录，留下也不碍事 */ }
          return true
        }
        // 只在最后核对到改名之间挡住写者。锁在现库旁，现库为空时也要拿。
        const publish = stage => {
          const same = () => { if (changed()) throw new Error('Current library changed.（现库变了。）') }
          const install = () => {
            requireNew(target)
            same()
            fs.renameSync(stage, target)
          }
          if (original && lockable()) return withOuterWriteLock(memDir, install)
          install()
          if (!original) return // 本来就没有现库，新装的这份可能正好在那个位置上
          // 有现库却没锁着装的，装完再核一眼：换了别的账号还能写的，变了就撤下来重做
          try { same() } catch (error) { fs.renameSync(target, stage); throw error }
        }
        try { return stageImport(fromDir, live, target, { ...opts, looked: live || !memDir ? '' : path.resolve(memDir) }, publish) } catch (error) {
          if (!changed()) throw error
        }
      }
      throw new Error('Withdrawals or seals keep changing. Close programs using the current library and retry.（现库的撤回或封存一直在变化，请关掉使用现库的程序再恢复。）')
    }
    const install = () => withOuterWriteLock(target, () => stageImport(fromDir, memDir, target, opts))
    return entry === target ? install() : withOuterWriteLock(entry, install)
  } finally {
    // 装上了的话目标目录就在里面，上级目录不空，不会被删；只删本次新建、现在还是空的，从最深的一层起
    for (const dir of createdParents) {
      try { if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir) } catch { }
    }
  }
}

function stageImport(fromDir, memDir, target, { force = false, allowRestoringWithdrawnOrSealed = false, into, dropNewer, lang, looked }, publish) {
  // 回执里写给人看的话：给了 lang 只出那一种，没给就中英都写
  const say = (zh, en) => lang === 'en' ? en : lang === 'zh' ? zh : zh + ' ' + en
  const fresh = into !== undefined
  const recovery = fresh ? { recovered: false } : recoverImport(target)
  if (recovery.action === 'in-progress') throw recoveryBusyError()
  if (recoveryNeedsAttention(recovery)) throw manualRecoveryError(recovery)
  if (recovery.warning) console.warn(recovery.warning)
  const src = path.resolve(fromDir)
  const exists = !fresh && fs.existsSync(target) && fs.readdirSync(target).length > 0
  const liveDir = fresh ? memDir : target
  const counted = dir => fileStates(dir, [...recordFiles, ...storeFiles].map(name => ({ name, abs: path.join(dir, name) })))
  const before = exists && force && counted(target)
  let manifest
  let doubt = null   // 只有清单自己对不上、列着的文件都没坏：写明了 force 才收，回执里照实说
  try { manifest = verifyArchive(src) } catch (error) {
    if (!error.code) error.archiveOption = '--from'
    if (error.code !== 'ARCHIVE_MANIFEST_MISMATCH') throw error
    if (!force) {
      error.message += ' To import it anyway, run the same command again with --force true' + (error.unlisted.length ? ' (files that are not in the manifest are left out)' : '') + '.'
        + (exists ? ' ' + memDir + ' already has data: it is kept next to it, renamed to *.pre-import-*, not deleted.' : '')
        + '（还要导入，就在同一条命令后面加 --force true' + (error.unlisted.length ? '，清单没列的文件不会带上' : '') + '。'
        + (exists ? '目标目录 ' + memDir + ' 里已经有数据：会先整个改名成 *.pre-import-* 留在旁边，不会删。' : '') + '）'
      throw error
    }
    doubt = error.unlisted
    manifest = error.manifest
  }
  if (exists && !force) throw archiveArgument('--data', 'Target already has data: ' + memDir + '. To overwrite, add --force true (the existing data is backed up first).（目标已有数据：' + memDir + '。确认覆盖请加 --force true（会先备份））')
  // 安装前，现有目录与备份两边都必须能证明封存历史没有分叉。
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const stage = fs.mkdtempSync(target + '.import-stage-')
  let backup = exists && force ? target + '.pre-import-' + stamp() + '-' + crypto.randomUUID() : ''
  let backupMoved = false
  let installed = false
  let removedEmpty = false
  let journalWritten = false
  let learning = false
  try {
    for (const f of manifest.files) {
      const source = safeJoin(src, f.name)
      if (!inside(source, src)) throw new Error('File link escapes export directory: ' + f.name)
      const dest = safeJoin(stage, f.name)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.copyFileSync(source, dest)
      const copied = fs.readFileSync(dest)
      if (copied.length !== f.bytes || sha256(copied) !== f.sha256) {
        throw new Error('Export changed during import: ' + f.name + '（导入期间备份内容发生变化）')
      }
      // 学习账本可改名。只认已拷贝的 SQLite 文件里的建表语句，不另开库。
      if (!learning && f.name !== DB_FILE && copied.subarray(0, 16).toString() === 'SQLite format 3\0') {
        learning = copied.includes('CREATE TABLE learning_v1 (scope TEXT PRIMARY KEY')
      }
    }
    // 只在暂存夹开库，避免在两边原目录生成 WAL 旁文件。空目录演练保留原貌。
    const strict = fresh || exists
    const ledger = (dir, log) => dir && readTextOrNull(log.eventsFile(dir), { log: strict && log, source: dir === stage ? '备份 / backup' : '现库 / current' })
    const liveSealAtMerge = ledger(liveDir, sealEvents)
    const liveTombAtMerge = ledger(liveDir, tombstones)
    const stagedSeal = ledger(stage, sealEvents)
    const stagedTomb = ledger(stage, tombstones)
    if (hasStore(stage, '备份 / backup')) assertImportStorage(stage)
    const copy = liveDir && hasStore(liveDir, '现库 / current') && fs.mkdtempSync(path.join(stage, '.current-'))
    if (copy) assertImportStorage(copy, liveDir)
    if (liveDir) mergeSealHistory(stage, liveSealAtMerge, stagedSeal)
    const visibilityBeforeTombMerge = importVisibility(stage)
    if (liveDir) for (const name of ['tombstones.jsonl', 'audit.jsonl']) {
      const tomb = name === 'tombstones.jsonl'
      // 审计行不要求是有效 UTF-8。用 latin1 逐字节比较和写回，避免把不同的坏字节都当作「�」。
      const encoding = tomb ? 'utf8' : 'latin1'
      const live = tomb ? liveTombAtMerge : readTextOrNull(path.join(liveDir, name), { encoding })
      if (live === null) continue
      const staged = sealLines(tomb ? stagedTomb : readTextOrNull(path.join(stage, name), { encoding }))
      const seen = new Set(staged)
      const merged = staged.concat(sealLines(live).filter(line => !seen.has(line)))
      fs.writeFileSync(path.join(stage, name), merged.join('\n') + (merged.length ? '\n' : ''), encoding)
    }

    const visibilityAfterTombMerge = importVisibility(stage)
    let wouldUnseal = 0
    for (const cur of visibilityBeforeTombMerge.hidden) {
      if (!visibilityAfterTombMerge.hidden.has(cur)) wouldUnseal += 1
    }
    if (wouldUnseal) {
      throw Object.assign(new Error('Import refused: merging the withdrawal records would make ' + wouldUnseal + ' hidden experience(s) visible.（合并墓碑会让 ' + wouldUnseal + ' 条导入经历从看不见变成看得见，拒绝导入。）[IMPORT_WOULD_UNSEAL]'), { code: 'IMPORT_WOULD_UNSEAL', count: wouldUnseal })
    }

    // 但"恢复"不该把撤回过的经历带回来：要求忘掉的东西，不能靠翻出一份旧备份复活。
    // 哪些算撤回过、哪些事件跟着走，和撤回时同一套规则（withdrawal-plan.js）：当前 id 对上才算，
    // 只靠旧 id 对上的要用墓碑里的哈希核对是不是同一行；分不清就拒绝导入，不猜。
    // 封存事件和撤回时一样保留（只有 id、动作和理由）。有墓碑就重写暂存库，清掉空闲页。
    let purgedKeys = []
    let skippedTombstoned = 0
    let skippedOrphanEvents = 0
    const purged = {}
    const removedIds = []
    {
      const tombFile = path.join(stage, 'tombstones.jsonl')
      if (fs.existsSync(tombFile)) {
        // 墓碑用正式的校验器读：有一行坏的，就说不清哪些撤回过——撤回时遇到坏墓碑会拒绝，导入也一样
        const marks = tombstones.readAll(stage)
        if (marks.bad > 0) {
          throw new Error('tombstones.jsonl has ' + marks.bad + ' bad lines (in the export or in the current directory), so it is unclear what was withdrawn. Import refused; fix those lines first.（tombstones.jsonl 有 ' + marks.bad + ' 行无法解析或不合格（在备份里或现有目录里），说不清哪些撤回过，拒绝导入；先修好再导入）')
        }
        if (marks.rows.length) {
          // 库（memory.sqlite）里也有同一批经历。先看它和 JSONL 对不对得上——必须在改 JSONL 之前看，
          // 改完字节数就变了。没法清理库（拿不到 node:sqlite、库坏了、缺表）就拒绝导入。
          let store = null
          if (fs.existsSync(path.join(stage, DB_FILE))) {
            if (!sqliteAvailable()) {
              throw new Error('This export contains ' + DB_FILE + ' and withdrawn experiences must be checked in it, but node:sqlite is not available here (needs Node >= 22.5). Import refused so withdrawn experiences cannot come back; retry with Node 22.5 or later.（备份里有 ' + DB_FILE + '，要核对里面有没有撤回过的经历，但这个 Node 拿不到 node:sqlite（需要 >= 22.5）。为了不让撤回过的经历借备份回来，拒绝导入；换 Node 22.5 以上再导入）')
            }
            try {
              store = eraseReadiness(stage)
            } catch (error) {
              throw new Error('Cannot check ' + DB_FILE + ' in this export for withdrawn experiences: ' + String(error && error.message ? error.message : error) + ' Import refused.（没法核对备份里的 ' + DB_FILE + '，拒绝导入）')
            }
          }
          const refuse = (why) => new Error(why + ' Import refused; nothing was changed.（' + why + '，拒绝导入，没有改动任何东西）')
          // 先把两个容器（JSONL、库）里的经历放在一起算一次归属，一个字节都不改；分得清再动手
          const recFile = path.join(stage, 'self-experience.jsonl')
          const lines = fs.existsSync(recFile) ? readEntries(recFile) : []
          let dbEntries = null
          if (store && store.present) {
            try {
              dbEntries = readStoreEntries(stage)
            } catch (error) {
              throw refuse('备份里的 ' + DB_FILE + ' 没法核对：' + String(error && error.message ? error.message : error))
            }
          }
          const plan = planJoint([{ name: 'jsonl', entries: lines }, ...(dbEntries ? [{ name: 'sqlite', entries: dbEntries }] : [])], marks.rows)
          // 只认能证明的：墓碑的键碰到了备份里的身份、又没按「当前 id + 第一行哈希」证明，就分不清，整次拒绝
          if (plan.uncertain) {
            throw Object.assign(refuse('有 ' + plan.uncertain + ' 条经历碰到了墓碑里的键，分不清是不是撤回过的那一条（当前 id 和第一行哈希证明不了）'), { code: 'IMPORT_TOMBSTONE_UNCERTAIN', count: plan.uncertain })
          }
          if (plan.pkConflicts) throw refuse(DB_FILE + ' 里有 ' + plan.pkConflicts + ' 条记录的主键和内容里的 id 对不上，又牵涉到撤回过的经历')
          const keys = plan.eventKeys
          purgedKeys = keys
          // 代码审3-阻断2：要剔行时，事实文件里有坏行（解析不了或事实模块判不合格）就拒绝：
          // 坏行的 expId 说不清，剔完以后原本 fail closed 的事实读取可能直接放行。
          if (plan.removedIds.size) {
            const factFile = path.join(stage, 'fact-events.jsonl')
            const badFacts = fs.existsSync(factFile) ? readEntries(factFile).filter(e => !tornWithdrawal(e, ['expId'], plan.withdrawn) && !factValid(e.row)).length : 0
            if (badFacts) throw Object.assign(refuse('fact-events.jsonl 有 ' + badFacts + ' 行坏行，归属确认不了，剔掉撤回过的经历之后事实读取会变'), { code: 'IMPORT_FACTS_CORRUPT', count: badFacts })
          }
          // 剔前先记下每个身份、每行事件看不看得见；剔完在剔完的数据上再算一遍（下面）
          const visBefore = visibilityOf(...Object.values(jsonlVisibilityInputs(stage)), marks.rows)
          const storeBefore = dbEntries ? visibilityOf(...Object.values(storeVisibilityInputs(stage)), marks.rows) : null

          // 经历
          const doomedJ = plan.doomed.get('jsonl')
          if (doomedJ.size) {
            writeEntries(recFile, lines.filter((_, i) => !doomedJ.has(i)))
            skippedTombstoned = doomedJ.size
            purged['self-experience.jsonl'] = doomedJ.size
          }
          // 事件：后记、想起、没弄完按 id，联想按两头，事实键按 expId（键是两个容器合起来的）。半行带撤回 id 的一起剔。
          // 夜间整理的建议按 ids，牵涉到墓碑里任何一个键就剔（经历早就不在备份里、只剩建议的也剔），坏行说不清抄了谁，一起剔。
          const everWithdrawn = new Set([...keys, ...tombKeys(marks.rows)])
          for (const spec of [...EVENT_OWNERS, ...DERIVED_OWNERS]) {
            const file = path.join(stage, spec.name)
            if (!fs.existsSync(file)) continue
            const evLines = readEntries(file)
            const gone = spec.valid ? everWithdrawn : keys
            const kept = evLines.filter((e) => !tornWithdrawal(e, spec.keys, plan.withdrawn) && (!spec.valid || spec.valid(e.row)) && !ownersOf(e.row, spec.keys).some((id) => gone.has(id)))
            const removed = evLines.length - kept.length
            if (removed) {
              writeEntries(file, kept)
              skippedOrphanEvents += removed
              purged[spec.name] = removed
            }
          }
          // 库：同一套规则，在一个事务里删，删完重新算一遍，确认真的没了
          if (dbEntries) {
            let res
            try {
              res = purgeStore(stage, dbEntries, plan.doomed.get('sqlite'), keys, { refreshSources: store.fresh, withdrawn: plan.withdrawn })
            } catch (error) {
              throw new Error('Cannot remove withdrawn experiences from ' + DB_FILE + ' in this export: ' + String(error && error.message ? error.message : error) + ' Import refused.（没法从备份里的 ' + DB_FILE + ' 剔掉撤回过的经历，拒绝导入）')
            }
            if (res.records) purged.sqliteRecords = res.records
            if (res.events) purged.sqliteEvents = res.events
            const left = storeLeftovers(stage, plan.removedIds, keys)
            if (left) throw new Error('Withdrawn experiences are still in ' + DB_FILE + ' after cleanup (' + left + ' rows). Import refused.（清理之后 ' + DB_FILE + ' 里还有 ' + left + ' 行属于撤回过的经历，拒绝导入）')
          }
          // 剔完再核一遍：任何身份、任何事件行，剔前看不见、剔后看得见，就拒绝导入（比如共用旧 id 剔掉一条后成了另一条的强旧 id）
          let reappeared = newlyVisible(visBefore, visibilityOf(...Object.values(jsonlVisibilityInputs(stage)), marks.rows))
          if (storeBefore) reappeared += newlyVisible(storeBefore, visibilityOf(...Object.values(storeVisibilityInputs(stage)), marks.rows))
          if (reappeared) {
            throw Object.assign(new Error('Import refused: removing withdrawn experiences would make ' + reappeared + ' hidden experience(s) or event(s) visible.（剔掉撤回过的经历之后，有 ' + reappeared + ' 条经历或事件会从看不见变成看得见，拒绝导入。）[IMPORT_WOULD_UNSEAL]'), { code: 'IMPORT_WOULD_UNSEAL', count: reappeared })
          }
          for (const id of plan.removedIds) removedIds.push(id)
        }
      }
    }
    const extra = exists || (fresh && liveDir) ? onlyInCurrent(liveDir, stage, purgedKeys, copy) : { count: 0 }
    if (exists && extra.count && dropNewer !== true) throw wouldLose(extra)
    const keptSealed = extra.records ? keepSeals(liveDir, extra, stage) : 0
    if (copy) fs.rmSync(copy, { recursive: true })
    const hasDb = fs.existsSync(path.join(stage, DB_FILE))
    const unsigned = (fresh || exists) && hasDb && !signDatabase(stage)
    let fileReadWarning
    if (hasDb) try { checkFileSources(stage) } catch (error) {
      fileReadWarning = error.code === 'STORAGE_SOURCE_DIVERGED'
        ? say('现在按文件也读不了。JSONL 比库里缺 ' + error.missing + ' 条记录或事件。先把整个目录另存一份，再找齐原件。',
          'File reads are blocked too. JSONL is missing ' + error.missing + ' row(s) present in SQLite. Back up the whole directory and recover the originals.')
        : say('按文件读取也未通过核对。请另存整个目录，核对原件和库。', 'File reads also failed verification. Back up the whole directory and check the originals against SQLite.')
    }
    const loaded = loadAll(stage, { allowSealCorrupt: true, includeSealed: true, reason: 'backup:import-check' })

    // 恢复日志一旦指向暂存目录，重启就可能直接装上它。要同步的是合并封存、剔除撤回后的最终内容。
    try {
      syncFiles(stage, collectFiles(stage).map(f => f.name))
    } catch (cause) {
      throw new Error('导入暂存文件未能落盘，原目录未替换。检查可用空间和写权限后重试。（Could not save the staged import. The original directory is unchanged. Check disk space and permissions, then retry.）', { cause })
    }

    // 换名前后都核对，仍不能代替停写（已打开的句柄可能继续写）。
    const checkLive = dir => {
      if (readTextOrNull(tombstones.eventsFile(dir)) !== liveTombAtMerge) {
        throw new Error('Something was withdrawn in the target directory while importing. Import refused; stop all writers and import again.（导入期间目标目录里又有经历被撤回，拒绝导入；先停掉所有写入再导入）')
      }
      if (readTextOrNull(sealEvents.eventsFile(dir)) !== liveSealAtMerge) {
        throw Object.assign(new Error('Import refused: the seal history changed during the import. Nothing was replaced. Stop other writers and retry.（导入期间现有目录的封存日志又变了，拒绝导入，不吞掉这次动作。停写后再试。）[IMPORT_SEAL_LOG_CHANGED]'), { code: 'IMPORT_SEAL_LOG_CHANGED' })
      }
      if (before && !sameStates(before, counted(dir))) throw new Error('Records changed during import.（导入期间现库记录变了，请停写后重试。）')
    }
    if (typeof internals.beforeInstall === 'function') internals.beforeInstall(target, stage)
    if (liveDir) checkLive(liveDir)

    // 动手改目录之前先落盘日志：从这一刻起任何崩溃都能自动找回旧数据
    if (!fresh) {
      writeImportJournal(target, { phase: 'prepared', backup, stage })
      journalWritten = true
    }
    if (exists && force) {
      fs.renameSync(target, backup)
      backupMoved = true
      fsyncDir(path.dirname(target))
      checkLive(backup)
      writeImportJournal(target, { phase: 'backup-moved', backup, stage })
    } else if (!fresh && fs.existsSync(target)) {
      // rmdir only accepts an empty directory; concurrent new data is preserved.
      fs.rmdirSync(target)
      removedEmpty = true
      fsyncDir(path.dirname(target))
    }
    // 回归测试用：旧目录已挪走、新目录还没装上的这段窗口（审23-阻断4）。生产默认 null
    if (typeof internals.beforeRename === 'function') internals.beforeRename(target, stage)
    if (fresh) publish(stage)
    else fs.renameSync(stage, target)
    installed = true
    fsyncDir(path.dirname(target))
    const receipt = {
      ok: true,
      files: manifest.files.length,
      restoreTo: fresh ? target : memDir,
      backup,
      counts: { experiences: loaded.length },
      skippedTombstoned,
      ...(extra.count ? { [fresh ? 'onlyInCurrent' : 'dropped']: extra.count, newest: extra.newest } : {}),
      skippedOrphanEvents,
      purged,
      removedIds,
      recovered: recovery.recovered,
      recoveredFrom: recovery.recovered ? recovery.action : '',
      ...(allowRestoringWithdrawnOrSealed === true ? { allowRestoringWithdrawnOrSealed: true } : {}),
      ...(doubt ? {
        manifestMismatch: true,
        unlisted: doubt,
        warning: say('这一份是在清单对不上的情况下导入的：' + DOUBT.zh(manifest.files.length, doubt) + (doubt.length ? '没列的没有导入。' : '') + '跑一次体检看看条数，再重新打一份备份。',
          'Imported although the package manifest does not match its own checksum. ' + DOUBT.en(manifest.files.length, doubt) + (doubt.length ? ' Those were not imported.' : '') + ' Run the health check, look at the counts, and make a new backup.')
      } : {})
    }
    const warn = (zh, en) => { receipt.warning = (receipt.warning ? receipt.warning + ' ' : '') + say(zh, en) }
    if (fresh || exists) receipt.keptSealed = keptSealed
    if (keptSealed) receipt.note = say(keptSealed + ' 条经历仍按现库封存。', 'Kept ' + keptSealed + ' experience(s) sealed.')
    if (fileReadWarning) {
      receipt.fileReadWarning = fileReadWarning
      receipt.warning = [receipt.warning, fileReadWarning].filter(Boolean).join(' ')
    }
    if (unsigned) {
      receipt.needsResign = true
      if (!fileReadWarning) warn('备份里的 memory.sqlite 和 JSONL 对不上，多半是迁移以后又写过东西。文件都恢复了，按文件读写不受影响；要按 SQLite 读，先把库另存一份，再重新迁移。',
        'memory.sqlite in this backup does not match the JSONL files, most likely because something was written after the migration. All files were restored and the file backend works as usual. To read through SQLite, save a copy of the database, then migrate again.')
    }
    if (learning) warn('学习账本回到备份当天。后来撤回的结果可能重新计数，请再撤回一次。',
      'The learning ledger was restored to its state at backup. Results withdrawn since then may count again. Withdraw them again.')
    if (manifest.files.some(f => /(^|\/)(control-plane\/trust|sched\/slots)\.sqlite$/i.test(f.name))) {
      warn('书桌的授权会回到备份那天，后来撤销过的要再撤一次。已取消的时段也可能重新开放，请再取消。',
        'Desk grants revert to the backup date. Revoke any grants you revoked since then. Cancel any slots that reopened.')
    }
    if (fresh) {
      receipt.into = target
      receipt.note = (receipt.note ? receipt.note + ' ' : '') + say('把你程序里的记忆目录改成这个路径：', 'Point your program’s memory directory here: ') + target
      if (!liveDir) warn((looked ? '没在这里找到现在的库：' + looked + '。' : '') + '备份以后撤回过、封存过什么，这份里不知道，可能又看得见，请自己过一遍。',
        (looked ? 'No current library was found at ' + looked + '. ' : '') + 'Review this copy. Anything withdrawn or sealed after the backup may be visible again.')
      if (extra.count) warn((extra.containsBackup ? '这份里的，现库都有。' : '') + '现库里有 ' + extra.count + ' 条这份里没有，' + (extra.newest ? '最近一条在 ' + extra.newest : '日期不明') + '。换过去就看不到它们了，原来的文件夹别删。',
        (extra.containsBackup ? 'The current library already has everything in this copy. ' : '') + 'This copy lacks ' + extra.count + ' record(s) found in the current library, latest date ' + (extra.newest || 'unknown') + '. Keep the old folder.')
      return receipt
    }
    // 老用法导入空目录仍然只报告过期，供恢复演练检查备份原貌。
    if (!unsigned && fs.existsSync(path.join(target, DB_FILE))) {
      try { readSnapshot(target) } catch (error) {
        if (error.code === 'STORAGE_STALE') {
          receipt.needsResign = true
          if (!fileReadWarning) warn('SQLite 读取会报过期（STORAGE_STALE）。停写后对恢复的记忆目录运行 then-later resign-storage <新的记忆目录> --write，逐行一致才重签。',
            'SQLite reads will report stale data. Stop writers and run then-later resign-storage <new-memory-dir> --write on the restored memory directory. Only matching rows can be re-signed.')
        }
      }
    }
    const cleanup = cleanupImport(target, [], backup, installedStatus, { stage })
    if (cleanup.warning) {
      receipt.leftovers = cleanup.leftovers
      receipt.warning = [receipt.warning, cleanup.warning].filter(Boolean).join(' ')
    }
    return receipt
  } catch (error) {
    const paths = importPaths(target, stage, backup)
    let status = installed ? installedStatus : '未安装，目标未替换。Target not replaced.'
    // 只要还没装好新目录，就把旧目录滚回去。日志第二次写盘失败也走这里，
    // 不能因为“日志没写成功”就把已经移到备份里的旧目录留在外面。
    if (!installed && backupMoved) {
      try {
        fs.renameSync(backup, target)
        status = restoredStatus
        fsyncDir(path.dirname(target))
      } catch (rollbackError) {
        // 回滚也失败：保留日志和暂存目录，下一次 recoverImport 还能把备份装回去
        throw new Error('导入失败，旧库未换回。Import failed and restoring the backup also failed.'
          + paths + ' ' + error.message + ' / ' + rollbackError.message, { cause: error })
      }
    }
    if (!installed && removedEmpty) {
      throw new Error('尚未装好，保留暂存和日志供恢复。Staged copy kept for automatic recovery.'
        + paths + ' ' + error.message, { cause: error })
    }
    const cleanup = cleanupImport(target, installed ? [] : [stage], backup, status, { journal: journalWritten, stage })
    if (cleanup.leftovers) error.leftovers = cleanup.leftovers
    error.archiveStatus = cleanup.warning || status + paths
    error.message += ' ' + error.archiveStatus
    throw error
  }
}

// 并发回归测试只在这里制造一次真实写入；生产默认 null。
export const internals = { beforeInstall: null, beforeRename: null }
