// 「这件没弄完的事」后来怎么样了：想通 / 先放下 / 再接着想
// 一行一个 { id, at, day, choice, note? }，只追加；不改 then.unfinished，也不冒充后记
import { clipText } from './text-boundary.js'
import fs from 'node:fs'
import { readLogText } from './jsonl-stream.js'
import path from 'node:path'
import { appendLog, syncLog } from './append-line.js'
import { withFileLock, withWriteLock } from './file-lock.js'
import { before } from './as-of.js'
import { readView, sealedSwitch, dropMarked } from './visibility.js'
import { isExperienceKey } from './identity.js'
import { inputError } from './write-receipt.js'

const FILE = 'unfinished-events.jsonl'
export const CHOICES = new Set(['done', 'shelved', 'reopen'])

export function eventsFile(memDir) {
  return path.join(memDir, FILE)
}

function makeRow({ id, choice, note }) {
  const now = new Date()
  return {
    id: String(id),
    at: now.toISOString(),
    day: now.toLocaleDateString('sv-SE'),
    choice,
    note: clipText(String(note || ''), 200)
  }
}

// 调用前必须已经持有锁；append 和 decide 共用这一层，避免同一次选择被锁外读到两次
function appendUnlocked(memDir, row) {
  appendLog(eventsFile(memDir), JSON.stringify(row) + '\n')
  return row
}

export function append(memDir, { id, choice, note = '' } = {}, opts = {}) {
  if (!isExperienceKey(id)) throw Object.assign(new Error('id must be a valid experience key（id 必须是合法经历键）'), { code: 'INVALID_EXPERIENCE_KEY' })
  if (!CHOICES.has(choice)) throw inputError('choice must be done / shelved / reopen（choice 只能是 done / shelved / reopen）')
  const row = makeRow({ id, choice, note })
  fs.mkdirSync(memDir, { recursive: true })
  return withFileLock(eventsFile(memDir) + '.lock', () => appendUnlocked(memDir, row), opts)
}

// 在同一个锁里「重读最近状态 → 判断 → 追加」：
// 两个进程同时提交同一选择，第二个会看到第一个的结果并返回 noop，不会写出第二条。
// 选择没变、备注是新的，照常追加：先结了案、过后才补一句「取消了」，回执说写好了就得真写下
function decideWithKeys(memDir, { id, keys = [id], choice, note = '' } = {}, opts = {}) {
  if (!isExperienceKey(id)) throw Object.assign(new Error('id must be a valid experience key'), { code: 'INVALID_EXPERIENCE_KEY' })
  if (!CHOICES.has(choice)) throw inputError('choice must be done / shelved / reopen（choice 只能是 done / shelved / reopen）')
  const own = new Set(keys)
  // 审23-阻断4：先拿目录写锁（外锁 → 建目录 → 内锁；在业务写里调用时是重入），再拿事件文件自己的锁
  return withWriteLock(memDir, () => withFileLock(eventsFile(memDir) + '.lock', () => {
    const rows = readRaw(memDir).rows.filter((r) => own.has(r.id))
    const last = rows[rows.length - 1] || null
    const row = makeRow({ id, choice, note })
    if (last && last.choice === choice && (!row.note.trim() || row.note === last.note)) {
      syncLog(eventsFile(memDir))
      return { row: last, noop: true }
    }
    if (choice === 'reopen' && !last) return { row: null, noop: true }
    return { row: appendUnlocked(memDir, row), noop: false }
  }, opts), { ...opts, create: true })
}

export function decide(memDir, { id, choice, note = '' } = {}, opts = {}) {
  const res = decideWithKeys(memDir, { id, choice, note }, opts)
  if (res.noop) return { ok: true, noop: true, choice }
  return { ok: true, noop: false, id: res.row.id, at: res.row.at, choice, note }
}

// 默认视图（0.43 起）：属于现在封存着的经历的事件不出现；封存日志有坏行时抛 SEAL_EVENTS_CORRUPT。
// 备份、计坏行、迁移这类要看全量的：{ includeSealed: true, reason: '…' }
export function readAll(memDir, opts = {}) {
  return readView(memDir, () => readRaw(memDir), { ...opts, kind: 'eventLog' })
}

function readRaw(memDir) {
  let raw = ''
  try {
    raw = readLogText(eventsFile(memDir))
  } catch (error) {
    // 只有"还没有这个文件"能当空；权限、是目录、坏盘必须报出来，不能当成 0 条。
    if (error && error.code === 'ENOENT') return { rows: [], bad: 0 }
    const wrapped = new Error('事件日志读不出来：unfinished-events.jsonl：' + String(error && error.message ? error.message : error))
    wrapped.code = 'EVENTS_UNREADABLE'
    wrapped.cause = error
    throw wrapped
  }
  const rows = []
  let bad = 0
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const r = JSON.parse(line)
      if (isValid(r)) rows.push(r)
      else bad += 1
    } catch { bad += 1 }
  }
  return { rows, bad }
}

// 一行算不算合格的「没弄完」事件。文件和 SQLite 两个容器用同一条判据，坏行的口径才一致
export function isValid(r) {
  return Boolean(r && isExperienceKey(r.id) && CHOICES.has(r.choice))
}

// 一件事的几笔选择（按先后）合成它现在的样子。选择没变、只补了一句备注的，history 里不另算一次。
// earlier：最近一次又拾起来以后、最后一笔以前，写过备注的几笔。随手一句「好了」，不能让前一笔「改到三月」不见；没有就没有这一栏
function stateOf(events) {
  const last = events.at(-1)
  if (!last) return null
  const earlier = events.slice(events.findLastIndex((e) => e.choice === 'reopen') + 1, -1)
    .filter((e) => typeof e.note === 'string' && e.note.trim()).map(({ at, day, choice, note }) => ({ at, day, choice, note }))
  const history = events.map((e) => e.choice).filter((choice, i, all) => choice !== all[i - 1])
  return { at: last.at, day: last.day, choice: last.choice, note: last.note || '', history, ...(earlier.length ? { earlier } : {}) }
}

// 每个经历 id 的最新状态，附带完整的选择历史（渲染"中间放下过"要用）
// until：按这一刻之前（含）的选择重放，「翻回那天的自己」用
// 默认视图同 readAll：封存着的经历不在表里
export function latestByExp(memDir, { until = null, includeSealed = false, reason } = {}) {
  return readView(memDir, () => latestRows(readRaw(memDir).rows, { until, includeSealed: true }), { includeSealed, reason, kind: 'eventMap' })
}

// 同上，但输入是已经读出来的行（不碰文件）：SQLite 后端走这里。
// 输入应来自默认视图；带 sealed 标记的行直接丢掉（includeSealed: true 时不丢）
export function latestRows(rows, { until = null, includeSealed } = {}) {
  const keepSealed = sealedSwitch(includeSealed)
  const map = new Map()
  for (const r of (keepSealed ? rows : dropMarked(rows))) {
    if (!before(r, until)) continue
    const events = map.get(r.id)
    if (events) events.push(r)
    else map.set(r.id, [r])
  }
  return new Map([...map].map(([id, events]) => [id, { id, ...stateOf(events) }]))
}

export function countByExp(memDir, opts = {}) {
  const { rows } = readAll(memDir, opts)
  const map = new Map()
  for (const r of rows) map.set(r.id, (map.get(r.id) || 0) + 1)
  return map
}
export const internals = { FILE, decide: decideWithKeys, stateOf }
