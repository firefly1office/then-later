// 一键备份：把她整个记忆目录打成一个带 manifest 与 SHA-256 的备份包，打完立刻自检
// 实现在包里（then-later/ops/backup）；仓库里的 tools/backup.mjs 是薄包装。
// 用法：then-later backup --data <数据根目录> --out <备份目录> [--keep 7]
//       node tools/backup.mjs --data <数据根目录> --out <备份目录> [--keep 7]
//   - 数据根目录 = 下面有 plugin-data/ 的那一层
//   - 备份目录不能放在数据根里面（否则备份会被当成她的数据一起导出、一起 purge）
//   - --keep N：只保留最近 N 份；只会清理本工具自己建的 memory-backup-* 目录，别的东西一律不碰
//   - --keep 0：一份都不删，全部留着（"万一她哪天想翻翻"）。磁盘会一直涨，自己留意空间
//     旧备份只按目录名列在 kept 里，不校验。要核对某一份，跑 restore-check --from <备份包目录>
//   - 轮换只删「新的这份顶得上」的旧备份：旧的里面每一条经历，新的里要么正文相同，要么撤回记录和原行对得上。
//     缺了哪条经历、撤回记录或事件，封存对不上，或者读不出来核不了，那一份就留着，回执带 warning（主文件可能丢过，旧的里面可能有最后一份好的）
//   - 打完再逐行看一遍：有打包之前就坏了的地方、文件末尾断了半行，照样算打好了，但说出是哪个文件、第几行，这一轮一份旧的都不删
// 不改记忆目录里的数据内容（有 memory.sqlite 时，SQLite 打开库读一遍、关库可能合并 -wal、按回滚日志恢复，内容不变）
import fs from 'node:fs'
import path from 'node:path'
import { isConflictCopy } from '../storage-files.js'
import * as archive from '../archive.js'
import * as tombstones from '../tombstones.js'
import { buildIdentityTable, classifyRow, sealState } from '../identity.js'
import { internals as expInternals } from '../self-experience.js'
import * as sealEvents from '../seal-events.js'
import * as facts from '../fact-key.js'
import { internals as unsaid } from '../unsaid.js'
import { internals as imagined } from '../imagined.js'
import { assertSealStorage, clearSealStorageCache } from '../seal-storage.js'
import { readLines } from '../jsonl-stream.js'
import { lineHash, ownersOf, tombKeys, withdrawnCurs } from '../withdrawal-plan.js'
import { damageIn, readableInPlace } from './damage.js'
import { eventsWithoutRecords, hasLines } from './inventory.js'
import { languageArgs } from './language.js'
import { cliLang, cliMessage } from '../cli-language.js'
import { parseFlags } from './flags.js'
import { envDataDir } from '../env.js'
import { RECORDS_FILE, DB_FILE, EVENT_KINDS, STORE_EVENT_OWNERS, openDatabase } from '../sqlite-store.js'

const PREFIX = 'memory-backup-'
// 这里生成的名字：PREFIX + new Date().toISOString() 把 : 和 . 换成 -，例如 memory-backup-2026-12-07T15-24-21-561Z
const OURS = /^memory-backup-[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}-[0-9]{2}-[0-9]{2}-[0-9]{3}Z$/

// 有没有这个文件：只有「确实没有」才算没有，读不出来就抛
function present(file) {
  try { fs.statSync(file); return true } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

// 按 migrate-later-events 写出的字段核对，搬去事件文件也算还在。非标准后记只认原样。
// 日子不算在内：行内没写日子的，以前的工具搬过去会填成经历那天，现在空着，说的是同一笔。
function inlineLater(id, row) {
  if (!Array.isArray(row.later) || !row.later.length) return
  const counts = new Map()
  for (const note of row.later) {
    let event = [id, note]
    if (note?.thought && note.at) {
      const { at, day, thought, reason, feeling, ...extra } = note
      event = { id, at, thought, reason: reason || '' }
      if (feeling && (!Array.isArray(feeling) || feeling.length)) event.feeling = feeling
      if (Object.keys(extra).length) event = [id, note]
    }
    const key = archive.sha256(JSON.stringify(event))
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  return counts
}

// 撤回时记的是那一刻整行的哈希。打旧包以后，后记或想起次数可能已经被迁移工具搬出这一行，行就变了：搬出以后的样子也认，
// 不然装着撤回原文的旧包永远轮换不掉。正文没动过，认的还是同一稿
function lineHashes(json, row) {
  const { later, ...a } = row, { recalls, lastRecalledAt, ...b } = row, { later: _, ...c } = b
  return [lineHash(json), ...[a, b, c].map((x) => lineHash(JSON.stringify(x)))]
}

// 坏字节替换成 � 以后也可能是合法正文，轮换前必须从原始字节核对。
function experienceIds(dir, records) {
  const ids = new Map()
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  const add = (json, key) => {
    const row = classifyRow(JSON.parse(json))
    if (!row.ok || (key !== undefined && key !== row.cur)) throw new Error('经历行不合格（invalid experience row）')
    // 后记和想起次数会变，原先写下的 then 不变。文件和库里同一条的正文也得一致。
    const then = row.v1 ? row.row.then : expInternals.normalize(row.row, row).then
    const hash = records && archive.sha256(JSON.stringify(then))
    if (ids.has(row.cur) && (key === undefined || ids.get(row.cur) !== hash)) {
      throw new Error('经历重复或正文不一致（duplicate or conflicting experience）')
    }
    ids.set(row.cur, hash)
    if (records) records.push({ ...row, row: undefined, lines: lineHashes(json, row.row), notes: inlineLater(row.cur, row.row), fromFile: key === undefined })
  }
  const file = path.join(dir, RECORDS_FILE)
  if (present(file)) {
    const fd = fs.openSync(file, 'r')
    try { for (const line of readLines(fd, decoder)) if (line.text.trim()) add(line.text) } finally { fs.closeSync(fd) }
  }
  const dbFile = path.join(dir, DB_FILE)
  if (!present(dbFile)) return ids
  if (!readableInPlace(dbFile)) throw new Error('无法就地核对库快照（cannot check this database snapshot in place）')
  const db = openDatabase(dir, { readOnly: true })
  try {
    const rows = db.prepare('SELECT id, typeof(json) AS type, CAST(json AS BLOB) AS bytes FROM records').all()
    for (const row of rows) {
      if (row.type !== 'text') throw new Error('经历不是文本（experience is not text）')
      add(decoder.decode(row.bytes), row.id)
    }
    return ids
  } finally { db.close() }
}

// 撤回一条，它的后记、想起和连着它的关联跟着一起删，新包里没有不算缺。旧包里的一个 id 指着谁，照旧包自己的归属认（旧 id 后来可能换了主人）；
// 那一条的原文还得对得上撤回时记下的哈希。认不准的当作没撤回，旧包就留着
function erasedSince(now, old) {
  if (!now.marks.length) return () => false
  // 和恢复核对一致：碰到当前或旧编号的每条撤回记录，都得同时对上当前编号和任一容器的原行。
  const byKey = new Map()
  for (const mark of now.marks) {
    const curs = withdrawnCurs([mark])
    for (const key of tombKeys([mark])) {
      if (!byKey.has(key)) byKey.set(key, [])
      byKey.get(key).push({ curs, hash: mark.hash })
    }
  }
  const lines = new Map()
  for (const { cur, lines: hashes } of old.records) if (now.withdrawn.has(cur)) {
    if (!lines.has(cur)) lines.set(cur, new Set())
    for (const hash of hashes) lines.get(cur).add(hash)
  }
  const erased = new Set(lines.keys())
  for (const { cur, raw } of old.records) if (erased.has(cur)) {
    for (const key of [cur, raw]) {
      if (byKey.get(key)?.some(m => !m.curs.has(cur) || !lines.get(cur).has(m.hash))) erased.delete(cur)
    }
  }
  const table = buildIdentityTable([...new Map(old.records.map((row) => [row.cur, row])).values()], old.marks)
  return (id) => erased.has(table.resolve(id).cur)
}

// 轮换时逐行核的事件。封存要接得上旧日志，另外核（coversSeals）；撤回记录也另外核（coversMarks）。事实和两个抽屉只写文件
const COUNTED = [
  ...['later', 'recall', 'link', 'chapter', 'unfinished'].map((kind) => ({ kind, file: EVENT_KINDS[kind].file, valid: EVENT_KINDS[kind].valid, owners: STORE_EVENT_OWNERS[kind] || [], stored: true })),
  { file: facts.internals.FILE, valid: facts.isValid, owners: ['expId'] },
  ...[unsaid, imagined].map(({ FILE, valid }) => ({ file: FILE, valid, owners: [], drawer: true }))
]

// 只看整份能不能读。空文件按主动清空处理；非空却一条也认不出的，不能当清空。
const REWRITABLE = {
  'notes-to-tomorrow.jsonl': r => typeof r?.text === 'string',
  'autobiography.jsonl': r => r?.event || r?.text,
  'fact-cards.jsonl': r => r?.kind && r.value,
  'self-actions.jsonl': r => r?.action && Number.isFinite(Number(r.at))
}

function readableOrEmpty(file, valid) {
  try {
    const fd = fs.openSync(file, 'r')
    try {
      let empty = true
      for (const { text } of readLines(fd, new TextDecoder('utf-8', { fatal: true }))) {
        if (!text.trim()) continue
        empty = false
        if (valid(JSON.parse(text))) return true
      }
      return empty
    } finally { fs.closeSync(fd) }
  } catch { return false }
}

// 撤回记录只追加，导入时也原样并进来，所以旧包里的每一条新包里都该有。少了一条，撤回过的就可能从更早的备份里回来
function coversMarks(now, old) {
  now.markKeys ??= new Set(now.marks.map((mark) => JSON.stringify(mark)))
  return old.marks.every((mark) => now.markKeys.has(JSON.stringify(mark)))
}

// 同一毫秒的两次想起可能逐字相同。双写的两份算一次，各自重复的行都要数。
// skip(id)：这个 id 名下的不数
function eventCounts(dir, records, skip = () => false) {
  const byFile = new Map()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const add = (map, { kind, valid, owners }, text) => {
    // 损坏的行不是有效事件，修好新库后仍要能轮换掉坏包。
    let row
    try { row = JSON.parse(text) } catch { return }
    if (!valid(row)) return
    if (ownersOf(row, owners).some(skip)) return
    const { day, ...note } = row
    const key = archive.sha256(JSON.stringify(kind === 'later' && row.at ? note : row))
    map.set(key, (map.get(key) || 0) + 1)
  }
  for (const spec of COUNTED) {
    const counts = new Map()
    byFile.set(spec.file, counts)
    const file = path.join(dir, spec.file)
    if (!present(file)) continue
    const fd = fs.openSync(file, 'r')
    try { for (const line of readLines(fd, decoder)) if (line.text.trim()) add(counts, spec, line.text) } finally { fs.closeSync(fd) }
  }
  // 后记两边各算各的，行内的和事件日志里的相加，跟读取时一样。跨两边加会多出一笔：文件那边搬去了日志，库里还在行内，等重新迁库才一致
  const LATER = EVENT_KINDS.later.file, inFile = new Map(byFile.get(LATER)), inStore = new Map()
  for (const { cur, notes, fromFile } of records) if (notes && !skip(cur)) {
    const side = fromFile ? inFile : inStore
    for (const [key, n] of notes) side.set(key, (side.get(key) || 0) + n)
  }
  // 默认读的是 JSONL。那边比库里少了，读和体检都会停下、叫人去找原件，所以那一边另外核一遍，别把原件轮换掉
  byFile.inFile = new Map([...byFile].map(([file, counts]) => [file, file === LATER ? inFile : new Map(counts)]))
  // covered 已经确认这份快照可以就地只读。
  if (present(path.join(dir, DB_FILE))) {
    const db = openDatabase(dir, { readOnly: true })
    try {
      const query = db.prepare('SELECT CAST(json AS BLOB) AS bytes FROM events WHERE kind = ?')
      for (const spec of COUNTED) {
        if (!spec.stored) continue
        const counts = byFile.get(spec.file), store = new Map()
        for (const row of (query.iterate ? query.iterate(spec.kind) : query.all(spec.kind))) add(store, spec, decoder.decode(row.bytes))
        if (spec.file === LATER) for (const [key, n] of store) inStore.set(key, (inStore.get(key) || 0) + n)
        else for (const [key, n] of store) if ((counts.get(key) || 0) < n) counts.set(key, n)
      }
    } finally { db.close() }
  }
  const later = new Map(inFile)
  for (const [key, n] of inStore) if ((later.get(key) || 0) < n) later.set(key, n)
  byFile.set(LATER, later)
  return byFile
}

function sealsOf(dir, records, marks) {
  try {
    const checked = assertSealStorage(dir)
    const log = checked.present ? { rows: checked.jsonl, bad: checked.bad } : sealEvents.readAll(dir)
    const actions = sealEvents.lastActions(log, { strict: true })
    const hidden = actions.size || records.some((row) => row.inline)
      ? sealState(buildIdentityTable(records, marks), actions).hidden
      : new Set()
    return { history: log.rows.map((row) => JSON.stringify(row)), actions, hidden }
  } catch { return null } finally { clearSealStorageCache(dir) }
}

function coversSeals(now, old) {
  if (!now.seals || !old.seals) return false
  const { history, hidden } = old.seals
  // 解封必须接在旧日志之后，不能把截断后露出来的上一次解封当成新决定。
  if (!history.every((line, i) => now.seals.history[i] === line)) return false
  for (const id of hidden) {
    if (now.withdrawn.has(id) || now.seals.hidden.has(id)) continue
    const last = now.seals.actions.get(id)
    if (last?.action !== 'unseal' || last.seq < history.length) return false
  }
  return true
}

function covered(dir, checkSeals = true) {
  try {
    const marks = tombstones.readAll(dir)
    if (marks.bad) return null
    const records = checkSeals ? [] : null
    const ids = experienceIds(dir, records)
    return { ids, records, marks: marks.rows, withdrawn: withdrawnCurs(marks.rows), seals: checkSeals ? sealsOf(dir, records, marks.rows) : null }
  } catch { return null }
}

// 看不完也不拦备份：说一句，这一轮不删旧的
function damageOf(dir) {
  try { return damageIn(dir) } catch (error) { return { places: '有文件读不出来（' + String(error?.code || 'ERROR') + '）', torn: [] } }
}

export function backup({ data, out, keep = 7 }) {
  if (!data) throw new Error('Provide --data <data-root> containing plugin-data/.（需要 --data <数据根目录>（下面有 plugin-data/ 的那一层））')
  if (!out) throw new Error('Provide --out <backup-dir>.（需要 --out <备份目录>）')
  if (!Number.isInteger(keep) || keep < 0 || keep > 365) throw new Error('--keep must be an integer from 0 to 365. Use 0 to keep all.（--keep 要是 0 到 365 之间的整数（0 = 全部留着，不删））')
  const root = path.resolve(data)
  const memDir = path.join(root, 'plugin-data', 'biomimetic-memory')
  const outDir = path.resolve(out)
  if (archive.inside(outDir, root)) throw new Error('--out and --data must not overlap（备份目录不能放在数据根里面）: ' + outDir)
  if (archive.inside(root, outDir)) throw new Error('--out and --data must not overlap（数据根不能在备份目录里面）: ' + root)
  if (!fs.existsSync(memDir)) throw new Error('Memory directory not found（没有找到记忆目录）: ' + memDir)

  fs.mkdirSync(outDir, { recursive: true })
  const name = PREFIX + new Date().toISOString().replace(/[:.]/g, '-')
  // 只轮换开工前已完成的包。清单写完就可能通过校验，直到轮换结束也要让别人知道还在用。
  const busy = n => path.join(outDir, '.' + n + '.busy')
  // 被强行停掉的会留下标记。说不准那一份是不是真停了（可能只是慢、电脑睡过去、改过时间），一直留着，满一天就在回执里说一声
  const stale = []
  const working = n => {
    let mark
    try { mark = fs.statSync(busy(n)) } catch (error) { if (error?.code === 'ENOENT') return false; throw error }
    if (Date.now() - mark.mtimeMs > 86400000) stale.push('.' + n + '.busy')
    return true
  }
  fs.mkdirSync(busy(name))
  try {
    const previous = fs.readdirSync(outDir, { withFileTypes: true })
      .filter(e => e.isDirectory() && !e.isSymbolicLink() && OURS.test(e.name) && !working(e.name))
    const result = packAndRotate(memDir, outDir, name, keep, previous)
    if (stale.length) {
      result.warning = [result.warning, '这几份一天前就在打，还没收尾，没有轮换：' + stale.join('、') + '。确认没有备份在跑，就把这几个空文件夹删掉。（Started over a day ago and never finished, so not rotated. If no backup is running, delete these empty folders.）'].filter(Boolean).join(' ')
    }
    return result
  } finally {
    // 包已经打好了，标记一时删不掉（杀毒软件占着），不能报成备份失败
    try { fs.rmdirSync(busy(name)) } catch { /* 留着就是那一份不轮换，满一天回执会提 */ }
  }
}

function packAndRotate(memDir, outDir, name, keep, previous) {
  const made = archive.exportArchive(memDir, outDir, { name })
  const manifest = archive.verifyArchive(made.dir) // 打完就校验一遍：写盘出错的话现在就知道

  // 轮换：只碰名字一个字不差是这里生成的格式（memory-backup-<ISO 时间>）、而且整包校验通过（包括「包里没有清单外的文件」）的目录。
  // 你手工起的别的名字、往备份目录里放了自己东西的，都不会被删；但你手工起成一模一样格式的名字，没法和这里建的区分开，会被一起轮换。
  // 刚打的这一份永远留着（哪怕目录里有个时间更晚的同格式目录）；再按名字（即时间）从新到旧留 keep - 1 份，其余删掉。
  const madeName = path.basename(made.dir)
  const copies = new Map(manifest.files.filter(f => isConflictCopy(f.name)).map(f => [f.name, f.sha256]))
  const keepCopies = new Set()
  const ours = previous
    .flatMap((e) => {
      if (keep === 0) return [e.name]
      try {
        const old = archive.verifyArchive(path.join(outDir, e.name))
        if (old.files.some(f => isConflictCopy(f.name) && copies.get(f.name) !== f.sha256)) keepCopies.add(e.name)
        return old.format === archive.FORMAT ? [e.name] : []
      } catch { return [] }
    })
    .sort()
    .reverse()
  // 只看刚打好的这一份，不看原目录：判断的就是要留下来的东西，原目录这会儿可能又变了
  const expired = keep === 0 ? [] : ours.slice(Math.max(0, keep - 1))
  const now = covered(made.dir, expired.length > 0)
  const orphaned = eventsWithoutRecords(made.dir, { storeHas: !now || now.ids.size > 0 })
  // 打包之前就坏了的，校验和看不出来：用恢复演练那一套逐行看。备份照样算打好了；最后一份好的可能就在旧的里面，这一轮一份都不删
  const { places, torn } = damageOf(made.dir)
  const hold = Boolean(places || torn.length)
  let sealWarning = false, uncertain = false
  let events, keptForEvents = 0, spared = 0
  const missing = new Set(), gaps = new Set()
  const unchecked = hold || !expired.length ? [] : Object.entries(REWRITABLE)
    .filter(([name, valid]) => !readableOrEmpty(path.join(made.dir, name), valid))
  const replaceable = (n) => {
    const lost = unchecked.filter(([name]) => hasLines(path.join(outDir, n, name)))
    for (const [name] of lost) missing.add(name)
    const old = covered(path.join(outDir, n))
    if (!now || !old) { spared++; return false }
    // 同一份旧包可能有几样都缺，经历少了也要点出是哪个抽屉少了。
    const seals = coversSeals(now, old)
    if (!seals) sealWarning = true
    try {
      const erased = erasedSince(now, old)
      now.inFile ??= new Set(now.records.filter(r => r.fromFile).map(r => r.cur))
      const same = [...old.ids].every(([id, hash]) => now.ids.get(id) === hash || erased(id))
        && old.records.every(r => !r.fromFile || now.inFile.has(r.cur) || erased(r.cur))
      if (!same) {
        if ([...old.ids.keys()].some(id => now.withdrawn.has(id) && !erased(id))) uncertain = true
        else spared++
      }
      events ??= eventCounts(made.dir, now.records)
      const before = eventCounts(path.join(outDir, n), old.records, erased)
      let coveredAll = coversMarks(now, old)
      const fewer = (mine, theirs) => [...theirs].some(([key, count]) => (mine.get(key) || 0) < count)
      for (const { file, drawer } of COUNTED) {
        if (!fewer(events.get(file), before.get(file)) && !fewer(events.inFile.get(file), before.inFile.get(file))) continue
        coveredAll = false
        if (drawer) gaps.add(file) // 抽屉只点文件名，少了几条也不说
      }
      if (coveredAll) return same && seals && !orphaned.length && !keepCopies.has(n) && !lost.length
    } catch { /* 核不清的也留下 */ }
    keptForEvents++
    return false
  }
  const candidates = hold ? [] : expired.filter(replaceable)
  const removed = [], removalFailed = []
  for (const name of candidates) {
    const dir = path.join(outDir, name)
    try {
      fs.rmSync(dir, { recursive: true, force: true })
      removed.push(name)
    } catch {
      // 递归删除可能只完成一部分，不能把它算作可用备份。
      removalFailed.push(dir)
    }
  }
  const others = ours.filter(n => !candidates.includes(n))
  let warning = orphaned.length
    ? '这一份里经历主文件 ' + RECORDS_FILE + (fs.existsSync(path.join(made.dir, RECORDS_FILE)) ? ' 是空的' : ' 不见了') + '，事件文件却还指着经历（' + orphaned.join('、') + '）：主文件多半丢了（要是它是个链接，链接指向的内容本来就不打包）。这一轮没有删任何旧备份；先停掉写入，再从更早的备份里把它找回来。（' + RECORDS_FILE + ' is missing or empty while event files still point to experiences; this backup holds no experiences and no older backup was removed）'
    : spared && !hold
      ? '该轮换掉的旧备份里，有 ' + spared + ' 份没删：里面有这一份没有、也没撤回过的经历，或者读不出来、核不了。经历可能丢过，也可能是你换过记忆目录的内容。先跑一次体检，确认没丢再自己删它们。（' + spared + ' older backup(s) were kept: they hold experiences that are neither in this backup nor withdrawn, or they could not be checked）'
      : ''
  if (places) {
    warning += ' 这一份里有坏了的地方，打包之前就这样了：' + places + '。这一轮旧备份一份都没删，更早的那几份里可能还是好的，先到那里找。' + (keep ? '修好以前，旧备份会一直留着。' : '')
      + '备份里、库里都找不到好的，就停掉写入，把那一行抄出来留着，再从文件里整行删掉（设置、回执这类整个文件坏了的，挪到别处）' + (keep ? '，下一次就接着轮换' : '')
      + '。tombstones.jsonl、seal-events.jsonl 的坏行别删：删了就忘了撤回过谁、封过谁。'
      + '（Damaged before this backup was made: ' + places + '. All older backups were kept: look for intact copies there.' + (keep ? ' Rotation resumes once this is repaired.' : '')
      + ' If no backup and no database has a good copy, stop all writers, save that line elsewhere, and delete the whole line from the file; if a whole file such as the settings or the receipt is damaged, move it away. Do not delete bad lines from tombstones.jsonl or seal-events.jsonl: the library would forget what was withdrawn or sealed.）'
  }
  if (torn.length) {
    warning += ' ' + torn.join('、') + ' 末尾断了半行，' + (places ? '' : '这一轮旧备份一份都没删。') + '先看更早的备份里这个文件：那里更长，或者有这一行的整行，就是被截短了，从那一份找回来，别删；都没有，才是没存成。怎么处理，跑 then-later restore-check --from <这一份>，看「文件末尾」。'
      + '（' + torn.join(', ') + ' ends with half a line' + (places ? '' : '; all older backups were kept') + '. First look at this file in earlier backups: if it is longer there, or has this line in full, the file was cut short, so recover it from there and do not delete anything. If neither, the line was never saved. Run then-later restore-check on this package and see its last entries.）'
  }
  if (keptForEvents) warning += ' 有 ' + keptForEvents + ' 份旧备份没删。新包里的撤回记录或事件有缺失，或无法核对。请先核对搬家前后的库。'
    + '（Kept ' + keptForEvents + ' older backup(s) because withdrawal records or events were missing or could not be verified. Compare both libraries before deleting them.）'
  if (gaps.size) warning += ' 旧包里有、新包里没有的记录在（Records missing from）：' + [...gaps].join('、') + '。'
  if (missing.size) warning += ' 新包里缺少或读不出以下文件，已保留相关旧包（Missing or unreadable files, older copies kept）：' + [...missing].join('、') + '。'
  if (expired.some(n => keepCopies.has(n))) warning += ' 旧包里的冲突副本在新包里缺失或不同，已保留旧包。请先核对。（Older backups with missing or changed conflict copies were kept.）'
  if (copies.size) warning += ' 疑似冲突副本已备份，未计入经历。请用 doctor 查看文件名，逐份核对。（Possible conflict copies backed up but not counted. Check them with doctor.）'
  if (uncertain) warning += ' 核不准撤回的是哪一稿，相关旧备份没删。（Could not confirm which version was withdrawn. Older backups kept.）'
  if (sealWarning) warning += ' 封存状态或日志核不上，已保留相关旧备份。请核对 seal-events.jsonl 和库里的封存记录。（Seal history or state could not be verified. Affected backups were kept.）'
  if (removalFailed.length) warning += ' 新包已校验 / New backup verified: ' + made.dir
    + '。旧包未删完，可能不完整，请核对。Check partially removed backups: ' + removalFailed.join(', ')
  return { ok: true, dir: made.dir, files: made.files, bytes: made.bytes, counts: made.counts, kept: [madeName, ...others], removed, ...(removalFailed.length ? { removalFailed } : {}), ...(keptForEvents ? { keptForEvents } : {}), ...(warning ? { warning: warning.trim() } : {}) }
}

/**
 * 命令行入口：解析参数、打印 JSON；失败时 process.exitCode = 1（成功不动它）。返回退出码。
 * argv 是去掉 node 与脚本路径之后的参数（process.argv.slice(2)）。--help 只打印用法，不备份、不轮换。
 */
export function main(argv) {
  const lang = cliLang(argv)
  try {
    const args = parseFlags(languageArgs(argv).args, { values: ['data', 'out', 'keep'], switches: ['json'] })   // 输出本来就是 JSON，写不写 --json 都一样
    if (args.help) {
      console.log(lang === 'en' ? 'Usage: then-later backup --data <data-root> --out <backup-dir> [--keep 7] [--lang en|zh]\n--keep N normally keeps the latest N backups. Failed checks can leave older copies in place. Use --keep 0 to keep all. To verify one, run restore-check --from <export-dir>.' : '用法：then-later backup --data <数据根目录> --out <备份目录> [--keep 7]\n每次都打一份。--keep N 通常留最近 N 份，核对不过会保留旧包。--keep 0 一份都不删，旧备份只按名字列，不校验。要核对某一份，跑 restore-check --from <备份包目录>。')
      return 0
    }
    console.log(JSON.stringify(backup({ data: args.data || envDataDir() || '', out: args.out, keep: Number(args.keep ?? 7) }), null, 2))
    return 0
  } catch (e) {
    console.log(JSON.stringify({ ok: false, error: cliMessage(e.message || e, lang) }, null, 2))
    process.exitCode = 1
    return 1
  }
}
