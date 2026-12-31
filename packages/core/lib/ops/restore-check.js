// 恢复演练：这份备份真的能恢复成同一份记忆吗？
// 实现在包里（then-later/ops/restore-check）；仓库里的 tools/restore-check.mjs 是薄包装。
// 用法：then-later restore-check --from <备份包目录> [--data <原数据根目录>]
//       node tools/restore-check.mjs --from <备份包目录> [--data <原数据根目录>]
//   1. 校验整包：manifest 合法、和自己的校验值对得上，每个文件都在、SHA-256 一致；任何一处不对 → 不可恢复。
//      例外：只有清单自己对不上、列着的文件都没坏 → 照样往下演练，在结论里说清楚
//   2. 逐行看包里的文件有没有坏字节：打包之前就坏了的，校验和照着坏的样子算，对得上，第 1 步看不出来。
//      末尾断了半行的不算坏（写到一半断了电留下的，本来就没存成），只提醒。怎么认见 damage.js
//   3. 导入到临时目录，确认能读出来、事件文件没有坏行、出处都在
//   4. 备份里有 memory.sqlite 时，按 sqlite 后端、和正常读取一样严格地再读一遍（只写进库的经历 JSONL 里没有）
//   5. 给了 --data 时，逐条比对原数据与恢复后的：then、later、想起次数、未完状态、封存（还有联想、章节、抽屉条数），
//      有库时再按顺序比对库里的记录和事件
// 导入会按墓碑剔掉撤回过的经历（archive.importArchive）：剔掉的那部分是预期的，单独标出来，不算备份有差异。
// 有几种情况不判「不可恢复」，但会在结论里提醒：这台机器核不了库、库和 JSONL 对不上（要重新迁移）、
// 原库本来就读不了而备份逐字节原样带上了。
// 输出只有 id、字段名和数字，不打印任何原文。不改原数据的内容（有库时 SQLite 打开原库读一遍，关库可能合并 -wal），
// 临时目录用完即删。命令行中断时由主线程收尾，演练和重签都会回收静置满 24 小时的残留。
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import { isMainThread, parentPort, workerData } from 'node:worker_threads'
import path from 'node:path'
import * as archive from '../archive.js'
import { loadAll, internals as expInternals } from '../self-experience.js'
import * as sealEvents from '../seal-events.js'
import * as unsaid from '../unsaid.js'
import * as factKey from '../fact-key.js'
import * as tombstones from '../tombstones.js'
import { DB_FILE, RECORDS_FILE, sqliteAvailable, openDatabase, readSnapshot } from '../sqlite-store.js'
import { withdrawnIds } from '../withdrawal-plan.js'
import { eventsWithoutRecords } from './inventory.js'
import { badFiles, damagedLines, damagedRows, hasHalf, lostExperiences, sumLines, tellDamage, tornInStore, tornTails } from './damage.js'
import { languageArgs } from './language.js'
import { cliLang, cliMessage } from '../cli-language.js'
import { parseFlags } from './flags.js'
import { cleanStaleCopies } from './temp-copies.js'

// 库文件和它的旁文件：备份一般用 VACUUM INTO 重新打成一份，字节和原目录里的不同，所以按内容比；
// 只有两边都有主库、而且按内容比过了，才把它们从逐字节比对里拿掉（只剩一个孤零零的 -wal 之类照样逐字节比）
const DB_NAMES = new Set([DB_FILE, DB_FILE + '-wal', DB_FILE + '-journal', DB_FILE + '-shm'])
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex')
// 恢复演练要按全量核对（封存的也要逐条比）：0.43 起默认视图挡封存，这里明说用途
const FULL = { includeSealed: true, reason: 'restore-check' }

// 说给人看的话默认中文，lang 是 en 才换成英文。别的模块报的错多半中英都写着，英文只取那一半
const LOST = { zh: '不可恢复', en: 'Cannot restore' }
const speaker = (lang) => ({
  say: (zh, en) => (lang === 'en' ? en : zh),
  told: (error) => {
    const text = String((error && error.message) || error)
    if (lang !== 'en') return text
    const half = cliMessage(text, lang)
    // 只写了中文的，拆出来可能只剩一个代号，那就整句照给
    return sealReason(error && error.cause) || (/[a-z]/.test(half) ? half : text)
  }
})
// 导入前核不了库里的封存：那几句原因只写了中文，英文在这里另说
function sealReason(cause) {
  if (cause?.code === 'STORAGE_SEAL_DIVERGED') return 'Import refused: ' + DB_FILE + ' holds seal events that seal-events.jsonl lacks, or their order differs. Compare the two by hand first. [STORAGE_SEAL_DIVERGED]'
  if (cause?.code !== 'STORAGE_SEAL_UNVERIFIABLE') return ''
  return 'Import refused: ' + (sqliteAvailable()
    ? 'what ' + DB_FILE + ' has sealed cannot be checked (' + (cause.storeBad ? cause.storeBad + ' unreadable seal row(s)' : cause.cause?.message || 'unreadable') + ').'
    : 'the package contains ' + DB_FILE + ', but node:sqlite is not available on this machine (it needs Node 22.5 or later), so what the database has sealed cannot be checked. Run the drill again with Node 22.5 or later.')
    + ' [STORAGE_SEAL_UNVERIFIABLE]'
}
// 每一项的英文名。程序里一直认中文名，全部跑完才换
const NAMES = {
  备份包完整: 'Backup integrity',
  文件内容: 'File contents',
  恢复后能读: 'Reading after restore',
  事件文件没有坏行: 'Event files',
  正常读取: 'Normal reads',
  文件末尾: 'End of file',
  库能读: 'Database reads',
  库结构: 'Database structure',
  库里的内容: 'Database contents',
  出处核实: 'Old-format references',
  出处都在: 'References',
  与原数据一致: 'Comparison with the original data',
  另存未通过: 'Restore to a new folder failed',
  临时目录清理: 'Temporary copy cleanup'
}

// 和正常读取一样严格地按 sqlite 后端读：坏记录、坏封存事件都会让它失败（不用宽松视图）。
// 读通了还要看同一个快照里每一类事件有没有坏行：经历视图会跳过坏的后记、想起这些，业务接口却会拒读。
function readStoreStrict(memDir, lang) {
  const { say, told } = speaker(lang)
  try {
    // 复制目录后版本键变更是另一项新鲜度问题；先独立核库里的坏行，不能让 STORAGE_STALE 把坏行盖掉。
    const raw = readSnapshot(memDir, { checkFresh: false })
    const rawBad = (raw.records.bad || 0) + Object.values(raw.events).reduce((n, e) => n + (e.bad || 0), 0)
    if (rawBad) return { ok: false, code: 'STORE_BAD_ROWS', message: say('库里有 ' + rawBad + ' 行记录或事件解析不了或不合格', rawBad + ' record or event row(s) in the database cannot be parsed or are invalid') }
    const misfit = storeRecordMisfits(memDir)
    if (misfit) return { ok: false, code: 'STORE_BAD_RECORDS', message: say('库里有 ' + misfit + ' 条记录没有正文、或者主键和内容里的 id 对不上', misfit + ' record(s) in the database have no text, or their primary key does not match the id inside') }
    const rows = loadAll(memDir, { backend: 'sqlite', includeSealed: true, reason: 'restore-check' })
    return { ok: true, rows }
  } catch (error) {
    return { ok: false, code: String((error && error.code) || 'ERROR'), message: told(error) }
  }
}

// 库里每条记录能不能形成一条读得出来的经历：要有正文，主键要等于按读路径算出来的 id
function storeRecordMisfits(memDir) {
  const db = openDatabase(memDir, { readOnly: true })
  if (!db) return 0
  try {
    let n = 0
    for (const r of db.prepare('SELECT id, json FROM records').all()) {
      let rec = null
      try { rec = expInternals.normalize(JSON.parse(r.json)) } catch { rec = null }
      if (!rec || !rec.then || !rec.then.text || String(rec.id) !== String(r.id)) n += 1
    }
    return n
  } finally {
    try { db.close() } catch { }
  }
}

// 备份包里的库（没经过导入剔除的那一份）：拷到临时目录再打开，不在备份包里留下任何旁文件
function packageStoreContent(fromDir, scratch) {
  const dir = path.join(scratch, 'package-db')
  fs.mkdirSync(dir, { recursive: true })
  for (const name of [DB_FILE, DB_FILE + '-wal', DB_FILE + '-journal']) {
    const file = path.join(fromDir, name)
    if (fs.existsSync(file)) fs.copyFileSync(file, path.join(dir, name))
  }
  return storeContent(dir)
}

// 两个目录里的库文件逐字节相同吗（主库、-wal、-journal；-shm 可以重建，不比）
function sameDbBytes(a, b) {
  for (const name of [DB_FILE, DB_FILE + '-wal', DB_FILE + '-journal']) {
    const fa = path.join(a, name)
    const fb = path.join(b, name)
    const ea = fs.existsSync(fa)
    const eb = fs.existsSync(fb)
    if (ea !== eb) return false
    if (ea && sha(fs.readFileSync(fa)) !== sha(fs.readFileSync(fb))) return false
  }
  return true
}

// 库里的内容，按业务读取的顺序：记录按写入顺序（rowid），事件按追加顺序（seq）。
// 在一个读事务里读完，保证两张表是同一个时刻的。比的是业务会用到的列（id、day、at、json；kind、exp_id、at、json），
// 不比 rowid / seq 的具体数值（VACUUM 会重排 rowid，剔除会留下 seq 空洞）。
function storeContent(memDir) {
  const db = openDatabase(memDir, { readOnly: true })
  if (!db) return null
  try {
    db.exec('BEGIN')
    try {
      const records = db.prepare('SELECT id, day, at, json FROM records ORDER BY rowid').all()
        .map((r) => ({ id: String(r.id), key: JSON.stringify([r.id, r.day, r.at, r.json]), json: String(r.json) }))
      const events = db.prepare('SELECT kind, exp_id, at, json FROM events ORDER BY seq').all()
        .map((e) => ({ kind: String(e.kind), key: JSON.stringify([e.kind, e.exp_id, e.at, e.json]), json: String(e.json) }))
      // 新鲜度登记（完整文件版本键）：决定库读不读得通、写不写得进；迁移时间不比。
      // 旧库没有 version 列时查询失败，按缺登记处理，不能退回只比 size。
      let sources = null
      try { sources = JSON.stringify(db.prepare('SELECT file, size, version FROM sources ORDER BY file').all().map((r) => [r.file, Number(r.size), typeof r.version === 'string' ? r.version : null])) } catch { sources = null }
      return { records, events, sources }
    } finally {
      try { db.exec('COMMIT') } catch { }
    }
  } finally {
    try { db.close() } catch { }
  }
}

// 库里的一行事件指向哪些经历（后记、想起、没弄完按 id，联想按两头；封存、章节不算）
function storeEventOwners(e) {
  let row = null
  try { row = JSON.parse(e.json) } catch { return [] }
  if (!row) return []
  if (e.kind === 'later' || e.kind === 'recall' || e.kind === 'unfinished') return row.id ? [String(row.id)] : []
  if (e.kind === 'link') return [row.from, row.to].filter(Boolean).map(String)
  return []
}

const sameList = (a, b) => a.length === b.length && a.every((x, i) => x.key === b[i].key)

// 一条经历里要比对的东西；都转成字符串比，避免键顺序以外的偶然差异
function fingerprint(r) {
  return {
    then: JSON.stringify(r.then),
    later: JSON.stringify((r.later || []).map((l) => ({ at: l.at, thought: l.thought, reason: l.reason || '', feeling: l.feeling || [] }))),
    recalls: Number(r.recalls || 0),
    unfinishedState: JSON.stringify(r.unfinishedState ? { choice: r.unfinishedState.choice, history: r.unfinishedState.history } : null),
    sealed: JSON.stringify(r.sealed ? { day: r.sealed.day } : null),
    links: JSON.stringify((r.links || []).map((l) => l.id).sort()),
    chapters: JSON.stringify((r.chapters || []).map((c) => c.id).sort())
  }
}

function drawer(memDir) {
  const res = unsaid.listUnsaid(memDir, { chatKey: 'local:owner', all: true })
  if (!res.ok) return { open: 0, spoken: 0 }
  return { open: res.items.filter((x) => x.status === 'open').length, spoken: res.items.filter((x) => x.status === 'spoken').length }
}

// 出处里指向找不到的经历的地方。指向撤回过的经历是合法的（撤回不改别的记录，读的时候显示「找不到了」），不算
function danglingRefs(rows, withdrawn) {
  return rows.flatMap((r) => (r.refsInfo || []).filter((x) => x.missing && !withdrawn.has(String(x.id)) && !maybeWithdrawn(String(x.id), withdrawn)).map((x) => r.id + '→' + x.id))
}

// 旧格式经历的当前 id（exp_legacy_ + 14 位时间 + _ + 8 位指纹）里带着它按分钟算的旧 id（前 12 位）。
// 早期的墓碑只记了那个旧 id：引用指向的经历找不到、它的旧 id 又在墓碑里，多半就是撤回过的那条——核实不了，单独提醒
// 时间部分是 at 里的数字截到 14 位（只记到分钟的就是 12 位、只记日期的更短），旧 id 是同样的数字截到 12 位（self-experience.js 的 legacyId / preV010Id）
const LEGACY_CURRENT = /^exp_legacy_([0-9]{1,14})_[0-9a-f]{8}$/
function maybeWithdrawn(id, withdrawn) {
  const m = LEGACY_CURRENT.exec(id)
  return Boolean(m) && withdrawn.has('exp_legacy_' + m[1].slice(0, 12))
}
function unverifiedRefs(rows, withdrawn) {
  return rows.flatMap((r) => (r.refsInfo || []).filter((x) => x.missing && !withdrawn.has(String(x.id)) && maybeWithdrawn(String(x.id), withdrawn)).map((x) => r.id + '→' + x.id))
}

const cliWorker = !isMainThread && Array.isArray(workerData?.restoreCheckArgs)

// 空目录能保留坏行，另存时却必须同时核对现库和备份。用真正的另存路径试，目标只在演练目录里。能另存返回空字符串
function checkInto(from, current, tmp, force, say) {
  try {
    archive.importArchive(from, current, { into: path.join(tmp, 'into'), force })
    return ''
  } catch (error) {
    const message = String(error.message)
    const ledger = message.match(/(现库|备份) \/ (current|backup) ((?:seal-events|tombstones)\.jsonl) 第 (\d+) 行/)
    if (ledger) {
      const fix = 'Keep the package intact and make a new backup if needed.'
      return say('另存会被拒绝。请先核对并修复' + ledger[1] + '里 ' + ledger[3] + ' 第 ' + ledger[4] + ' 行。保留原包，必要时重新备份。 Check this line before restoring. ' + fix,
        'Restoring into a new folder would be refused. First check and repair line ' + ledger[4] + ' of ' + ledger[3] + ' in the ' + (ledger[2] === 'backup' ? 'backup' : 'current library') + '. ' + fix)
    }
    const files = error.code === 'IMPORT_STORAGE_DIVERGED' ? ['memory.sqlite', 'seal-events.jsonl']
      : error.code === 'IMPORT_SEAL_LOG_DIVERGED' || message.includes('seal-events.jsonl') ? ['seal-events.jsonl']
        : message.includes('tombstones.jsonl') ? ['tombstones.jsonl'] : []
    const code = error.code ? ' (' + error.code + ')' : ''
    const en = 'heck ' + (files.join(' and ') || 'the current library and the backup') + ' before restoring.' + code
    return say('另存未通过。请先核对' + (files.join('、') || '现库与备份') + '。 C' + en, 'Restoring into a new folder did not pass. C' + en)
  }
}

export function restoreCheck({ from, data = '', lang = 'zh' }) {
  const report = drill({ from, data, lang })
  if (lang === 'en') for (const c of report.checks) c.name = NAMES[c.name]
  return report
}

function drill({ from, data, lang }) {
  const { say, told } = speaker(lang)
  cleanStaleCopies(from, data)
  if (!from) throw new Error('Provide --from <export-dir>.（需要 --from <备份包目录>）')
  const report = { ok: false, verdict: say(LOST.zh, LOST.en), from: path.resolve(from), checks: [] }
  // fatal: false 的检查没通过时不判「不可恢复」，只在结论里提醒
  let refused = ''
  const check = (name, ok, detail, { fatal = true } = {}) => report.checks.push({ name, ok: Boolean(ok), detail, ...(fatal ? {} : { fatal: false }) })
  const unreadable = (back) => DB_FILE + say(' 按 sqlite 后端读不了（' + back.code + '）：', ' cannot be read through the sqlite backend (' + back.code + '): ') + back.message

  let manifest
  let sealLogBad = false
  let edited = ''   // 只有清单动过（打包时间坏了一个字、用编辑器存过）：数据没坏，不判「不可恢复」，但要说清哪一点没法保证
  try { manifest = archive.verifyArchive(from) } catch (e) {
    if (e.code !== 'ARCHIVE_MANIFEST_MISMATCH') {
      check('备份包完整', false, told(e))
      return report
    }
    manifest = e.manifest
    edited = say('清单动过，列着的 ' + manifest.files.length + ' 个文件都没坏；清单里会不会少列了几个，没法保证',
      'the package manifest was changed: the files it lists (' + manifest.files.length + ') are all intact, but whether it should list more cannot be verified')
    if (e.unlisted.length) report.unlisted = e.unlisted
    const left = e.unlisted.slice(0, 20).join(say('、', ', ')) + (e.unlisted.length > 20 ? ' …' : '')
    check('备份包完整', false, say(edited + '。清单就是包里的 ' + e.manifestName + '，打好以后坏了，或者被改过。'
      + (e.unlisted.length ? '包里有 ' + e.unlisted.length + ' 个文件清单没列，导入时不带上：' + left + '。' : '')
      + ' The package manifest (' + e.manifestName + ') was damaged or edited after the backup was made. The files it lists (' + manifest.files.length + ') are all intact; whether it should list more cannot be verified.',
      'The package manifest (' + e.manifestName + ') was damaged or edited after the backup was made. The files it lists (' + manifest.files.length + ') are all intact; whether it should list more cannot be verified.'
      + (e.unlisted.length ? ' The package also holds ' + e.unlisted.length + ' file(s) that the manifest does not list; import leaves them out: ' + left + '.' : '')),
    { fatal: false })
  }
  // 0.46.0 和更早打的包，清单没有自己的校验值：文件都核过了，照样能恢复，但清单本身没法核，要说清
  const manifestUnchecked = !edited && manifest.manifestSha256 === undefined
  if (!edited) check('备份包完整', true, say(manifest.files.length + ' 个文件，SHA-256 全部一致' + (manifestUnchecked ? '；清单没有自己的校验值（旧版本打的包），打包时间、条数这些没法核' : ''),
    manifest.files.length + ' file(s), all SHA-256 checksums match' + (manifestUnchecked ? '; the manifest has no checksum of its own (made by an older version), so its time and counts cannot be verified' : '')))

  const origMem = data ? path.join(path.resolve(data), 'plugin-data', 'biomimetic-memory') : ''
  const hasOrig = Boolean(origMem) && fs.existsSync(origMem)
  // 坏了的地方原目录里也一样（插件读的时候一样会读成乱码）：备份如实带上了，不算备份坏了，只提醒；和坏行同一个口径
  const checkContent = (name, found, inOriginal) => {
    if (!found.length) return
    let orig = null
    if (hasOrig) { try { orig = new Set(inOriginal().map((d) => d.key)) } catch { orig = null } }
    const fresh = orig ? found.filter((d) => !orig.has(d.key)) : found
    check(name, false, say(tellDamage(found) + '。打这份备份之前就已经坏了：校验和照着坏的样子算，所以对得上。恢复回来，坏字节读成乱码「�」，读不成 JSON 的行会被跳过。'
      + (!orig ? '找一份更早的备份，看看那里是不是好的。' : fresh.length ? '原目录里没有这样坏，重新备份一次。' : '原目录里也一样，备份如实带上了；找一份更早的备份，把这几处找回来。')
      + ' Damaged before this backup was made, so the checksums still match. ' + (orig && fresh.length ? 'The original is fine there: back up again.' : 'Look for an earlier backup that has these lines intact.'),
      tellDamage(found, 'en') + '. Damaged before this backup was made, so the checksums still match. After a restore, damaged bytes read as "�" and lines that are not valid JSON are skipped. '
      + (!orig ? 'Look for an earlier backup that has these lines intact.' : fresh.length ? 'The original is fine there: back up again.' : 'The original has the same damage and the backup carried it as it is. Look for an earlier backup that has these lines intact.')),
    { fatal: fresh.some((d) => d.fatal) })
  }

  let intoReady = false
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'then-later-restore-check-'))
  try {
    if (cliWorker) parentPort.postMessage({ restoreDir: path.basename(tmp) })
    // 导入按墓碑剔行后行号可能变了，定位损坏要看包里的原文件。
    let torn = tornTails(from)
    const damaged = damagedLines(from, torn)
    checkContent('文件内容', damaged, () => damagedLines(origMem))
    const restored = path.join(tmp, 'plugin-data', 'biomimetic-memory')
    const imported = archive.importArchive(from, restored, { force: Boolean(edited), lang })
    if (imported.fileReadWarning) check('正常读取', false, imported.fileReadWarning, { fatal: false })
    const purged = (imported && imported.purged) || {}
    // 坏了几处，不等于整份没用：真的导进去过一遍，才说这一句
    const blocked = (data || edited || torn.length || damaged.length)
      ? checkInto(from, origMem || null, tmp, Boolean(edited), say) : ''
    if (blocked) report.notes = [refused = blocked]
    else intoReady = true
    for (const c of report.checks) if (!blocked && c.name === '文件内容') c.detail += say(' 这一份照样能导入，别整份扔了。 This package can still be imported; do not throw it away.', ' This package can still be imported; do not throw it away.')
    // 撤回过的：墓碑里的 id，加上导入按墓碑确认后剔掉的经历的当前 id（只靠旧 id 撤回的，墓碑里没有当前 id）
    const withdrawn = withdrawnIds(tombstones.readAll(restored).rows)
    for (const id of (imported && imported.removedIds) || []) withdrawn.add(String(id))
    const manifestSha = new Map(manifest.files.map((f) => [String(f.name), String(f.sha256)]))
    const rows = loadAll(restored, { allowSealCorrupt: true, ...FULL })
    // 经历文件断了半行，事件却指着找不到的经历：不是写到一半，是被截短了，后面还少了东西。那半行照旧算坏行
    const lost = torn.some((t) => t.name === RECORDS_FILE) ? lostExperiences(restored) : 0
    const written = (list) => list.filter((t) => !lost || t.name !== RECORDS_FILE)
    torn = written(torn)
    const badIn = badFiles(restored, written(tornTails(restored)))
    const bad = sumLines(badIn)
    // 和体检同一条判断：主文件没了、事件还在，读出 0 条不是「全新目录」，是经历丢了
    const orphaned = eventsWithoutRecords(restored)
    const emptied = orphaned.length && fs.existsSync(path.join(restored, RECORDS_FILE))
    check('恢复后能读', !orphaned.length, orphaned.length
      ? say('经历主文件 ' + RECORDS_FILE + (emptied ? ' 是空的' : ' 不见了') + '，但事件文件还指着经历（' + orphaned.join('、') + '）——打这份备份的时候经历就已经丢了，换更早的一份',
        'The main experience file ' + RECORDS_FILE + (emptied ? ' is empty' : ' is missing') + ', but event files still point to experiences (' + orphaned.join(', ') + '). They were already lost when this backup was made. Use an earlier one.')
      : say(rows.length + ' 条经历', rows.length + ' experience(s)'))
    const sealBad = Object.fromEntries(badIn)[sealEvents.internals.FILE] || 0
    if (sealBad > 0) {
      report.notes = report.notes || []
      sealLogBad = true
      report.notes.push(say('封存日志有 ' + sealBad + ' 行无法解析：现场已按字节保全，但宿主展示会被阻止，需要修复日志。',
        'The seal log has ' + sealBad + ' line(s) that cannot be parsed. They are kept byte for byte, but the host will refuse to show memories until the log is repaired.'))
    }
    // 原数据里本来就有的坏行（插件读的时候会跳过），备份如实带上不算备份坏了；只有比原数据多出来的才算
    let origBad = null
    if (hasOrig) { try { origBad = sumLines(badFiles(origMem, written(tornTails(origMem)))) } catch { origBad = null } }
    // 封存日志的坏行可以"按字节保全 + 展示前修复"，其它文件的坏行不能因此一起被放行
    const otherBad = bad - sealBad
    const badOk = bad === 0 || (origBad !== null && bad <= origBad) || (!data && sealBad > 0 && otherBad === 0)
    const badNames = say('（' + badIn.map(([name, n]) => name + ' ' + n + ' 行').join('、') + '）', ' (' + badIn.map(([name, n]) => name + ': ' + n).join(', ') + ')')
    const unparsed = bad + ' line(s) could not be parsed' + badNames
    check('事件文件没有坏行', badOk, bad === 0
      ? say('没有坏行', 'No damaged lines')
      : badOk
        ? (!data && origBad === null
          ? say('有 ' + bad + ' 行解析失败' + badNames + '：现场已按字节保全；未提供原数据，展示前须修复封存日志',
            unparsed + '. They are kept byte for byte. No original data was given. Repair the seal log before showing any memories')
          : say('有 ' + bad + ' 行解析失败' + badNames + '，原数据里本来就有 ' + origBad + ' 行（读的时候会跳过），备份如实带上了',
            unparsed + '. The original already has ' + origBad + ' such line(s), which reads skip. The backup carried them as they are'))
        : say(bad + ' 行解析失败' + badNames + (origBad !== null ? '，原数据里只有 ' + origBad + ' 行' : ''),
          unparsed + (origBad !== null ? '. The original has only ' + origBad : '')))
    // 坏行按字节保全了，不等于宿主读得了：正常读取（file 后端的经历、现行事实）会拒读的，要单独说出来
    // 只有封存日志坏行的情况另有说明（notes，结论里也会写），不在这里重复
    const codeOf = (read) => { try { read(); return '' } catch (error) { return String((error && error.code) || 'ERROR') } }
    const recordsCode = bad > 0 || torn.length ? codeOf(() => loadAll(restored)) : ''
    // 现行事实这一项只看事实文件自己读不读得通；封存日志的坏行上面已经单独说了
    const factsCode = bad > 0 || torn.length ? codeOf(() => factKey.currentFacts(restored, FULL)) : ''
    // 拒读是断了的半行惹的（删掉就好），还是别处的坏行惹的（要修），分开说
    const byHalf = (name) => torn.some((t) => t.name === name) && !badIn.some(([n]) => n === name)
    const recordsHalf = byHalf({ EXPERIENCE_CORRUPT: RECORDS_FILE, SEAL_EVENTS_CORRUPT: sealEvents.internals.FILE }[recordsCode])
    const factsHalf = Boolean(factsCode) && byHalf(factKey.internals.FILE)
    const theRecords = say('经历（' + recordsCode + '）', 'experiences (' + recordsCode + ')')
    const theFacts = say('现行事实（' + factsCode + '）', 'current facts (' + factsCode + ')')
    if (bad > 0) {
      const refused = []
      if (recordsCode && !recordsHalf && recordsCode !== 'SEAL_EVENTS_CORRUPT') refused.push(theRecords)
      else if (recordsCode && !recordsHalf && otherBad > 0) refused.push(say('经历（封存日志之外还有 ' + otherBad + ' 行坏行）', 'experiences (' + otherBad + ' damaged line(s) outside the seal log)'))
      if (factsCode && !factsHalf) refused.push(theFacts)
      if (refused.length) check('正常读取', false, say('坏行原样带上了' + badNames + '，但宿主正常读取会拒读：' + refused.join('、') + '。要先修好那几行',
        'The damaged lines were carried as they are' + badNames + ', but normal reads will refuse: ' + refused.join(', ') + '. Repair those lines first'), { fatal: false })
      // 后记、想起这些的坏行不拒读，是悄悄跳过：不算备份坏了，但也不能一声不吭地说「可恢复」
      else if (badOk && otherBad > 0) check('正常读取', false, say('坏行原样带上了' + badNames + '，宿主读的时候会跳过，那几行等于没有。原目录里也一样；找一份更早的备份，看看那里是不是好的',
        'The damaged lines were carried as they are' + badNames + '. Reads skip them, so what they held is missing. The original directory is the same. Look for an earlier backup that has these lines intact'), { fatal: false })
    }
    if (lost) {
      const cut = RECORDS_FILE + ' looks truncated: event files still point to ' + lost + ' experience(s) that it no longer holds. Keep your older backups and look there.'
      check('文件末尾', false, say(RECORDS_FILE + ' 末尾断了半行，事件文件还指着 ' + lost + ' 条它里面没有的经历：不像写到一半断了电，像是文件被截短了，后面的经历没了。先别删旧备份，到更早的备份里找。'
        + ' ' + cut, cut), { fatal: false })
    }
    // 导入成功了才走得到这里，所以说得了「照样能用」
    const saved = tornInStore(restored, torn)
    if (saved.length) {
      const names = saved.join(say('、', ', '))
      const kept = 'The last line of ' + names + ' was cut off, but ' + DB_FILE + ' still holds the whole line. Do not migrate again: that rebuilds from the JSONL and would lose it. Put the line back into the JSONL, then re-sign (docs: "If re-signing fails").'
      check('文件末尾', false, say(names + ' 最后一行没写完，可 ' + DB_FILE + ' 里有它的整行：断电的时候库落了盘，JSONL 没落全。别直接重新迁移，迁移只从 JSONL 重建，会把它丢掉。先把整行补回 JSONL，再重签，见文档「重签被拒绝时」。'
        + ' ' + kept, kept), { fatal: false })
    }
    torn = torn.filter((t) => !saved.includes(t.name))
    if (torn.length) {
      const whole = (name) => !damaged.some((d) => d.name === name) && !badIn.some(([n]) => n === name)
      const refused = [recordsHalf && theRecords, factsHalf && theFacts].filter(Boolean)
      let inOriginal = true
      if (hasOrig) { try { inOriginal = torn.every((t) => hasHalf(origMem, t)) } catch { inOriginal = false } }
      const next = blocked ? '' : inOriginal
        ? 'The last line is incomplete. First look at this file in your earlier backups: if it is longer there, or has this line in full, the file was cut short, so recover it from that backup, leaving out anything withdrawn since, and do not delete anything. If neither, the line was never saved (a power cut during a write does this): delete that half line in the memory directory, not in the package, and back up again to stop this note.'
        : 'The original no longer has this half line. Back up again to stop this note.'
      check('文件末尾', false, say(torn.map((t) => t.name + (!t.before ? ' 只有半行，没写完' : (whole(t.name) ? ' 前面 ' + t.before + ' 行都好，' : ' ') + '最后一行没写完')).join('；') + '。'
        + (blocked ? blocked : inOriginal ? '先看更早的备份里这个文件：那里更长，或者有这一行的整行，就是文件被截短了，从那一份找回来，别删，后来撤回过的别带回来；都没有，才是写到一半断了电、没存成，在记忆目录里把那半行删掉，再打一份备份，就不再提醒。备份包里的别动。' : '原目录里现在没有这半行：那一行后来写完了，或者已经删掉了。再打一份备份，就不再提醒。')
        + (blocked ? ' 空目录演练能保留原字节。' : '导入照样能用。') + (refused.length ? '只是恢复以后，宿主会先拒读' + refused.join('、') + (bad ? '：那半行和别处的坏行都要弄好。' : '，弄好那半行就读得了。') : '')
        + (blocked ? '' : ' ' + next + ' The import still works.') + (refused.length ? ' Normal reads are refused after restoring until the half line is dealt with.' : ''),
      torn.map((t) => t.name + (!t.before ? ' holds only half a line' : (whole(t.name) ? ': ' + t.before + ' complete line(s), then ' : ' ends with ') + 'half a line')).join('; ') + '. ' + (blocked ? blocked + ' The drill into an empty folder keeps the bytes as they are.' : next + ' The import still works.')
        + (refused.length ? ' After restoring, normal reads will refuse ' + refused.join(', ') + (bad ? ' until the half line and the other damaged lines are dealt with.' : ' until the half line is dealt with.') : '')),
      { fatal: false })
    }

    // 库：上面那几项读的是 JSONL，库里的东西（尤其是只写进库的）要按 sqlite 后端、和正常读取一样严格地读一遍
    const hasDb1 = fs.existsSync(path.join(restored, DB_FILE))
    let storeRows = null
    let storeVerified = !hasDb1
    if (hasDb1) {
      if (!sqliteAvailable()) {
        check('库能读', false, say('备份里有 ' + DB_FILE + '，但这台机器拿不到 node:sqlite（需要 Node 22.5 以上），库里的内容没核；JSONL 部分核过了。换 Node 22.5 以上再演练一次',
          'The backup contains ' + DB_FILE + ', but node:sqlite is not available on this machine (it needs Node 22.5 or later), so the database was not checked. The JSONL files were. Run the drill again with Node 22.5 or later'), { fatal: false })
      } else {
        const back = readStoreStrict(restored, lang)
        if (back.ok) {
          storeRows = back.rows
          storeVerified = true
          check('库能读', true, say('按 sqlite 后端（和正常读取一样严格）读到经历 ' + back.rows.length + ' 条', 'Read ' + back.rows.length + ' experience(s) through the sqlite backend, as strictly as normal reads do'))
          // 读得通不等于写得进：缺 sources 表的老库，写的时候会报 STORAGE_INCOMPLETE
          let hasSources = true
          try { hasSources = storeContent(restored).sources !== null } catch { hasSources = true }
          if (!hasSources) check('库结构', false, say(DB_FILE + ' 缺 sources 表：读得通，但写入会报 STORAGE_INCOMPLETE。重新迁移之前，先把库里的内容导出来核对（只写进库的东西迁移时会丢）',
            DB_FILE + ' has no sources table: it can be read, but writes fail with STORAGE_INCOMPLETE. Before migrating again, export the database contents and check them. Anything written only to the database is lost in a migration'), { fatal: false })
        } else if (back.code === 'STORAGE_STALE' && imported.fileReadWarning) {
          check('库能读', false, say('临时副本读库报 STORAGE_STALE。请先核对原件。', 'SQLite reports STORAGE_STALE on the temporary copy. Check the originals first.'), { fatal: false })
        } else if (back.code === 'STORAGE_STALE') {
          // 严格读的是导入空目录的副本。--into 会另外逐行核对，能否自动重签要看另存回执。
          const orig = hasOrig && fs.existsSync(path.join(origMem, DB_FILE)) ? readStoreStrict(origMem) : null
          const original = !orig ? '' : orig.ok
            ? say('原目录里的库现在读得通。', 'The original database is readable now. ')
            : say('原目录里的库也读不了（' + orig.code + '）。', 'The original database also failed to read (' + orig.code + '). ')
          const resign = 'Keep the package intact and import it into a new directory first. With --into, a matching database is re-signed automatically. If the receipt includes needsResign or SQLite still reports STORAGE_STALE, stop writers and run then-later resign-storage <new-memory-dir> --write on the restored copy. If refused, save the database and its side files and compare them before rebuilding.'
          check('库能读', false, say(
            '演练的临时副本没有重签，读取 ' + DB_FILE + ' 报 STORAGE_STALE。复制会改变 JSONL 文件的版本键，内容相同也可能报这个错。',
            'The drill reads a temporary copy without re-signing it. Reading ' + DB_FILE + ' reported STORAGE_STALE. Copying changes JSONL file identities even when the contents match. ')
            + original + (blocked || say('备份包不用动，也别对着它重签：先 import 到新目录。用 --into 另存时，逐行一致就会自动重签。只有回执带 needsResign 或新目录读库仍报 STORAGE_STALE 时，才需停写后对新目录跑 then-later resign-storage <新的记忆目录> --write。若拒签，先保留库和旁文件，核对后再决定是否重新迁移。 ' + resign, resign)),
          { fatal: false })
        } else {
          // 原库也读不了、而且库文件逐字节相同：备份如实带上了坏现场，不是备份坏了——但库本身要修
          const same = hasOrig && fs.existsSync(path.join(origMem, DB_FILE)) && !readStoreStrict(origMem).ok && sameDbBytes(origMem, restored)
          check('库能读', false, same
            ? say(DB_FILE + ' 按 sqlite 后端读不了（' + back.code + '）；原目录里的库也读不了，备份逐字节原样带上了。库本身要先修好',
              DB_FILE + ' cannot be read through the sqlite backend (' + back.code + '). The database in the original directory cannot be read either, and the backup carried it byte for byte. Repair the database itself first')
            : unreadable(back), same ? { fatal: false } : {})
        }
        checkContent('库里的内容', damagedRows(restored), () => damagedRows(origMem))
      }
    }

    // 出处：按读得通的那个后端算（只写进库的经历 JSONL 里没有，按 JSONL 算会冒出假的悬空引用）
    const viewRows = storeRows || rows
    const missing = danglingRefs(viewRows, withdrawn)
    let origMissing = null
    if (hasOrig) {
      try {
        const origRows = storeRows ? readStoreStrict(origMem) : { ok: true, rows: loadAll(origMem, { allowSealCorrupt: true, ...FULL }) }
        if (origRows.ok) {
          const origGone = withdrawnIds(tombstones.readAll(origMem).rows)
          for (const id of withdrawn) origGone.add(id)
          origMissing = new Set(danglingRefs(origRows.rows, origGone))
        }
      } catch { origMissing = null }
    }
    const fresh = origMissing ? missing.filter((m) => !origMissing.has(m)) : missing
    const unverified = unverifiedRefs(viewRows, withdrawn)
    if (unverified.length) check('出处核实', false, say(unverified.length + ' 处出处指向找不到的旧格式经历，它按分钟算的旧 id 在早期的墓碑里：多半是撤回过的那条，但没法核实',
      unverified.length + ' reference(s) point to old-format experiences that cannot be found. Their minute-level legacy ids are in early tombstones, so they were probably withdrawn, but this cannot be verified'), { fatal: false })
    if (!missing.length) {
      check('出处都在', true, say('每条回想引用的经历都在' + (withdrawn.size ? '（指向撤回过的经历的不算）' : ''), 'Every referenced experience is present' + (withdrawn.size ? ' (references to withdrawn ones do not count)' : '')))
    } else if (!fresh.length) {
      check('出处都在', true, say(missing.length + ' 处出处指向找不到的经历，原数据里本来就是这样，备份如实带上了', missing.length + ' reference(s) point to experiences that cannot be found. The original data is the same, and the backup carried it as it is'))
    } else {
      // 库没核过、又按 JSONL 算出来的悬空引用，可能只是指向只写进库的经历：提醒，不判不可恢复
      check('出处都在', false, say(fresh.length + ' 处出处指向找不到的经历' + (hasDb1 && !storeVerified ? '（库没核过，可能指向只写进库的经历）' : ''),
        fresh.length + ' reference(s) point to experiences that cannot be found' + (hasDb1 && !storeVerified ? ' (the database was not checked; they may exist only there)' : '')),
        hasDb1 && !storeVerified ? { fatal: false } : {})
    }

    if (data) {
      if (!hasOrig) {
        check('与原数据一致', false, say('找不到原数据：', 'Original data not found: ') + origMem)
      } else {
        // 原数据读不了是"没法比对"，不是"备份坏了"：单独记，别把恢复演练判成不可恢复。
        try {
          const orig = new Map(loadAll(origMem, { allowSealCorrupt: true, ...FULL }).map((r) => [r.id, fingerprint(r)]))
          const back = new Map(rows.map((r) => [r.id, fingerprint(r)]))
          const diffs = []
          const expected = []
          const [DRAWER, DATABASE, FILE] = say(['（抽屉）', '（库）', '（文件）'], ['(drawer)', '(database)', '(file)'])
          for (const [id, fp] of orig) {
            const b = back.get(id)
            if (!b) {
              // 原目录里还在、但墓碑说它撤回过：导入按墓碑剔掉了，这是预期的
              if (withdrawn.has(id)) expected.push({ id, field: say('撤回过，导入时按墓碑剔掉了', 'withdrawn, removed during import according to its tombstone') })
              else diffs.push({ id, field: say('整条缺失', 'missing') })
              continue
            }
            for (const k of Object.keys(fp)) if (fp[k] !== b[k]) diffs.push({ id, field: k })
          }
          for (const id of back.keys()) if (!orig.has(id)) diffs.push({ id, field: say('原数据里没有（备份之后被删？）', 'not in the original data (deleted after the backup?)') })
          const d0 = drawer(origMem), d1 = drawer(restored)
          if (d0.open !== d1.open || d0.spoken !== d1.spoken) diffs.push({ id: DRAWER, field: say(`开着 ${d0.open}→${d1.open}，说出口 ${d0.spoken}→${d1.spoken}`, `open ${d0.open}→${d1.open}, spoken ${d0.spoken}→${d1.spoken}`) })

          // 库：两边都有主库、这台机器能读，就按顺序比内容；比不了照实记一条，不影响下面的文件比对
          const hasDb0 = fs.existsSync(path.join(origMem, DB_FILE))
          let dbCompared = false
          if (hasDb0 !== hasDb1) {
            diffs.push({ id: DATABASE, field: hasDb0 ? say('恢复后缺 ', 'missing after restore: ') + DB_FILE : say('原数据没有 ', 'not in the original data: ') + DB_FILE })
          } else if (hasDb0 && sqliteAvailable()) {
            try {
              const s0 = storeContent(origMem)
              const s1 = storeContent(restored)
              dbCompared = true
              const storePurged = Boolean(purged.sqliteRecords || purged.sqliteEvents)
              // 导入剔过库：拿备份包里没剔过的那一份来和原目录比（记录、事件、新鲜度登记都用它）
              const sp = storePurged ? packageStoreContent(path.resolve(from), tmp) : null
              if (!sameList(s0.records, s1.records) || !sameList(s0.events, s1.events)) {
                // 导入按墓碑剔过库：先看备份包里没剔过的那一份和原目录是不是一模一样——一样，差的就只是剔掉的那部分，是预期的；
                // 不一样，就是真的有差异（不能因为剔过几行就把整个库的差异都放过）
                let expectedOnly = false
                if (storePurged) {
                  const r0 = s0.records.filter((r) => !withdrawn.has(r.id))
                  const e0 = s0.events.filter((e) => !storeEventOwners(e).some((id) => withdrawn.has(id)))
                  expectedOnly = sameList(sp.records, s0.records) && sameList(sp.events, s0.events) && sameList(r0, s1.records) && sameList(e0, s1.events)
                }
                if (expectedOnly) {
                  expected.push({ id: DATABASE, field: say('撤回过的经历和它们的事件，导入时按墓碑剔掉了', 'withdrawn experiences and their events, removed during import according to the tombstones') })
                } else {
                  const ids0 = new Set(s0.records.map((r) => r.id))
                  const ids1 = new Set(s1.records.map((r) => r.id))
                  for (const id of ids0) if (!ids1.has(id)) diffs.push({ id, field: say('库里整条缺失', 'missing from the restored database') })
                  for (const id of ids1) if (!ids0.has(id)) diffs.push({ id, field: say('库里多出来（原数据里没有）', 'only in the restored database, not in the original data') })
                  if (!sameList(s0.records, s1.records) && [...ids0].every((id) => ids1.has(id)) && ids0.size === ids1.size) diffs.push({ id: DATABASE, field: say('库里的记录内容或顺序不同', 'records differ in content or order') })
                  if (!sameList(s0.events, s1.events)) diffs.push({ id: DATABASE, field: say('库里的事件内容或顺序不同（原 ' + s0.events.length + ' 行，恢复后 ' + s1.events.length + ' 行）', 'events differ in content or order (original ' + s0.events.length + ' rows, restored ' + s1.events.length + ' rows)') })
                }
              }
              // 新鲜度登记（sources）决定库读不读得通、写不写得进；导入剔过库时会按规矩刷新，这时不比
              // 新鲜度登记（sources）决定库读不读得通、写不写得进。导入剔过库时恢复出来的登记按规矩刷新过，拿备份包里没剔过的那份比
              if ((storePurged ? sp.sources : s1.sources) !== s0.sources) diffs.push({ id: DATABASE, field: say('库的新鲜度登记（sources）不同：两边用 sqlite 后端读写的结果可能不一样', 'the freshness records (sources) differ: reads and writes through the sqlite backend may not behave the same on both sides') })
            } catch (error) {
              dbCompared = false
              diffs.push({ id: DATABASE, field: say('库没比完：', 'comparison not finished: ') + String((error && error.code) || told(error)) })
            }
          }

          // 文件层比对：用归档自己的 collectFiles，范围才和导出完全一致（跳过锁与临时项）。
          // 库文件只在按内容比过之后才不逐字节比；导入按墓碑改过的文件，有差异是预期的。
          const skipDb = dbCompared
          const digestOf = (list) => new Map(list.filter((f) => !(skipDb && DB_NAMES.has(f.name))).map((f) => [f.name, sha(fs.readFileSync(f.abs))]))
          const f0 = digestOf(archive.collectFiles(origMem))
          const f1 = digestOf(archive.collectFiles(restored))
          const missingFiles = [...f0.keys()].filter((k) => !f1.has(k))
          const extraFiles = [...f1.keys()].filter((k) => !f0.has(k))
          const changedFiles = [...f0.entries()].filter(([k, v]) => f1.has(k) && f1.get(k) !== v).map(([k]) => k)
          for (const k of missingFiles) diffs.push({ id: FILE, field: say('恢复后缺：', 'missing after restore: ') + k })
          for (const k of extraFiles) diffs.push({ id: FILE, field: say('原数据没有：', 'not in the original data: ') + k })
          for (const k of changedFiles) {
            // 导入剔过这个文件：只有备份包里没剔过的那一份和原目录逐字节相同时，差异才只是剔掉的那几行
            if (purged[k] && manifestSha.get(k) === f0.get(k)) expected.push({ id: FILE, field: say(k + '：导入时按墓碑剔掉了 ' + purged[k] + ' 行', k + ': ' + purged[k] + ' line(s) removed during import according to the tombstones') })
            else diffs.push({ id: FILE, field: say('内容不同：', 'content differs: ') + k })
          }

          report.diffs = diffs.slice(0, 50)
          if (expected.length) report.expected = expected.slice(0, 50)
          check('与原数据一致', diffs.length === 0, diffs.length
            ? say(diffs.length + ' 处不一致（只列 id、文件名和字段；如果备份之后又写过东西，这里有差异是正常的）',
              diffs.length + ' difference(s). Only ids, file names and fields are listed. Differences are normal if something was written after the backup')
            : say(orig.size + ' 条经历的 then、后记、想起次数、未完状态、封存、联想、章节全部一致；抽屉 ' + d0.open + ' 条开着、' + d0.spoken + ' 条说出口了；'
              + f1.size + ' 个文件的内容摘要全部一致' + (dbCompared ? '；库里的记录和事件按顺序一致' : '')
              + (expected.length ? '（导入时按墓碑剔掉的部分是预期的，见 expected）' : ''),
            orig.size + ' experience(s): then, later notes, recall counts, unfinished state, seals, links and chapters all match. Drawer: ' + d0.open + ' open, ' + d0.spoken + ' spoken. '
              + f1.size + ' file checksum(s) match' + (dbCompared ? '. Database records and events match in order' : '')
              + (expected.length ? '. What the import removed according to the tombstones is expected, see expected' : '')))
        } catch (e) {
          report.compareError = told(e)
          check('与原数据一致', false, say('原数据读取失败，未完成比对：', 'The original data could not be read, so the comparison was not finished: ') + report.compareError)
        }
      }
    }
  } catch (e) {
    check('恢复后能读', false, told(e))
    // 导入会先拒绝核不了的库：严格读一遍包里的库，才说得清是「库能读」这一项。拷出来读，不在包里开库（理由见 importArchive）
    if (fs.existsSync(path.join(from, DB_FILE)) && sqliteAvailable()) {
      const copy = path.join(tmp, 'package')
      fs.mkdirSync(copy, { recursive: true })
      for (const e of fs.readdirSync(from, { withFileTypes: true })) {
        if (e.isFile() && (DB_NAMES.has(e.name) || e.name.endsWith('.jsonl'))) fs.copyFileSync(path.join(from, e.name), path.join(copy, e.name))
      }
      const back = readStoreStrict(copy, lang)
      if (!back.ok) check('库能读', false, unreadable(back))
    }
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch (error) {
      check('临时目录清理', false, say('演练副本可能留有记忆原文。解除占用后请清理这个目录（' + (error.code || 'ERROR') + '）。', '(' + (error.code || 'ERROR') + ') ')
        + 'The temporary copy may contain private text. Once released, remove this directory. ' + tmp, { fatal: false })
    }
  }
  // 别的检查里已经写了这句的，不再多报一项
  if (refused && !report.checks.some((c) => !c.ok && String(c.detail).includes(refused))) check('另存未通过', false, refused, { fatal: false })
  report.ok = report.checks.every((c) => c.ok)
  const fatalOk = report.checks.filter((c) => c.name !== '与原数据一致' && c.fatal !== false).every((c) => c.ok)
  const caution = [...new Set(report.checks.filter((c) => c.fatal === false && !c.ok && c.name !== '备份包完整').map((c) => c.name))]
  const compareCheck = report.checks.find((c) => c.name === '与原数据一致')
  // 没给原目录时只说"演练通过"，不能声称"与原数据一致"——那需要真的比过。
  if (!fatalOk) return report
  report.verdict = (report.compareError
    ? say('可恢复（原数据读取失败，未完成比对）', 'Can be restored (the original data could not be read, so the comparison was not finished)')
    : compareCheck
      ? (compareCheck.ok ? say('可恢复，且与原数据一致', 'Can be restored, and matches the original data') : say('可恢复，但与原数据有差异', 'Can be restored, but differs from the original data'))
      : (sealLogBad
        ? say('可恢复（未提供原数据，未做一致性比对；封存日志有坏行，展示前须修复）', 'Can be restored (no original data was given, so nothing was compared; the seal log has damaged lines, repair them before showing any memories)')
        : say('可恢复（未提供原数据，未做一致性比对）', 'Can be restored (no original data was given, so nothing was compared)')))
    + (caution.length ? say('；要注意：' + caution.join('、') + '（见 checks）', '; needs attention: ' + caution.map((name) => NAMES[name]).join(', ') + ' (see checks)') : '')
    + (edited ? say('；' + edited + '（见 checks）', '; ' + edited + ' (see checks)') : '')
    + (manifestUnchecked ? say('；清单没有自己的校验值（旧版本打的包），清单本身没法核', '; the manifest has no checksum of its own (made by an older version), so the manifest itself cannot be verified') : '')
  // 真的另存成了，才给另存的命令
  if (intoReady) {
    if (edited) report.checks[0].detail += say(' 核对清单后，导入时加 --force true。 After checking the manifest, add --force true.', ' After checking the manifest, add --force true to the import.')
    if (hasOrig) {
      const force = edited ? ' --force true' : ''
      report.notes = report.notes || []
      report.notes.push(say('保留现库的撤回和封存，另存到不存在的新目录。 Restore to a new folder with current withdrawals and seals. then-later import --data <原数据根目录> --from <备份包目录> --into <新数据根目录>' + force,
        'To restore into a new folder and keep the current withdrawals and seals: then-later import --data <original-data-root> --from <backup-package> --into <new-data-root>' + force))
    }
  }
  return report
}

/**
 * 命令行入口：解析参数、打印 JSON、设置 process.exitCode（同时把退出码返回）。
 * 退出码：0 可恢复且一致；1 不可恢复；2 可恢复但与原数据有差异，或有要注意的项。
 * argv 是去掉 node 与脚本路径之后的参数（process.argv.slice(2)）。
 */
export function main(argv) {
  const lang = cliLang(argv)
  try {
    const args = parseFlags(languageArgs(argv).args, { values: ['from', 'data'], switches: ['json'] })   // 输出本来就是 JSON，写不写 --json 都一样
    if (args.help) {
      console.log(lang === 'en' ? 'Usage: then-later restore-check --from <export-dir> [--data <original-data-root>] [--lang en|zh]' : '用法：then-later restore-check --from <备份包目录> [--data <原数据根目录>]')
      return 0
    }
    const r = restoreCheck({ from: args.from, data: args.data, lang })
    console.log(JSON.stringify(r, null, 2))
    // 0 可恢复且一致；1 不可恢复；2 可恢复但与原数据有差异，或有要注意的项
    process.exitCode = r.verdict === LOST[lang] ? 1 : r.ok ? 0 : 2
  } catch (e) {
    console.log(JSON.stringify({ ok: false, verdict: LOST[lang], error: cliMessage(e.message || e, lang) }, null, 2))
    process.exitCode = 1
  }
  return process.exitCode
}

if (cliWorker) main(workerData.restoreCheckArgs)
