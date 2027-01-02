#!/usr/bin/env node
// 通用 CLI 适配层：任何能执行命令的 agent（DSH、自建、其他框架）都能用
// 用法：node memory-cli.mjs <命令> [参数]，输出 JSON 到 stdout
import { cliLang, cliMessage, unknownCommand } from './core/lib/cli-language.js'
import fs from 'node:fs'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { withWriteLock } from './core/lib/file-lock.js'
import * as exp from './core/lib/self-experience.js'
import { explainRecall } from './core/lib/recall-explain.js'
import { searchMemory } from './core/lib/memory-search.js'
import { SEARCH_MAX_CHARS, searchAllows, searchTimeFormat } from './core/lib/search-entry.js'
import { allNamed } from './core/lib/with-person.js'
import { recallDetail } from './core/lib/detail-recall.js'
import { recallLocal } from './core/lib/local-recall.js'
import { layers, readLayers } from './core/lib/memory-layers.js'
import { localEmbedder, recallDual } from './core/lib/dual-recall.js'
import * as mem from './core/lib/self-memory.js'
import * as waking from './core/lib/waking.js'
import { remindDay, remindWords } from './core/lib/remind.js'
import { cueList } from './core/lib/recall-cues.js'
import * as prompt from './core/lib/self-prompt.js'
import * as settings from './core/lib/self-settings.js'
import * as laterEvents from './core/lib/later-events.js'
import * as recallEvents from './core/lib/recall-events.js'
import * as unfinishedEvents from './core/lib/unfinished-events.js'
import * as sealEvents from './core/lib/seal-events.js'
import * as tombstones from './core/lib/tombstones.js'
import { withdrawnIds } from './core/lib/withdrawal-plan.js'
import * as recapLib from './core/lib/recap.js'
import * as linkEvents from './core/lib/link-events.js'
import * as chapterEvents from './core/lib/chapter-events.js'
// 事实事件（S1 起）：doctor 也要看得见它的坏行——否则 erase 因它整次拒绝时，体检还会说"没有坏行"。
// 文件不存在时 readAll 返回 { rows: [], bad: 0 }，老目录照常体检。
import * as factKey from './core/lib/fact-key.js'
import * as book from './core/lib/book.js'
import { storageEntry, temporaryNotices } from './core/lib/storage-entries.js'
import { classifyName } from './core/lib/storage-files.js'
import * as archive from './core/lib/archive.js'
import * as unsaid from './core/lib/unsaid.js'
import * as imagined from './core/lib/imagined.js'
import { NOT_AN_EXPERIENCE } from './core/lib/imagined-mark.js'
import { parseAsOf } from './core/lib/as-of.js'
import { changedSince } from './core/lib/changed.js'
import { inputError, writeFailure } from './core/lib/write-receipt.js'
import { jsonText, saidByThem } from './core/lib/stored-lines.js'
import { happenedOn } from './core/lib/with-person.js'
import { refsUpdatedOf } from './core/lib/refs-updated.js'
import { readByIdDetails } from './core/lib/read-by-id.js'
import { BLANK_DATA, parseCliArgs, CLI_FLAGS, positionalArgs } from './core/lib/entry-input.js'
import { memoryState, envDataDir, envName, homeDataDir, importDataRoot, otherHomeWithMemories, readEnv, resolveLang } from './core/lib/env.js'
import { readEmbedPrefixes } from './core/lib/embed-prefixes.js'

// Windows 的 mode 只有只读位。先把原件的访问权限复制到空文件，核对后才写正文。
function copyBookAcl(source, dest) {
  const home = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0')
  const shell = path.join(home, 'powershell.exe')
  // 从 PowerShell 7 里运行时，会继承它的模块目录，这里的 5.1 加载不了那边的 Get-Acl。只给自带的那份。
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PSMODULEPATH'))
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$acl = Get-Acl -LiteralPath $env:BOOK_SOURCE',
    'if ($acl.Sddl -ne (Get-Acl -LiteralPath $env:BOOK_DEST).Sddl) {',
    '  Set-Acl -LiteralPath $env:BOOK_DEST -AclObject $acl',
    '  if ($acl.Sddl -ne (Get-Acl -LiteralPath $env:BOOK_DEST).Sddl) { exit 1 }',
    '}'
  ].join('\n')
  const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true, timeout: 60000, env: { ...env, PSModulePath: path.join(home, 'Modules'), BOOK_SOURCE: source, BOOK_DEST: dest }
  })
  // 机器忙时光起 PowerShell 就要十几秒。等不到不是文件名的毛病，别叫人去换
  if (result.error?.code === 'ETIMEDOUT') {
    throw inputError('抄原文件的权限超时了，旧稿没动，再导一次就好。Timed out copying file permissions. The old file is unchanged. Export it again.', 'ETIMEDOUT')
  }
  if (result.status !== 0) throw inputError('无法保留原文件权限，请另选文件名。Cannot preserve permissions. Choose another filename.')
}

function saveBook(file, md) {
  const out = archive.exportFilePath(MEM_DIR, file)
  const old = fs.statSync(out, { bigint: true, throwIfNoEntry: false })
  if (old && (!old.isFile() || old.nlink !== 1n)) {
    throw inputError('目标不是单独的普通文件，请另选文件名。Choose a regular file without hard links.')
  }
  const target = old && fs.lstatSync(out).isSymbolicLink() ? fs.realpathSync.native(out) : out
  if (old) fs.accessSync(target, fs.constants.W_OK)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const tmp = target + '.tmp-' + process.pid + '-' + randomUUID()
  let fd, created = false
  try {
    fd = fs.openSync(tmp, 'wx', old ? 0o600 : 0o666)
    created = true
    if (old && process.platform === 'win32') copyBookAcl(target, tmp)
    fs.writeFileSync(fd, md, 'utf8')
    if (fs.fstatSync(fd).size !== Buffer.byteLength(md)) throw new Error('Incomplete Markdown')
    if (old && process.platform !== 'win32') {
      const st = fs.fstatSync(fd, { bigint: true })
      if (old.uid !== st.uid || old.gid !== st.gid) fs.fchownSync(fd, Number(old.uid), Number(old.gid))
      fs.fchmodSync(fd, Number(old.mode & 0o777n))
    }
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = undefined
    const now = fs.lstatSync(target, { bigint: true, throwIfNoEntry: false })
    if (now?.dev !== old?.dev || now?.ino !== old?.ino || now?.ctimeNs !== old?.ctimeNs) {
      throw inputError('导出时目标变了，请核对后重试。Output changed. Check it before retrying.')
    }
    fs.renameSync(tmp, target)
    return out
  } catch (error) {
    if (fd !== undefined) { try { fs.closeSync(fd) } catch {} }
    if (created) {
      try { fs.unlinkSync(tmp) } catch { console.warn('临时文件未清理。Temporary file remains:', tmp) }
    }
    if (error.publicMessage) throw error
    throw Object.assign(new Error('书未导出，原文件未替换。检查空间和权限后重试。（Book not saved. Original unchanged. Check space and permissions.）', { cause: error }),
      { publicMessage: true, code: error.code || 'WRITE_FAILED' })
  }
}

const WEIGHTS = new Set(['important', 'normal', 'minor'])

let options = new Map()
function arg(name, fallback = null) {
  return options.get(name) ?? fallback
}

// --limit 必须是非负整数：0 表示一条都不要，负数直接拒绝（不能变成“全部”）
function limitArg(name, fallback) {
  const v = arg(name, null)
  if (v === null) return fallback
  if (!/^\d+$/.test(v) || !Number.isSafeInteger(Number(v))) throw inputError('--' + name + ' must be a non-negative integer（--' + name + ' 必须是非负整数）')
  return Number(v)
}

function weightArg() {
  const w = arg('weight', 'normal') || 'normal'
  if (!WEIGHTS.has(w)) throw inputError('--weight must be important / normal / minor（--weight 只能是 important / normal / minor）')
  return w
}

function checkedOptions(argv, command) {
  let flags
  try { flags = parseCliArgs(argv, command) } catch (e) { throw inputError(e.message) }
  const invalid = (flag, zh, en) => { throw inputError('--' + flag + ' ' + say(zh, en)) }
  if (flags.has('as-of')) {
    if (command === 'search' && !searchTimeFormat(flags.get('as-of'))) invalid('as-of', '要填 YYYY-MM-DD 或带时区的完整时间。', 'requires YYYY-MM-DD or a timestamp with a time zone.')
    try { parseAsOf(flags.get('as-of')) } catch {
      invalid('as-of', '要填有效日期 YYYY-MM-DD 或 ISO 时间。', 'must be a valid date (YYYY-MM-DD) or ISO timestamp.')
    }
  }
  if (command === 'search') {
    const query = flags.get('query')
    if (!query?.trim() || [...query].length > 500) invalid('query', '要填 1 到 500 字的问题。', 'requires a question of 1 to 500 characters.')
    for (const [key, min, max] of [['limit', 1, 20], ['max-chars', SEARCH_MAX_CHARS.min, SEARCH_MAX_CHARS.max]]) {
      const value = flags.get(key)
      if (value !== undefined && (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max)) {
        invalid(key, '要是 ' + min + ' 到 ' + max + ' 之间的整数。', 'must be an integer from ' + min + ' to ' + max + '.')
      }
    }
  }
  if (command === 'read') {
    for (const name of ['from', 'to']) {
      if (!flags.has(name)) continue
      const value = flags.get(name)
      const date = new Date(value + 'T00:00:00Z')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) {
        invalid(name, '要填有效日期 YYYY-MM-DD。', 'must be a valid date (YYYY-MM-DD).')
      }
    }
    if (flags.get('from') > flags.get('to')) invalid('from', '不能晚于 --to。', 'must not be after --to.')
  }
  if (command === 'recap' && flags.has('days')) {
    const days = Number(flags.get('days'))
    if (!Number.isInteger(days) || days < 1 || days > 366) invalid('days', '要是 1 到 366 之间的整数。', 'must be an integer from 1 to 366.')
  }
  if (flags.has('layer') && !['all', ...layers].includes(flags.get('layer'))) {
    invalid('layer', '可选 all / ' + layers.join(' / '), 'must be all / ' + layers.join(' / '))
  }
  if (['detail', 'recall-local', 'recall-dual'].includes(command)) {
    if (command === 'detail' && !flags.get('query')?.trim()) invalid('query', '要填 1 到 500 字的问题。', 'requires a question of 1 to 500 characters.')
    for (const key of ['query', 'context']) {
      if (flags.get(key)?.length > 500) invalid(key, '最多 500 字。', 'accepts at most 500 characters.')
    }
    if (command !== 'detail') {
      const port = Number(flags.get('port') ?? readEnv('LOCAL_RECALL_PORT'))
      if (!Number.isInteger(port) || port < 1 || port > 65535) invalid('port', '要是 1 到 65535 之间的整数。', 'must be an integer from 1 to 65535.')
    }
    if (Number(flags.get('limit')) > 10) invalid('limit', '要是 0 到 10 之间的整数。', 'must be an integer from 0 to 10.')
    if (flags.has('review') && !['grounded', 'contrast', 'premise', 'event'].includes(flags.get('review'))) {
      invalid('review', '可选 grounded / contrast / premise / event', 'must be grounded / contrast / premise / event')
    }
  }
  return flags
}

// 已经选好语言、又写着路径的报错。路径里可能有全角括号，不能再当成中英两份去拆
const chosen = (message, code) => Object.assign(inputError(message, code), { chosen: true })

function checkDirectory(dir) {
  const info = fs.statSync(dir, { throwIfNoEntry: false })
  if (info && !info.isDirectory()) {
    throw chosen(dir + say(' 是文件，请填写目录。', ' is a file. Give a directory.'), 'ENOTDIR')
  }
}

// 数据根填错了层级时，对的是哪一层：多填到记忆目录、多填到 plugin-data，或者少填了一层 data。看不出来是 undefined
function rightRoot() {
  const parent = path.dirname(DATA)
  const named = (dir, name) => path.basename(dir).toLowerCase() === name
  if (named(DATA, 'biomimetic-memory') && named(parent, 'plugin-data')) return path.dirname(parent)
  if (named(DATA, 'plugin-data') && fs.existsSync(path.join(DATA, 'biomimetic-memory'))) return parent
  if (fs.existsSync(DATA) && memoryState(path.join(DATA, 'data', 'plugin-data', 'biomimetic-memory')) !== 'no') return path.join(DATA, 'data')
}

// 只在这里还没有记忆时才说读的是哪儿。平常带上，接了模型的宿主会次次把本机路径送出去。
function readLocation() {
  if (memoryState(MEM_DIR) !== 'no') return {}
  const location = { memoryDir: MEM_DIR }
  const root = rightRoot()
  location.warning = say('这里还没有记忆。', 'No memories here yet.')
  if (root) location.warning += say('请用 ', ' Use ') + '--data "' + root + '"'
  else if (memoryState(DATA) === 'yes') {
    location.warning += say('这里是记忆目录。可直接体检：', ' This is a memory directory. Check it with ') + 'then-later doctor "' + DATA + '"'
  }
  return location
}

// 没写存哪儿、这里还没有记忆，主目录的默认库里却有：先记下那边。真在这里新开了库，out 里说一声，不然下回只看得见刚写的，像是以前的全没了。
// 光建出 plugin-data 也算：MCP 没写目录时看见它就用这里（waking、存设置会建）。平常不带，省得次次把本机路径送出去。
function lookElsewhere() {
  if (memoryState(MEM_DIR) !== 'no') return
  const home = homeDataDir()
  if (memoryState(path.join(home, 'plugin-data', 'biomimetic-memory')) === 'yes') elsewhere = { home, hadDir: fs.existsSync(path.dirname(MEM_DIR)) }
}

function newLibraryNotice() {
  if (!elsewhere) return ''
  const opened = elsewhere.opening || memoryState(MEM_DIR) === 'yes' || (!elsewhere.hadDir && fs.existsSync(path.dirname(MEM_DIR)))
  if (!opened) return ''
  return say('这里新开了一个库：' + DATA + '。主目录的默认库里已经有记忆，这次没用它，要用就加 --data "' + elsewhere.home + '"。以后从这个文件夹启动 MCP、没写目录，用的也是新的这个。',
    'This started a new library at ' + DATA + '. The default library in your home directory already has memories and was not used. To use it, add --data "' + elsewhere.home + '". An MCP server started from this folder without a directory will also use the new one.')
}

function doctorHint(message) {
  if (!MEM_DIR) return message
  return message.replaceAll('then-later doctor.', () => 'then-later doctor "' + MEM_DIR + '".')
    .replaceAll('then-later doctor。', () => 'then-later doctor "' + MEM_DIR + '"。')
}

function out(obj, asIs = false) {
  if (typeof obj.error === 'string' && !asIs) obj.error = cliMessage(obj.error, LANG)
  if (obj.imagined && obj.note === imagined.NOTE) obj.note = cliMessage(obj.note, LANG)
  if (obj.experienceNotWritten?.error) {
    obj.experienceNotWritten.error = doctorHint(obj.experienceNotWritten.error)
  }
  if (obj.code === 'EXPERIENCE_CORRUPT' && !obj.error.includes('then-later doctor')) {
    obj.error += say('请运行 then-later doctor。', ' Run then-later doctor.')
  }
  if (typeof obj.error === 'string') obj.error = doctorHint(obj.error)
  if (obj.ok !== false && MEM_DIR && readsMemory()) obj = { ...obj, ...readLocation() }
  const opened = obj.ok !== false && newLibraryNotice()
  if (opened) obj = { ...obj, warning: [obj.warning, opened].filter(Boolean).join(LANG === 'en' ? ' ' : '') }
  console.log(jsonText(obj, 2))
  if (obj.ok === false) process.exitCode = 1
}

function readsMemory() {
  return ['read', 'search', 'recall', 'recall-dual', 'recall-local', 'detail', 'memory-layers',
    'changed', 'memory', 'recap', 'book', 'waking'].includes(cmd) || SUB === 'list' || SUB === 'get' || SUB === 'history'
}

// 命令行自己写的内容随语言切换。
const say = (zh, en) => (LANG === 'en' ? en : zh)
// 设置里自带的那句说明存的是中文，她没改过时英文照这句显示；只管显示，不动存的
const settingsShown = (s) => LANG === 'en' && s.note === settings.DEFAULTS.note
  ? { ...s, note: 'These were first set by the developers. She can change them, and each change is written down as one of her experiences.' } : s

// 打包与恢复的实现在核心库 archive.js（备份工具、恢复检查也用同一份）
function doExport(outArg, memDir = MEM_DIR) { return archive.exportArchive(memDir, outArg) }

// 彻底忘掉：列出/删除所有可能还留着原文的地方
// 默认只列不删；--yes true 才动手。导出目录不在数据根下，只提示，不替人删。
function doPurge(yes) {
  const targets = []
  const add = (p, label) => { if (fs.existsSync(p)) targets.push({ path: p, label }) }
  add(MEM_DIR, say('记忆目录', 'Memory directory'))
  const parent = path.dirname(MEM_DIR)
  if (fs.existsSync(parent)) {
    for (const e of fs.readdirSync(parent)) {
      if (e.startsWith('biomimetic-memory.pre-import-')) add(path.join(parent, e), say('导入前备份', 'Pre-import backup'))
    }
  }
  const bak = path.join(DATA, 'backups')
  if (fs.existsSync(bak)) {
    for (const e of fs.readdirSync(bak)) {
      if (/^self-experience-pre-(later|recall)-events-.*\.jsonl(\.(events|manifest\.json))?$/.test(e)) {
        add(path.join(bak, e), say('迁移备份', 'Migration backup'))
      }
    }
  }
  const listed = targets.map((t) => ({ path: t.path, label: t.label }))
  // 搬过家的人：清了这一份，另一个默认位置里那份还在，下次启动会用回它
  const other = otherHomeWithMemories(DATA)
  const more = other ? say('另一个默认位置里还有一份记忆，没有动它。清空以后，下次不写目录启动 MCP 服务就会用它。也不要了，就自己删掉：',
    ' There is another copy of the memory in the other default location; it was left alone. Once this one is purged, an MCP server started without a directory will use that copy. If it is not wanted either, delete it yourself: ') + other : ''
  if (!yes) return { ok: true, dryRun: true, targets: listed, note: say('导出目录在数据根之外，不在这里处理，请自行确认。', 'Export directories live outside the data root and are not handled here; please check them yourself.') + more }
  try {
    const linked = removeTargets(targets)
    const note = linked ? say('已清理联接指向的库文件，保留联接和无关文件；导出的备份目录请自行清理。', 'Removed the memory files the link points to; the link and unrelated files were kept. Please clean up exported backup directories yourself.')
      : say('已删除上面这些；导出的备份目录请自行清理。', 'Removed everything listed above. Please clean up exported backup directories yourself.')
    return { ok: true, removed: targets.length, targets: listed, note: note + more }
  } catch (cause) {
    throw new Error('Purge incomplete. Check the remaining memory files（没有清干净，请检查残留的库文件）', { cause })
  }
}

function removeTargets(targets) {
  const linked = fs.lstatSync(MEM_DIR, { throwIfNoEntry: false })?.isSymbolicLink()
  const real = linked && fs.realpathSync.native(MEM_DIR)
  // 联接指到的目录可能还放着别人的文件。只删盘点认得的库文件，遇到库内链接不追删。
  const entries = () => fs.readdirSync(real, { withFileTypes: true }).filter((entry) => {
    const { type, hit } = storageEntry(real, entry)
    if ((hit && type === 'link') || (!hit && classifyName(entry.name))) throw new Error('Unexpected memory entry')
    return hit
  })
  for (const t of targets) {
    if (linked && t.path === MEM_DIR) {
      for (const e of entries()) fs.rmSync(path.join(real, e.name), { recursive: true, force: true })
    } else fs.rmSync(t.path, { recursive: true, force: true })
  }
  if (linked && (fs.realpathSync.native(MEM_DIR) !== real || entries().length)) throw new Error('Unexpected memory entry')
  for (const t of targets) {
    if (linked && t.path === MEM_DIR) continue
    if (fs.lstatSync(t.path, { throwIfNoEntry: false })) throw new Error('Unexpected memory entry')
  }
  return linked
}

// 能力层体检：不是“文件在不在”，是真的写进去、读回来、导出去、再导回来
// 只读真实数据；所有写入都发生在临时目录
function doDoctor() {
  const checks = []
  const noData = say('没有数据目录，跳过', 'No data directory; skipped')
  const add = (name, fn) => {
    try {
      const r = fn()
      checks.push({ name, ok: Boolean(r.ok), detail: String(r.detail || '') })
    } catch (e) {
      // 数据有坏行时库抛的只有中文，英文时换成跟别的命令一样的「English（中文）」；别的错照原话，里头有路径和原因
      checks.push({ name, ok: false, detail: LANG === 'en' && Number.isSafeInteger(e?.bad) ? doctorHint(cliMessage(writeFailure(e).error, LANG)) : String((e && e.message) || e) })
    }
  }

  add(say('数据目录', 'Data directory'), () => {
    if (!fs.existsSync(MEM_DIR)) return { ok: true, detail: say('还没有数据（首次使用正常）：', 'No data yet (normal on first use): ') + MEM_DIR }
    // 体检报的是库里的总条数（含封存的），走全量视图并写明用途
    const rows = exp.loadAll(MEM_DIR, { includeSealed: true, reason: 'cli:doctor-count' })
    return { ok: true, detail: MEM_DIR + say('，' + rows.length + ' 条经历', ', ' + rows.length + ' experience(s)') }
  })

  add(say('事件文件可解析', 'Event files can be parsed'), () => {
    if (!fs.existsSync(MEM_DIR)) return { ok: true, detail: noData }
    const bad = [laterEvents, recallEvents, unfinishedEvents, sealEvents, linkEvents, chapterEvents, factKey].reduce((n, m) => n + m.readAll(MEM_DIR, { includeSealed: true, reason: 'cli:doctor-bad-lines' }).bad, 0) + unsaid.badLines(MEM_DIR)
    return { ok: bad === 0, detail: bad === 0 ? say('没有坏行', 'No bad lines') : say('有 ' + bad + ' 行解析失败', bad + ' line(s) could not be parsed') }
  })

  // 想象的抽屉（0.40）单列一项：只有抽屉坏了时，别让人以为是经历或事件文件坏了。只给个数
  add(say('想象抽屉可解析', 'Imagined drawer can be parsed'), () => {
    if (!fs.existsSync(MEM_DIR)) return { ok: true, detail: noData }
    const bad = imagined.badLines(MEM_DIR)
    // 0.41：顺带报文件大小（只看大小，不数条数）；太大只提醒，不判失败
    // （示例插件不带 lib/ops，这里不引 inventory 的 formatBytes，就地换算成 MB）
    const mb = (n) => (n / (1024 * 1024)).toFixed(1) + ' MB'
    const bytes = imagined.drawerBytes(MEM_DIR)
    const big = bytes > imagined.LIMITS.warnBytes
      ? say('；文件已经 ' + mb(bytes) + '，超过 ' + mb(imagined.LIMITS.warnBytes) + '，多半有循环或脚本在往里写（见 docs/pitfalls.md「想象抽屉太大」）',
        '; the file is ' + mb(bytes) + ', over ' + mb(imagined.LIMITS.warnBytes) + ': most likely a loop or a script keeps writing to it (see "The imagined drawer has grown too large" in docs/en/pitfalls.md)')
      : bytes ? say('；文件 ' + mb(bytes), '; file size ' + mb(bytes)) : ''
    return { ok: bad === 0, detail: (bad === 0 ? say('没有认不出的行', 'No unrecognized lines') : say('有 ' + bad + ' 行认不出来（抽屉在修好之前不读也不写）', bad + ' line(s) cannot be recognized (the drawer is neither read nor written until they are fixed)')) + big }
  })

  add(say('写入→读回（临时目录）', 'Write → read back (temp directory)'), () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'then-later-doctor-'))
    try {
      const memDir = path.join(tmp, 'mem')
      const row = exp.addExperience(memDir, { text: '体检探针：读完灯塔那一章', unfinished: '想知道船回来没有', feeling: ['闷'] })
      // 截在这条刚写下的那一刻；后面的后记、结案必须晚于它，同一毫秒就稍等一下
      const before = row.at
      while (Date.now() <= Date.parse(before)) { /* 等到下一毫秒 */ }
      exp.reviseExperience(memDir, { id: row.id, thought: '船回来了', feeling: ['松了口气'] })
      exp.setUnfinishedState(memDir, { id: row.id, choice: 'done' })
      const echo = exp.addExperience(memDir, { text: '体检探针：回想', refs: [row.id] })
      const view = exp.currentView(memDir, row.id)
      const past = exp.currentView(memDir, row.id, { asOf: before })
      const hit = exp.recall(memDir, '灯塔', { limit: 1 })
      exp.setSealed(memDir, { id: echo.id, sealed: true })
      const sealedGone = exp.recall(memDir, '回想', { limit: 3 }).every((r) => r.id !== echo.id)
      // 封存默认就挡（点名也读不到）；明说用途才读得到，而且东西还在
      const sealedKept = !exp.currentView(memDir, echo.id) && Boolean(exp.currentView(memDir, echo.id, { includeSealed: true, reason: 'cli:doctor-probe' }))
      const ok = view && view.later.length === 1 && view.later[0].feeling && view.unfinishedState && view.unfinishedState.choice === 'done' &&
        hit.length === 1 && (view.citedBy || []).some((c) => c.id === echo.id) &&
        past && past.later.length === 0 && !past.unfinishedState && sealedGone && sealedKept
      return { ok: Boolean(ok), detail: ok ? say('写入、后记与感觉、结案、出处、翻回那天、封存、召回都通过', 'Writing, later notes and feelings, closing, refs, as-of, sealing and recall all pass') : say('读回的内容不完整', 'What was read back is incomplete') }
    } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
  })

  add(say('出处完整', 'Refs are complete'), () => {
    if (!fs.existsSync(MEM_DIR)) return { ok: true, detail: noData }
    const erased = withdrawnIds(tombstones.readAll(MEM_DIR).rows) // 撤回过的不算缺，跟恢复演练同一个判断
    const missing = exp.loadAll(MEM_DIR, { includeSealed: true, reason: 'cli:doctor-refs' }).flatMap((r) => (r.refsInfo || []).filter((x) => x.missing && !erased.has(x.id)).map((x) => r.id + ' → ' + x.id))
    return { ok: missing.length === 0, detail: missing.length ? say('有 ' + missing.length + ' 处出处指向找不到的经历（可能是只恢复了部分文件）：' + missing.slice(0, 5).join('，'), missing.length + ' ref(s) point to experiences that cannot be found (perhaps only some of the files were restored): ' + missing.slice(0, 5).join(', '))
      : say('每条回想引用的经历都在', 'Every experience that is referred to is there') }
  })

  add(say('导出→导入（临时目录）', 'Export → import (temp directory)'), () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'then-later-doctor-'))
    try {
      const memDir = path.join(tmp, 'mem')
      const row = exp.addExperience(memDir, { text: '体检探针：导出导入' })
      const out = path.join(tmp, 'out')
      fs.mkdirSync(out, { recursive: true })
      const e = doExport(out, memDir)
      const memDir2 = path.join(tmp, 'mem2')
      archive.importArchive(e.dir, memDir2)
      const back = exp.currentView(memDir2, row.id)
      return { ok: Boolean(back && back.then.text === '体检探针：导出导入'), detail: back ? say('导出包能完整导回', 'The exported package imports back in full') : say('导回后找不到那条经历', 'The experience is missing after importing back') }
    } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
  })

  add(say('醒来白名单', 'Waking allowlist'), () => {
    const ok = waking.isPrivateKey('private_100000000') && waking.isPrivateKey('local:owner') && !waking.isPrivateKey('group:100000001')
    return { ok, detail: ok ? say('私聊放行、群聊拦截', 'Private chats are let through, group chats are blocked') : say('白名单判断不对', 'The allowlist gives the wrong answer') }
  })

  // 没说出口的抽屉：只有私聊里的 list 能看到；召回、醒来、read、书都看不到，群聊拒绝
  add(say('抽屉不外露（临时目录）', 'Drawer stays private (temp directory)'), () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'then-later-doctor-'))
    try {
      const root = path.join(tmp, 'data')
      const memDir = path.join(root, 'plugin-data', 'biomimetic-memory')
      exp.addExperience(memDir, { text: '体检探针：今天读了灯塔' })
      const probe = '体检探针抽屉原文'
      const left = unsaid.leaveUnsaid(memDir, { chatKey: 'local:owner', kind: 'draft', text: probe })
      const seenBy = []
      if (JSON.stringify(exp.recall(memDir, probe, { mode: 'loose', limit: 5 })).includes(probe)) seenBy.push('recall')
      if (JSON.stringify(exp.loadAll(memDir)).includes(probe)) seenBy.push('read')
      if (waking.buildWakingBlock(root, 'local:owner', { now: new Date(Date.now() + 86400000) }).includes(probe)) seenBy.push(say('醒来块', 'waking block'))
      if (book.renderBook(memDir).includes(probe)) seenBy.push('book')
      const group = unsaid.listUnsaid(memDir, { chatKey: 'group:100000001' })
      const mine = unsaid.listUnsaid(memDir, { chatKey: 'local:owner' })
      const ok = left.ok && !seenBy.length && !group.ok && mine.ok && mine.items.some((x) => x.text === probe)
      return { ok, detail: ok ? say('只有私聊里打开抽屉才看得到；召回、read、醒来块、书都看不到；群聊拒绝', 'Only seen by opening the drawer in a private chat; not in recall, read, the waking block or the book; group chats are refused')
        : say('抽屉外露：', 'The drawer is not private: ') + (seenBy.join(say('、', ', ')) || (group.ok ? say('群聊也能打开', 'a group chat can open it') : say('私聊打不开', 'a private chat cannot open it'))) }
    } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
  })

  const notices = temporaryNotices(MEM_DIR).map(([zh, en]) => say(zh, en))
  return { ok: checks.every((c) => c.ok), checks, ...(notices.length ? { notices } : {}) }
}

// 帮助：每个命令一行。这一行里写到的开关要和 lib/entry-input.js 的 CLI_FLAGS 对得上
function usage() {
  return [
    'search --query "..." [--who a,b] [--limit 1-20] [--max-chars 2000-64000] [--as-of YYYY-MM-DD]   ' + say('查以前的对话，给原文和时间。多人须都在场（实验）', 'Look up original wording and times. All named people must be present (experimental).'),
    `memory-layers [--layer all|${layers.join('|')}] [--limit 8] [--as-of YYYY-MM-DD]`,
    `recall-dual --port PORT [--model NAME] --query "..." [--embed-port PORT --embed-model NAME --embed-query-prefix "query: " --embed-text-prefix "passage: "] [--layer all|${layers.join('|')}] [--context "..."] [--as-of YYYY-MM-DD]`,
    'recall-local --port PORT [--model NAME] --query "..." [--review grounded|contrast|premise|event] [--context "..."] [--limit 3] [--as-of YYYY-MM-DD]' + say('   实验功能：用本机模型找相关原文', '   experiment: use a local model to find related source material'),
    say('detail --query "那条围巾是什么颜色？" [--as-of YYYY-MM-DD] [--context "上一轮话题"]   ', 'detail --query "What color was the scarf?" [--as-of YYYY-MM-DD] [--context "previous topic"]   ') + say('核对细节。结果追问可带上轮话题，related 仅表示找到相关经历', 'check a detail, or locate an earlier topic for an outcome question'),
    say('全局：--data <数据根目录>（下面有 plugin-data/；不给就看 THEN_LATER_DATA_DIR 或旧名 WHALE_DATA_DIR，指向不同目录时报错，都没设用 ./data）；--lang zh|en 选中文或英文；--help 打印这一页', 'Global: --data <data-root>   data root that contains plugin-data/; uses THEN_LATER_DATA_DIR or WHALE_DATA_DIR (conflicts fail), or ./data if neither is set; --lang zh|en; --help prints this page'),
    say('write --text "..." [--scene .. --feeling a,b --thought .. --unfinished .. --remind-on YYYY-MM-DD --remind-when a,b --recall-cues "一句；另一句" --quote .. --source .. --weight important|normal|minor --kind 读书 --refs id1,id2]   ', 'write --text "..." [--scene .. --feeling a,b --thought .. --unfinished .. --remind-on YYYY-MM-DD --remind-when a,b --recall-cues "one cue; another" --quote .. --source .. --weight important|normal|minor --kind reading --refs id1,id2]   ') + say('--recall-cues 几句之间用分号或 | 隔开（句子里别用这两样），只用于以后找这件事，不会显示，search 和 recall 的 related 档才看得到它；--refs：这条是从哪几件事想到的，必须是已写下的经历', '--recall-cues separates cues with ; or | (a cue cannot contain either); they are only used to find the entry, by search or the related ranker of recall, and never displayed; --refs: which experiences this one grew out of; they must already be written'),
    say('recall [--query "..."] [--limit 3] [--mark true] [--explain true] [--mode strict|loose] [--ranker literal|hybrid|verified|related] [--context "上一轮的话题"] [--as-of 2026-11-15] [--sealed true]   ', 'recall [--query "..."] [--limit 3] [--mark true] [--explain true] [--mode strict|loose] [--ranker literal|hybrid|verified|related] [--context "previous topic"] [--as-of 2026-11-15] [--sealed true]   ') + say('默认 literal，空问题列最近几条。可只给 --context，带它默认用 hybrid。related 按字面和写下时留的线索排先后，头一件不够像就不给，别的档不看线索。verified 为实验选项。--sealed true 不能和 --explain true 或 --ranker verified 一起用。', 'Literal is the default and lists recent entries for an empty query. With --context, the default is hybrid and --query is optional. Related ranks by wording and by the cues left when writing, and returns nothing for a weak first match; the other rankers ignore cues. Verified is experimental. With --sealed true, omit --explain true and --ranker verified.'),
    'read [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--limit 8] [--id ...] [--as-of 2026-11-15] [--sealed true]   ' + say('用 --as-of 翻回那天。用 --id 看一条全文，laterDetails 逐笔列出后记、理由和感受。封存的默认不列', 'Use --as-of to look back and --id for one full entry. laterDetails lists each later thought, reason and feeling. Sealed entries are hidden by default.'),
    'changed [--days 30] [--limit 5]   ' + say('最近改过主意的几件事：当时和后来放在一起', 'what she changed her mind about lately: then and now side by side'),
    'revise --id ... --thought "..." [--reason .. --feeling a,b]   ' + say('--feeling：现在再想起的感觉；当时的感觉不会被改', '--feeling: how it feels to recall it now; the original feeling is never changed'),
    'unfinished --id ... --state done|shelved|reopen [--note ..]   ' + say('这件事想通/先放下/再接着想', 'figured it out / set it aside / pick it up again'),
    say('seal --id ... [--note ..] / unseal --id ... [--dry-run true 两者都可用]   ', 'seal --id ... [--note ..] / unseal --id ... [--dry-run true for either command]   ') + say('她不想再被这件事主动提醒：不会被召回、不进醒来块；不删除，随时可以解封', 'she no longer wants to be reminded of it: not recalled, not in the waking block; nothing is deleted, unseal any time'),
    'recap [--days 7] [--as-of ..]   ' + say('这几天写下的、改过的、感觉变的、想通/放下的、还没弄完的（只列事实，给她写回想用）', 'what was written, revised, felt differently, figured out / set aside, or is still unfinished in the last few days (facts only, for her look-back)'),
    'link --from .. --to .. --reason "..."   ' + say('事后联想：她发现两件事有关，亲手连起来（必须说为什么；同一对只连一次）', 'link two experiences she later sees as related (a reason is required; each pair is linked once)'),
    'chapter open --name ".." [--from 2026-11-01 --to .. --note ..] | rename --id .. --name .. | close --id .. [--to ..] | list [--as-of ..]   ' + say('人生章节：给一段日子起名字', 'life chapters: give a stretch of days a name'),
    'book [--out her-book.md] [--as-of ..] [--sealed true] [--title ..]   ' + say('导出人能读的自传（按章节；封存的默认不收）', 'export a human-readable autobiography (by chapter; sealed ones are left out by default)'),
    'imagined leave --text ".." | list [--all true] [--limit N] [--before id] | letgo --id ..   ' + say('想象的抽屉：只在一对一里开，不会被自动提起，只出 JSON；均须提供 --chat；list 默认给最近 ' + imagined.LIMITS.listDefault + ' 条、最多 ' + imagined.LIMITS.listMax + ' 条，把 next 当 --before 传回去看更早的', 'the imagined drawer (0.40): one-to-one chats only, never brought up automatically, JSON output only (all require --chat); list gives the latest ' + imagined.LIMITS.listDefault + ' by default (at most ' + imagined.LIMITS.listMax + '); pass next as --before for earlier ones'),
    'unsaid leave --kind draft|question|held --text ".." [--reason ..] | list [--all true] | spoken --id .. | discard --id ..   ' + say('没说出口的抽屉：只在一对一会话里打开，永不自动注入（必须传 --chat）', 'the unsaid drawer: opens only in one-to-one chats and is never injected automatically (--chat required)'),
    'export --out <dir>   ' + say('把整份记忆打包（含 manifest 与校验和）', 'pack the whole memory (with manifest and checksums)'),
    'import --from <export-dir> [--data <current-data-root>] [--into <new-data-root>] [--force true] [--drop-newer true] [--allow-restoring-withdrawn-or-sealed true]   ' + say('恢复到新数据根，或备份现库后覆盖。两种方式都保留现库的撤回和封存。确认舍弃记录才加 --drop-newer true', 'restore under a new data root or replace after backup. Both keep current withdrawals and seals. Confirm loss with --drop-newer true'),
    'purge [--yes true]   ' + say('列出/删除记忆目录、导入前备份、迁移备份（默认只列不删）', 'list / delete the memory directory, pre-import backups and migration backups (list only by default)'),
    'doctor   ' + say('能力层体检：写入→读回（含感觉、出处、翻回那天、封存）、导出→导入、事件解析、出处完整、醒来白名单（临时目录）', 'capability check: write → read back (incl. feelings, refs, as-of, sealing), export → import, event parsing, ref integrity, waking allowlist (in a temp directory)'),
    'waking [--chat private:100000000] [--peek true]   ' + say('默认打印即记为已展示', 'printing it counts as shown by default'),
    'memory --query "..." [--diary true --limit 4]',
    'prompt get | set --text ... [--reason ..] | history [--limit 10] | revert --version ...',
    'settings get | set --json {...} [--reason ..]',
    '',
    say('除 search 外，--limit 是非负整数，0 表示一条都不要。imagined list 只收 1 到 ' + imagined.LIMITS.listMax, 'Except for search, --limit takes a non-negative integer. Zero returns nothing. For imagined list, use 1 to ' + imagined.LIMITS.listMax)
  ]
}

const POSITIONAL = positionalArgs(process.argv.slice(2))
const cmd = POSITIONAL[0]
const SUB = POSITIONAL[1]
let DATA = ''
let MEM_DIR = ''
let LANG = cliLang(process.argv.slice(2))
let elsewhere
if (process.argv.includes('--help') || ['-h', 'help'].includes(cmd)) out({ ok: true, usage: usage() })
else try {
  // 0.40：想象抽屉里的东西不能写成经历。命令行按参数一个个取，带上抽屉才有的参数就直接拒绝
  if (cmd === 'write' && process.argv.some((a) => /^--(?:imagined|imagining)(?:=|$)/.test(a))) throw inputError(NOT_AN_EXPERIENCE)
  if (Object.hasOwn(CLI_FLAGS, cmd ?? '')) options = checkedOptions(process.argv.slice(2), cmd)
  // 数据根目录（下面有 plugin-data/）：--data 优先，其次 THEN_LATER_DATA_DIR，最后是当前目录下的 data/
  const given = arg('data')
  if (given !== null && !given.trim()) throw inputError(BLANK_DATA)
  DATA = path.resolve(given || envDataDir() || path.join(process.cwd(), 'data'))
  // 盘符/根不存在时直接报错：读不到不能当"她没写过"（P2-1）。存在但为空的目录仍算新库。
  const dataRoot = path.parse(DATA).root
  if (dataRoot && !fs.existsSync(dataRoot)) {
    throw inputError('Data root not found: ' + DATA + '（数据根目录不存在：' + DATA + '）')
  }
  // 输出语言（库和命令行自己写的话）：--lang en|zh；不给就看 THEN_LATER_LANG，再看系统语言
  // zh 开头的都算中文（zh-CN、zh_TW），跟 mcp.mjs 一样
  LANG = resolveLang(arg('lang', ''))
  const memoryDir = root => path.join(root, 'plugin-data', 'biomimetic-memory')
  MEM_DIR = memoryDir(DATA)
  for (const dir of [DATA, path.dirname(MEM_DIR), MEM_DIR]) checkDirectory(dir)
  if (!given && !envDataDir()?.trim()) lookElsewhere()
  if (cmd === 'write') {
    const text = arg('text')
    if (typeof text !== 'string' || !text.trim()) throw inputError('Missing --text (it cannot be blank)（缺少 --text（不能是空白））')
    const input = {
      text,
      scene: arg('scene', '') || '',
      feeling: arg('feeling', '') || '',
      thought: arg('thought', '') || '',
      unfinished: arg('unfinished', '') || '',
      remindOn: arg('remind-on'),
      remindWhen: arg('remind-when'),
      recallCues: cueList(arg('recall-cues')),
      quote: arg('quote') ? { text: arg('quote'), source: arg('source', '') || '' } : null,
      weight: weightArg(),
      kind: arg('kind', '其它') || '其它',
      refs: arg('refs', '') || ''
    }
    // 在同一把锁里查和写，避免两个写入都看不到对方。只查默认可见的经历。
    const { row, previous } = withWriteLock(MEM_DIR, () => {
      let previous
      try { previous = exp.loadAll(MEM_DIR).findLast(item => item.then.text === text)?.id }
      catch { /* 坏行会挡住展示，不能因此挡住原本允许的追加。 */ }
      return { row: exp.addExperience(MEM_DIR, input), previous }
    }, { create: true })
    const receipt = { ok: true, id: row.id, at: row.at, ...(row.then.refs ? { refs: row.then.refs } : {}) }
    if (previous) receipt.warning = say('已有一条相同的记录，编号是 ' + previous + '。', 'An entry with the same text already exists: ' + previous + '.')
    out(receipt)
  } else if (cmd === 'memory-layers') {
    const rows = readLayers(MEM_DIR, { layer: arg('layer', 'all'), asOf: arg('as-of') })
    const limit = limitArg('limit', 8)
    out({ ok: true, items: limit ? rows.slice(-limit) : [] })
  } else if (cmd === 'recall-dual') {
    let embed
    try { embed = localEmbedder(Number(arg('embed-port', readEnv('EMBED_PORT'))), arg('embed-model', readEnv('EMBED_MODEL'))) }
    catch { throw inputError(say('--embed-port（1 到 65535）和 --embed-model 要一起填。', 'Provide both --embed-port (1 to 65535) and --embed-model.')) }
    out(await recallDual(MEM_DIR, arg('query', ''), {
      model: arg('model', readEnv('LOCAL_RECALL_MODEL')),
      port: Number(arg('port', readEnv('LOCAL_RECALL_PORT'))), embed,
      prefixes: { query: arg('embed-query-prefix', readEmbedPrefixes().query), text: arg('embed-text-prefix', readEmbedPrefixes().text) },
      layer: arg('layer', 'all'), context: arg('context', ''), asOf: arg('as-of')
    }))
  } else if (cmd === 'recall-local') {
    const result = await recallLocal(MEM_DIR, arg('query', ''), {
      model: arg('model', readEnv('LOCAL_RECALL_MODEL')),
      port: Number(arg('port', readEnv('LOCAL_RECALL_PORT'))), context: arg('context', ''), review: arg('review', 'grounded'),
      limit: limitArg('limit', 3), asOf: arg('as-of') || null
    })
    out({ ok: true, ...result })
  } else if (cmd === 'search') {
    const personId = arg('who')?.split(/[、，,；;]/)
    if (personId && !allNamed(personId)) throw inputError(say('--who 人名不能为空，多个用逗号隔开。', '--who requires nonblank names separated by commas.'))
    const found = searchMemory(MEM_DIR, arg('query'), {
      allows: searchAllows(false), personId, asOf: arg('as-of'), lang: LANG,
      limit: Number(arg('limit', 10)), maxChars: Number(arg('max-chars', SEARCH_MAX_CHARS.default[LANG]))
    })
    if (found.status === 'partial') found.note = say('字数不够，部分原文没放下。可调大 --max-chars，最多 64000。', 'Some text did not fit. Try a larger --max-chars, up to 64000.')
    out({ ok: true, ...found })
  } else if (cmd === 'detail') {
    out(recallDetail(MEM_DIR, arg('query'), { asOf: arg('as-of') || null, context: arg('context') }))
  } else if (cmd === 'recall') {
    // 空 query = 最近 N 条（不是“什么都不返回”）；想看最近就用空 query，想按相关度就给词
    const q = arg('query', '') || ''
    const n = limitArg('limit', 3)
    const mark = String(arg('mark', 'false')) === 'true'
    const mode = String(arg('mode', 'strict'))
    if (mode !== 'strict' && mode !== 'loose') throw inputError('--mode must be strict or loose（--mode 只能是 strict 或 loose）')
    const asOf = arg('as-of', '') || null
    const includeSealed = String(arg('sealed', 'false')) === 'true'
    const context = arg('context')
    if (mark && asOf && n && arg('explain') !== 'true') {
      throw inputError(say('--mark true 和 --as-of 不能一起用。', 'Use --mark true without --as-of.'))
    }
    if (includeSealed && arg('explain') === 'true') {
      throw inputError(say('--explain true 和 --sealed true 不能一起用。', 'Use --explain true without --sealed true.'))
    }
    const ranker = arg('ranker', context ? 'hybrid' : 'literal')
    if (!['literal', 'hybrid', 'verified', 'related'].includes(ranker)) throw inputError(say('--ranker 只能是 literal、hybrid、verified 或 related', '--ranker must be literal, hybrid, verified or related'))
    if (context && ranker === 'literal') throw inputError(say('--context 需要 --ranker hybrid、verified 或 related', '--context requires hybrid, verified or related'))
    if (ranker === 'verified' && includeSealed) throw inputError(say('--sealed 不能和 --ranker verified 一起用', '--sealed and --ranker verified cannot be combined'))
    // --sealed true 是她自己要翻：走全量视图，reason 写明是命令行点的
    const options = { limit: n, mark, mode, asOf, includeSealed, ...(includeSealed ? { reason: 'cli:recall --sealed' } : {}), ranker, context }
    const explanation = arg('explain') === 'true' ? explainRecall(MEM_DIR, q, options) : null
    // --limit 0 也要真的读一次：封存日志坏行这类错误照实报出去
    const rows = explanation?.hits ?? (n === 0 ? (exp.loadAll(MEM_DIR, { asOf }), []) : exp.recall(MEM_DIR, q, options))
    out({ ok: true, ...(explanation ? { trace: explanation.trace } : {}), ...(asOf ? { asOf } : {}), items: rows.map((r) => ({
      id: r.id, day: r.day, weight: r.weight, ...(r.sealed ? { sealed: true } : {}),
      ...(r.hybridEvidence ? { evidence: r.hybridEvidence } : {}), text: exp.renderTwoPart(r, { lang: LANG, includeSealed })
    })) })
  } else if (cmd === 'read') {
    // --as-of 2026-11-15：翻回那天的自己；--id：只看这一条，并附上两段式全文
    // 她现在封存着的默认不列，--id 点名也不给（0.43 起封存默认就挡，按「现在」算，翻回那天也一样）；
    // --sealed true 才列（全量视图：带封存标记，翻回那天按那天的封存口径，那时还没封存的标 afterAsOf）
    const n = limitArg('limit', 8)
    const asOf = arg('as-of', '') || null
    const only = arg('id', '') || ''
    const includeSealed = String(arg('sealed', 'false')) === 'true'
    const timeline = { asOf, id: only, limit: n, includeSealed, ...(includeSealed ? { reason: 'cli:read --sealed' } : {}),
      from: arg('from') ?? undefined, to: arg('to') ?? undefined }
    const { rows, sealedHidden } = exp.readTimeline(MEM_DIR, timeline)
    const feelingNow = (r) => { const l = [...(r.later || [])].reverse().find((x) => Array.isArray(x.feeling) && x.feeling.length); return l ? l.feeling : [] }
    // 翻回那天（--as-of）的展示一律不带封存理由（契约 §2.3-2：CLI read --as-of 的视图不写 note），
    // 不管那天是后来才封存、还是那时已经封存着
    const sealedInView = (r) => {
      if (!r.sealed) return undefined
      if (asOf) {
        const { note, ...rest } = r.sealed
        return rest
      }
      return r.sealed
    }
    const rowInView = (r) => {
      const sealed = sealedInView(r)
      if (sealed === r.sealed) return r
      const { note, ...rest } = r.sealed
      return { ...r, sealed: rest }
    }
    const res = {
      ok: true,
      ...(asOf ? { asOf } : {}),
      items: rows.map((r) => ({
        id: r.id, day: r.day, ...(happenedOn(r) ? { happened: happenedOn(r) } : {}), weight: r.weight, ...(saidByThem(r) ? { speaker: 'user' } : {}), text: r.then.text, thought: r.then.thought,
        feeling: r.then.feeling || [], feelingNow: feelingNow(r),
        unfinished: r.then.unfinished || '', unfinishedState: r.unfinishedState || null,
        ...(remindDay(r) ? { remindOn: remindDay(r) } : {}), ...(remindWords(r).length ? { remindWhen: remindWords(r) } : {}),
        later: (r.later || []).map((x) => x.thought),
        refs: r.then.refs || [], citedBy: (r.citedBy || []).map((x) => x.id),
        ...(refsUpdatedOf(r).length ? { refsUpdated: refsUpdatedOf(r) } : {}),
        ...(sealedInView(r) ? { sealed: sealedInView(r) } : {}),
        ...(only ? readByIdDetails(rowInView(r), { lang: LANG, includeSealed }) : {})
      }))
    }
    if (sealedHidden) res.sealedHidden = sealedHidden
    // --limit 0 是一条都不要，不等于找不到
    if (only && !rows.length && !(n === 0 && exp.readTimeline(MEM_DIR, { ...timeline, limit: 1 }).rows.length)) res.note = asOf ? say('截至 ' + asOf + ' 还没有这条经历。', 'There is no such experience as of ' + asOf + '.') : say('找不到这条经历：', 'No experience found with this id: ') + only
    // 旧 id 有几条记录共用、认不出归属的事件：原样留着，提醒人来核对
    // 默认视图：涉及看不见的经历的歧义组不报（候选 id 也不露）；--sealed true 才给完整清单
    const pending = exp.pendingLegacyEvents(MEM_DIR, includeSealed ? { includeSealed: true, reason: 'cli:read --sealed' } : {})
    if (pending.length) res.pending = { note: say('这些后记/想起记录挂在几条旧经历共用的旧 id 上，没有自动归给任何一条，请人工核对。', 'These later notes or recalls hang on an old id that several old experiences share. They were not assigned to any of them; please check by hand.'), items: pending }
    out(res)
  } else if (cmd === 'changed') {
    // 这一个月里她改过主意的几件事：当时的想法 vs 后来的想法
    const days = Math.max(0, Number(arg('days', '30')) || 30)
    const n = limitArg('limit', 5)
    const rows = changedSince(MEM_DIR, { days, limit: n })
    out({ ok: true, days, items: rows.map((r) => ({ id: r.id, day: r.day, then: r.then, now: r.now, daysAgo: r.daysAgo })) })
  } else if (cmd === 'revise') {
    const id = arg('id')
    const thought = arg('thought')
    if (!id || typeof thought !== 'string' || !thought.trim()) throw inputError('Need --id and --thought (they cannot be blank)（需要 --id 与 --thought（不能是空白））')
    const res = exp.reviseExperience(MEM_DIR, { id, thought, reason: arg('reason', '') || '', feeling: arg('feeling', '') || '' })
    out(res)
  } else if (cmd === 'export') {
    const dir = arg('out')
    if (!dir) throw inputError('Need --out <dir>（需要 --out <目录>）')
    out(doExport(dir))
  } else if (cmd === 'import') {
    const from = arg('from')
    if (!from) throw inputError('Need --from <export-dir>（需要 --from <导出目录>）')
    const into = arg('into')
    if (into !== null && !into.trim()) throw inputError('Give --into a new data root.（--into 要填新的数据根。）')
    const root = into && path.resolve(into)
    const parent = root && path.dirname(path.dirname(root))
    if (root && memoryDir(parent).toLowerCase() === root.toLowerCase()) throw chosen(say('--into 要填数据根，请用 ', '--into needs the data root. Use ') + '--into "' + parent + '"')
    const auto = root && !given && !envDataDir()?.trim()
    // 另存要带上现库的撤回和封存。数据根填错了层级就找不到现库，撤回过的会跟着备份回来，先说清再动手
    if (root && !auto) {
      const where = given ? '--data' : envName('DATA_DIR')
      const missing = !fs.existsSync(MEM_DIR) || !fs.readdirSync(MEM_DIR).length
      // 数据根这会儿够不着（移动硬盘没插，链接断着）时不猜，交给导入去说
      const inside = fs.existsSync(DATA) && memoryState(DATA) !== 'no'
      const right = (missing || inside) && rightRoot()
      if (right) throw chosen(where + say(' 要填数据根，请用 ', ' needs the data root. Use ') + '--data "' + right + '"')
      if (missing && inside) throw chosen(say('这里就是记忆目录，不是数据根：', 'This is a memory directory, not a data root: ') + DATA + say('。' + where + ' 要填的是下面有 plugin-data/biomimetic-memory 的那一层。', '. ' + where + ' needs the folder that contains plugin-data/biomimetic-memory.'))
    }
    const current = auto ? importDataRoot() : DATA
    const receipt = archive.importArchive(from, current && memoryDir(current), {
      force: arg('force') === 'true', into: root ? memoryDir(root) : undefined, dropNewer: arg('drop-newer') === 'true', lang: LANG,
      allowRestoringWithdrawnOrSealed: arg('allow-restoring-withdrawn-or-sealed') === 'true'
    })
    if (root) {
      receipt.into = root
      receipt.note = (receipt.keptSealed ? say('仍封存 ' + receipt.keptSealed + ' 条。', 'Kept ' + receipt.keptSealed + ' sealed. ') : '')
        + (auto && current ? say('撤回和封存是照这里带的：' + current + '。', 'Withdrawals and seals from ' + current + '. ') : '')
        + say('以后命令行加 --data "' + root + '"，或者把程序的数据目录改成它。', 'Use --data "' + root + '" or set your program’s data directory to this path.')
    }
    out(receipt)
  } else if (cmd === 'purge') {
    out(doPurge(String(arg('yes', 'false')) === 'true'))
  } else if (cmd === 'doctor') {
    out(doDoctor())
  } else if (cmd === 'unfinished') {
    const id = arg('id')
    const state = arg('state')
    if (!id || !state) throw inputError('Need --id and --state done|shelved|reopen（需要 --id 与 --state done|shelved|reopen）')
    const res = exp.setUnfinishedState(MEM_DIR, { id, choice: state, note: arg('note', '') || '' })
    out(res)
  } else if (cmd === 'seal' || cmd === 'unseal') {
    // 她不想再被这件事主动提醒：封存。不删除任何东西；想回来就 unseal
    const id = arg('id')
    if (!id) throw inputError('Need --id（需要 --id）')
    const preview = arg('dry-run', 'false')
    const res = exp.setSealed(MEM_DIR, { id, sealed: cmd === 'seal', note: arg('note', '') || '', dryRun: preview === 'true' })
    out(res)
  } else if (cmd === 'recap') {
    // 这几天的事实整理，给她写回想用；不调模型、不下结论
    const days = Number(arg('days', '7'))
    const rc = recapLib.recap(MEM_DIR, { days, asOf: arg('as-of', '') || null })
    out({ ok: true, recap: rc, text: recapLib.renderRecap(rc, { lang: LANG }) })
  } else if (cmd === 'link') {
    // 事后联想：她发现两件事有关，亲手连起来；必须说为什么
    const res = exp.linkExperiences(MEM_DIR, { from: arg('from', '') || '', to: arg('to', '') || '', reason: arg('reason', '') || '' })
    out(res)
  } else if (cmd === 'chapter') {
    // 人生章节：她给一段日子起名字；改名保留旧名；经历按日期自动落进去
    const sub = SUB
    let res
    if (sub === 'open') res = chapterEvents.open(MEM_DIR, { name: arg('name', '') || '', from: arg('from', '') || '', to: arg('to', '') || '', note: arg('note', '') || '' })
    else if (sub === 'rename') res = chapterEvents.rename(MEM_DIR, { id: arg('id', '') || '', name: arg('name', '') || '' })
    else if (sub === 'close') res = chapterEvents.close(MEM_DIR, { id: arg('id', '') || '', to: arg('to', '') || '' })
    else if (sub === 'list') {
      const asOf = arg('as-of', '') || null
      const list = chapterEvents.chapters(MEM_DIR, { until: parseAsOf(asOf) })
      const rows = exp.loadAll(MEM_DIR, { asOf })
      out({ ok: true, ...(asOf ? { asOf } : {}), chapters: list.map((c) => ({ ...c, experiences: rows.filter((r) => (r.chapters || []).some((x) => x.id === c.id)).length })) })
    } else throw inputError('chapter subcommands: open --name .. [--from 2026-11-01 --to ..] / rename --id .. --name .. / close --id .. [--to ..] / list [--as-of ..]（chapter 子命令：open --name .. [--from 2026-11-01 --to ..] / rename --id .. --name .. / close --id .. [--to ..] / list [--as-of ..]）')
    if (res) out(res)
  } else if (cmd === 'unsaid') {
    const sub = SUB
    const chatKey = arg('chat', '').trim()
    if (!chatKey) throw inputError('--chat is required（打开抽屉需要 --chat 指定一对一会话）')
    let res
    if (sub === 'leave') res = unsaid.leaveUnsaid(MEM_DIR, { chatKey, kind: arg('kind', 'draft') || 'draft', text: arg('text', '') || '', reason: arg('reason', '') || '' })
    else if (sub === 'list') res = unsaid.listUnsaid(MEM_DIR, { chatKey, all: String(arg('all', 'false')) === 'true' })
    else if (sub === 'spoken') res = unsaid.markUnsaidSpoken(MEM_DIR, { chatKey, id: arg('id', '') || '' })
    else if (sub === 'discard') res = unsaid.discardUnsaid(MEM_DIR, { chatKey, id: arg('id', '') || '' })
    else throw inputError('unsaid subcommands: leave --kind draft|question|held --text ".." [--reason ..] / list [--all true] / spoken --id .. / discard --id .. (all require --chat)（unsaid 子命令：leave --kind draft|question|held --text ".." [--reason ..] / list [--all true] / spoken --id .. / discard --id ..（均须提供 --chat））')
    out(res)
  } else if (cmd === 'imagined') {
    // 想象的抽屉（0.40）：只出 JSON（成功、失败都是），不做人读渲染——适配器按 JSON 解析，
    // 解析失败会把输出带进异常和日志
    const sub = SUB
    const chatKey = arg('chat', '').trim()
    if (!chatKey) throw inputError('--chat is required（打开抽屉需要 --chat 指定一对一会话）')
    let res
    if (sub === 'leave') res = imagined.leaveImagined(MEM_DIR, { chatKey, text: arg('text', '') || '' })
    else if (sub === 'list') {
      // 0.41：--limit 不是整数时交给库报错（照样出 JSON），不在这里悄悄改成默认
      const limit = arg('limit', null)
      res = imagined.listImagined(MEM_DIR, { chatKey, all: String(arg('all', 'false')) === 'true', limit: limit === null ? undefined : Number(limit), before: arg('before', null) ?? undefined })
    } else if (sub === 'letgo') res = imagined.letGoImagined(MEM_DIR, { chatKey, id: arg('id', '') || '' })
    else throw inputError('imagined subcommands: leave --text ".." / list [--all true] [--limit N] [--before id] / letgo --id .. (all require --chat)（imagined 子命令：leave --text ".." / list [--all true] [--limit N] [--before id] / letgo --id ..（均须提供 --chat））')
    out(res)
  } else if (cmd === 'book') {
    // 她的书：人能读的 Markdown 自传；封存的默认不收；--as-of 导出那时的她
    const bookSealed = String(arg('sealed', 'false')) === 'true'
    const md = book.renderBook(MEM_DIR, { asOf: arg('as-of', '') || null, includeSealed: bookSealed, ...(bookSealed ? { reason: 'cli:book --sealed' } : {}), title: arg('title', '') || undefined, lang: LANG })
    const file = arg('out', '') || ''
    if (file) {
      const target = saveBook(file, md)
      out({ ok: true, file: target, chars: md.length })
    } else out({ ok: true, markdown: md })
  } else if (cmd === 'waking') {
    const chatProvided = options.has('chat')
    const chatRaw = arg('chat', '')
    if (chatProvided && !String(chatRaw || '').trim()) throw inputError('--chat cannot be empty（--chat 不能是空值）')
    const chat = String(chatRaw || '').trim() || 'local:owner'
    // 命令行是显式要看：读不出来照实报错
    const block = waking.buildWakingBlock(DATA, chat, { lang: LANG, strict: true })
    // 打印成功即视为已展示；只想预览不占用今天的额度，加 --peek true
    const shown = block && String(arg('peek', 'false')) !== 'true'
    // 记「展示过」会建出文件夹，可那是打印以后的事，先说好
    if (shown && elsewhere) elsewhere.opening = !elsewhere.hadDir
    out({ ok: true, block })
    if (shown) waking.consumeWaking(DATA, chat)
  } else if (cmd === 'memory') {
    const q = arg('query', '') || ''
    const includeDiary = String(arg('diary', 'false')) === 'true'
    const n = limitArg('limit', 4)
    const rows = n === 0 ? (exp.loadAll(MEM_DIR), []) : mem.recall(MEM_DIR, q, { includeDiary, limit: n })
    out({ ok: true, block: mem.renderBlock(rows, { lang: LANG }) })
  } else if (cmd === 'prompt') {
    const sub = SUB
    if (sub === 'get') out({ ok: true, text: prompt.load(DATA) })
    else if (sub === 'set') out(prompt.save(DATA, arg('text') || '', arg('reason', '') || '', { lang: LANG }))
    else if (sub === 'history') {
      const n = limitArg('limit', 10)
      out({ ok: true, versions: n === 0 ? [] : prompt.history(DATA, n) })
    } else if (sub === 'revert') out(prompt.revert(DATA, arg('version') || '', '', { lang: LANG }))
    else throw inputError('prompt subcommands: get/set/history/revert（prompt 子命令：get/set/history/revert）')
  } else if (cmd === 'settings') {
    const sub = SUB
    if (sub === 'get') out({ ok: true, settings: settingsShown(settings.load(DATA)) })
    else if (sub === 'set') {
      let patch
      try { patch = JSON.parse(arg('json', '{}') || '{}') } catch {}
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw inputError(say('--json 要填 JSON 对象。', '--json must be a JSON object.'))
      }
      // 设置存上了、那件经历没写进去：放在 settings 外面说，别混成一项设置
      const { experienceNotWritten, ...saved } = settings.save(DATA, patch, arg('reason', '') || '', { lang: LANG })
      out({ ok: true, settings: settingsShown(saved), ...(experienceNotWritten ? { experienceNotWritten } : {}) })
    } else throw inputError('settings subcommands: get/set（settings 子命令：get/set）')
  } else {
    out({ ok: false, usage: usage(), error: cmd ? unknownCommand(cmd, Object.keys(CLI_FLAGS), LANG)
      : say('缺少子命令，请看 --help。', 'Missing command. See --help.') })
  }
} catch (e) {
  const failure = writeFailure(e, readsMemory() ? 'READ_FAILED' : 'WRITE_FAILED')
  // 文件系统错误经公共回执隐藏了细节。本地命令仍需给出库生成的恢复指引。
  if (e.code === 'SEARCH_BACKEND_UNSUPPORTED') failure.error = say('这个目录的 memory.sqlite 无法用于查询。', 'Search cannot use the memory.sqlite file in this directory.')
  if (e.code === 'SEARCH_STORE_UNREADABLE' && e.missing) failure.error = say(
    'JSONL 原件比 SQLite 少 ' + e.missing + ' 条记录或事件。请备份整个目录，找齐原件。',
    'JSONL is missing ' + e.missing + ' record(s) or event(s) present in SQLite. Back up the directory and recover the originals.')
  const hint = e.archiveStatus || e.lockHint
  if (hint && !failure.error.includes(hint)) failure.error += ' ' + hint.trim()
  if (e.code === 'IMPORT_WOULD_LOSE') Object.assign(failure, { count: e.count, newest: e.newest })
  if (!e.code && e.archiveOption) {
    failure.code = 'INVALID_INPUT'
    failure.error = e.archiveOption + ': ' + failure.error
  }
  out(failure, e.chosen)
  process.exit(1)
}
