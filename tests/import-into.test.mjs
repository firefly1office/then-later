import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { copyTree } from '../tools/lib/copy-tree.mjs'
import { tmpDir, safeRemove } from './_safety.mjs'
import { exportArchive, importArchive, importJournalPath, internals } from '../packages/core/lib/archive.js'
import { addExperience, loadAll, setSealed } from '../packages/core/lib/self-experience.js'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { sqliteAvailable, openDatabase, insertRecord, insertEvent, readSnapshot, writeSources, sourceVersions } from '../packages/core/lib/sqlite-store.js'

function setup(t) {
  const root = tmpDir('tl-import-')
  t.after(() => safeRemove(root))
  const mem = path.join(root, 'plugin-data', 'biomimetic-memory')
  const { id } = addExperience(mem, { text: '纸船' })
  return { root, mem, id, pack: () => exportArchive(mem, path.join(root, 'packs')).dir, into: path.join(root, 'restored') }
}

function tree(file) {
  const st = fs.lstatSync(file, { bigint: true })
  if (st.isSymbolicLink()) return [st.mtimeNs, fs.readlinkSync(file)]
  if (st.isFile()) return [st.mtimeNs, fs.readFileSync(file)]
  return [st.mtimeNs, fs.readdirSync(file).sort().map(name => [name, tree(path.join(file, name))])]
}

test('覆盖前拦住新经历，确认舍弃后仍能从旁边的备份找到它', t => {
  const { root, mem, pack } = setup(t)
  const from = pack()
  const { id } = addExperience(mem, { text: '第二条' })
  const before = tree(mem), siblings = fs.readdirSync(path.dirname(mem))
  assert.throws(() => importArchive(from, mem, { force: true }), { code: 'IMPORT_WOULD_LOSE', count: 1 })
  assert.deepEqual(tree(mem), before)
  assert.deepEqual(fs.readdirSync(path.dirname(mem)), siblings)
  const { backup, dropped } = importArchive(from, mem, { force: true, dropNewer: true })
  assert.equal(dropped, 1)
  assert.ok(backup.startsWith(root) && loadAll(backup).some(r => r.id === id))
  assert.equal(loadAll(mem).length, 1)
})

test('现库完整包含备份又多三条，中英文都报条数、最近日期和两条路', t => {
  const { mem, pack } = setup(t)
  const from = pack()
  for (const day of ['2026-08-01', '2026-11-05', '2026-09-02']) {
    fs.appendFileSync(path.join(mem, 'autobiography.jsonl'), JSON.stringify({ day, text: day }) + '\n')
  }
  assert.throws(() => importArchive(from, mem, { force: true }), e => {
    assert.equal(e.count, 3)
    assert.equal(e.newest, '2026-11-05')
    assert.match(e.message, /备份里的，现库都有。覆盖会少 3 条/)
    for (const part of e.message.split('（')) {
      for (const word of ['3', '2026-11-05', '--into', '--drop-newer true']) assert.ok(part.includes(word), part)
    }
    assert.equal(e.message.split('2026-11-05').length, 3)
    return true
  })
})

test('对象键顺序和空格不算差异，重复行和坏行按份数算，缓存不算', t => {
  const { mem, pack } = setup(t)
  const file = path.join(mem, 'autobiography.jsonl')
  fs.writeFileSync(file, '{"day":"2026-01-01","x":{"a":1,"b":2}}\nbad\n')
  const from = pack()
  const line = '{ "x":{"b":2, "a":1}, "day":"2026-01-01" }\r\n'
  fs.writeFileSync(file, line + line + 'bad\r\nbad\r\n')
  fs.writeFileSync(path.join(mem, 'meaning-vectors.v1.jsonl'), '{}\n')
  assert.throws(() => importArchive(from, mem, { force: true }), { code: 'IMPORT_WOULD_LOSE', count: 2 })
})

test('另存一份时说清现库后来多了几条，那几条还在原来的文件夹里', t => {
  const { root, mem, pack, into } = setup(t)
  const from = pack()
  addExperience(mem, { text: '备份以后才记的' })
  const receipt = importArchive(from, mem, { into })
  assert.equal(receipt.onlyInCurrent, 1)
  assert.match(receipt.warning, /这份里的，现库都有。现库里有 1 条这份里没有，最近一条在 \d{4}-\d\d-\d\d/)
  assert.match(receipt.warning, /This copy lacks 1 record/)
  const [en, zh] = ['en', 'zh'].map(lang => importArchive(from, mem, { into: into + '-' + lang, lang }))
  assert.ok(!/\p{Script=Han}/u.test(en.note + en.warning), en.note + en.warning)
  assert.ok(/现库里有 1 条/.test(zh.warning) && !/[a-z]{3}/.test(zh.warning), zh.warning)
  assert.deepEqual([loadAll(into).length, loadAll(mem).length], [1, 2])
  const same = importArchive(exportArchive(mem, path.join(root, 'later')).dir, mem, { into: into + '-2' })
  assert.ok(!('onlyInCurrent' in same) && !same.warning)
})

test('备份和现库各有一条独有的经历，不误称现库更新', t => {
  const { mem, pack } = setup(t)
  const from = pack()
  const file = path.join(mem, 'self-experience.jsonl')
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('纸船', '小船'))
  assert.throws(() => importArchive(from, mem, { force: true }), e => e.count === 1 && !e.message.includes('现库都有'))
})

test('只有撤回时正常恢复，剔掉撤回的正文', t => {
  const { mem, id, pack } = setup(t)
  const from = pack()
  eraseExperience(mem, { id, reason: '撤回', actor: 'self' })
  assert.equal(importArchive(from, mem, { force: true }).skippedTombstoned, 1)
  assert.deepEqual(loadAll(mem), [])
})

for (const fresh of [false, true]) test('备份多出的解封不能打开现库的封存，另存=' + fresh, t => {
  const { root, mem, id, pack, into } = setup(t)
  setSealed(mem, { id })
  const copy = path.join(root, 'copy')
  importArchive(pack(), copy)
  setSealed(copy, { id, sealed: false })
  const from = exportArchive(copy, root).dir
  const target = fresh ? into : mem
  const receipt = importArchive(from, mem, fresh ? { into } : { force: true })
  assert.deepEqual(loadAll(target), [])
  assert.equal(receipt.keptSealed, 1)
  assert.match(fs.readFileSync(path.join(target, 'seal-events.jsonl'), 'utf8'), /import:keep-current-seal/)
  setSealed(target, { id, sealed: false })
  assert.equal(loadAll(target).length, 1)
})

test('新目录不能已存在、是断链、与包或现库互相包含，联接也绕不过', t => {
  const { root, mem, pack, into } = setup(t)
  const from = pack(), broken = path.join(root, 'broken'), link = path.join(root, 'link')
  fs.mkdirSync(into)
  fs.symlinkSync(path.join(root, 'missing'), broken, 'junction')
  fs.symlinkSync(mem, link, 'junction')
  const before = tree(root)
  for (const dest of [into, broken, mem, path.dirname(mem), path.dirname(from), ...[mem, from, link].map(d => path.join(d, 'sub', 'new'))]) {
    assert.throws(() => importArchive(from, mem, { into: dest, force: true }), /overlap|exist|link|包含|存在|联接/i)
    assert.deepEqual(tree(root), before)
  }
})

test('带上现库的撤回和封存，所有原文件、目录和时间戳不变', t => {
  const { mem, id, pack, into } = setup(t)
  const b = addExperience(mem, { text: '灯塔' })
  const from = pack()
  eraseExperience(mem, { id, actor: 'self', reason: '撤回' })
  setSealed(mem, { id: b.id })
  const before = tree(mem)
  const r = importArchive(from, mem, { into })
  assert.equal(r.into, into)
  assert.equal(r.skippedTombstoned, 1)
  assert.equal(r.keptSealed, 0)
  assert.equal(r.warning, undefined)
  assert.deepEqual(tree(mem), before)
  assert.deepEqual(loadAll(into), [])
  assert.equal(loadAll(into, { includeSealed: true, reason: '检查' }).length, 1)
})

for (const continuous of [false, true]) test('安装前现库变化，重试一次，持续变化=' + continuous, t => {
  const { mem, id, pack, into } = setup(t)
  const from = pack()
  let calls = 0
  t.after(() => { internals.beforeInstall = null })
  internals.beforeInstall = () => {
    if (++calls === 1) setSealed(mem, { id })
    else if (continuous) eraseExperience(mem, { id, actor: 'self', reason: '撤回' })
  }
  const restore = () => importArchive(from, mem, { into })
  if (continuous) {
    assert.throws(restore, /变化|变了|changing/)
    assert.ok(!fs.existsSync(into))
  } else {
    restore()
    assert.deepEqual(loadAll(into), [])
  }
  assert.equal(calls, 2)
})

test('拷完第一个文件强杀进程，只留暂存目录，重跑成功并提示核对旧备份', t => {
  const { mem, pack, into } = setup(t)
  fs.writeFileSync(path.join(mem, 'extra'), 'x')
  const before = tree(mem), from = pack()
  const module = new URL('../packages/core/lib/archive.js', import.meta.url).href
  const code = [
    "import fs from 'node:fs'",
    'import { importArchive } from ' + JSON.stringify(module),
    'const copy = fs.copyFileSync',
    "fs.copyFileSync = (...args) => { copy(...args); process.kill(process.pid, 'SIGKILL') }",
    'importArchive(process.argv[1], process.argv[2], { into: process.argv[3] })'
  ].join('\n')
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, from, mem, into], { encoding: 'utf8', timeout: 60000 })
  assert.ok(r.signal === 'SIGKILL' || (process.platform === 'win32' && r.status === 1 && !r.stderr), r.stderr)
  assert.ok(!fs.existsSync(into))
  assert.deepEqual(tree(mem), before)
  const left = fs.readdirSync(path.dirname(into)).filter(n => n.startsWith('restored'))
  assert.equal(left.length, 1)
  assert.match(left[0], /import-stage/)
  const receipt = importArchive(from, null, { into })
  assert.match(receipt.warning, /撤回.*封存.*看得见/)
  assert.ok(JSON.stringify(receipt).includes('把你程序里的记忆目录改成'))
  assert.equal(loadAll(into).length, 1)
})

test('安装前别人先建了目标，原地保留这个空目录', t => {
  const { mem, into, pack } = setup(t)
  const from = pack()
  t.after(() => { internals.beforeRename = null })
  internals.beforeRename = () => fs.mkdirSync(into)
  assert.throws(() => importArchive(from, mem, { into }), /已存在/)
  assert.deepEqual(fs.readdirSync(into), [])
})

test('命令行保留丢失详情，必须明写 true 才能舍弃，支持另存', t => {
  const { root, mem, pack, into } = setup(t)
  const from = pack()
  addExperience(mem, { text: '后来' })
  const run = (...args) => cli('import', '--data', root, '--from', from, ...args)
  const error = run('--force', 'true')
  assert.equal(error.code, 'IMPORT_WOULD_LOSE')
  assert.equal(error.count, 1)
  assert.match(error.error, /\d{4}-\d\d-\d\d/)
  assert.equal(run('--force', 'true', '--drop-newer').ok, false)
  assert.equal(run('--into', into).into, into)
  assert.equal(run('--force', 'true', '--drop-newer', 'true').ok, true)
})

test('覆盖恢复时 SQLite 的行不重复计数，恢复后不必手动重签', { skip: !sqliteAvailable() }, t => {
  const { mem, pack } = setup(t)
  const db = openDatabase(mem, { create: true })
  try {
    insertRecord(db, JSON.parse(fs.readFileSync(path.join(mem, 'self-experience.jsonl'), 'utf8')))
    writeSources(db, sourceVersions(mem))
  } finally { db.close() }
  const from = pack()
  addExperience(mem, { text: '后来' }, { backend: 'sqlite' })
  const before = tree(mem)
  assert.throws(() => importArchive(from, mem, { force: true }), { code: 'IMPORT_WOULD_LOSE', count: 1 })
  assert.deepEqual(tree(mem), before)
  const receipt = importArchive(from, mem, { force: true, dropNewer: true })
  assert.ok(!receipt.needsResign)
  assert.equal(loadAll(mem, { backend: 'sqlite' }).length, 1)
})

for (const mismatch of [false, true]) test('SQLite 逐行一致才能直接用，内容不同=' + mismatch, { skip: !sqliteAvailable() }, t => {
  const { mem, id, pack, into } = setup(t)
  addExperience(mem, { text: '灯塔' })
  const db = openDatabase(mem, { create: true })
  try {
    for (const row of fs.readFileSync(path.join(mem, 'self-experience.jsonl'), 'utf8').trim().split('\n')) {
      insertRecord(db, JSON.parse(mismatch ? row.replace('纸船', '小船') : row))
    }
    writeSources(db, sourceVersions(mem))
  } finally { db.close() }
  const from = pack()
  setSealed(mem, { id })
  const before = tree(mem)
  const restore = () => importArchive(from, mem, { into })
  if (mismatch) {
    // 对不上的库原样留着、不签：文件全都恢复，按 SQLite 读会报过期，不会把两边混着给
    const receipt = restore()
    assert.equal(receipt.needsResign, true)
    assert.match(receipt.warning, /JSONL/)
    assert.deepEqual([loadAll(into).length, loadAll(into, { includeSealed: true, reason: '检查' }).length], [1, 2])
    assert.throws(() => loadAll(into, { backend: 'sqlite' }), { code: 'STORAGE_STALE' })
  } else {
    assert.equal(restore().counts.experiences, 2)
    assert.equal(loadAll(into, { backend: 'sqlite' }).length, 1)
    assert.equal(loadAll(into, { backend: 'sqlite', includeSealed: true, reason: '检查' }).length, 2)
  }
  assert.deepEqual(tree(mem), before)
})

function cli(...args) {
  const result = spawnSync(process.execPath, ['packages/core/bin/cli.mjs', ...args], { encoding: 'utf8', timeout: 60000 })
  assert.ok(result.stdout, result.stderr)
  return JSON.parse(result.stdout)
}

test('照覆盖报错只加 --into 就带走撤回和封存，回执的数据根能直接 read --data', t => {
  const { root, mem, id, pack, into } = setup(t)
  const sealed = addExperience(mem, { text: '灯塔' })
  const visible = addExperience(mem, { text: '岛' })
  const args = ['import', '--data', root, '--from', pack(), '--force', 'true']
  eraseExperience(mem, { id, reason: '撤回', actor: 'self' })
  setSealed(mem, { id: sealed.id })
  addExperience(mem, { text: '后来' })
  const error = cli(...args)
  assert.equal(error.code, 'IMPORT_WOULD_LOSE')
  assert.match(error.error, /--into <新的数据根>/)
  fs.mkdirSync(into)
  const receipt = cli(...args, '--into', into)
  assert.equal(receipt.into, into)
  assert.equal(receipt.skippedTombstoned, 1)
  assert.ok(receipt.note.includes('--data "' + into + '"'))
  for (const data of [receipt.into, root]) {
    if (data === root) assert.ok(cli(...args, '--drop-newer', 'true').ok)
    assert.deepEqual(cli('read', '--data', data).items.map(r => r.id), [visible.id])
    assert.deepEqual(cli('read', '--data', data, '--sealed', 'true').items.map(r => r.id).sort(), [visible.id, sealed.id].sort())
  }
})

test('现库缺失或空才提示自行检查，库函数和命令行传错层级都指出正确路径', t => {
  const { root, mem, pack, into } = setup(t)
  const from = pack(), empty = path.join(root, 'empty')
  fs.mkdirSync(empty)
  for (const [i, live] of [undefined, null, '', empty, empty + '-missing'].entries()) {
    assert.match(importArchive(from, live, { into: into + i }).warning, /撤回.*封存.*看得见/)
  }
  fs.writeFileSync(path.join(empty, 'unknown'), 'x')
  assert.throws(() => importArchive(from, empty, { into }), /不像记忆目录/)
  assert.throws(() => importArchive(from, root, { into }), e => e.message.includes(mem))
  const args = ['import', '--data', root, '--from', from, '--into']
  assert.ok(cli(...args, path.join(into, 'plugin-data', 'biomimetic-memory')).error.includes(into))
  assert.equal(cli(...args, into, '--current', mem).ok, false)
  assert.ok(!fs.existsSync(into))
  const env = { ...process.env, THEN_LATER_DATA_DIR: into, WHALE_DATA_DIR: '' }
  const first = spawnSync(process.execPath, ['packages/core/bin/cli.mjs', 'import', '--from', from, '--into', into], { env, encoding: 'utf8', timeout: 60000 })
  assert.match(JSON.parse(first.stdout).warning, /撤回.*封存.*看得见/)
  assert.equal(cli('read', '--data', into).items.length, 1)
})

function database(mem, fill) {
  const db = openDatabase(mem, { create: true })
  try { fill(db); writeSources(db, sourceVersions(mem)) } finally { db.close() }
}

test('只在 SQLite 的经历、后记也拦覆盖，同一后记两边有一份和两份只算两份', { skip: !sqliteAvailable() }, t => {
  const { mem, pack, into } = setup(t)
  const from = pack()
  const extra = { ...JSON.parse(fs.readFileSync(path.join(mem, 'self-experience.jsonl'))), id: 'exp_db' }
  const later = { id: extra.id, thought: '余音', day: '2026-12-20' }
  fs.writeFileSync(path.join(mem, 'later-events.jsonl'), JSON.stringify(later) + '\n')
  database(mem, db => {
    insertRecord(db, extra)
    for (let i = 0; i < 2; i++) insertEvent(db, 'later', later)
    insertEvent(db, 'later', { ...later, thought: '另一条' })
  })
  const before = tree(mem)
  assert.throws(() => importArchive(from, mem, { force: true }), { code: 'IMPORT_WOULD_LOSE', count: 4 })
  assert.equal(importArchive(from, mem, { into }).onlyInCurrent, 4)
  assert.deepEqual(tree(mem), before)
  assert.ok(!fs.readdirSync(into).some(s => s.startsWith('.current-')))
})

test('只在 SQLite 的行内封存也保留，随库中经历撤回的后记不算丢失', { skip: !sqliteAvailable() }, t => {
  const { mem, id, pack, into, root } = setup(t)
  const from = pack(), file = path.join(mem, 'self-experience.jsonl')
  const row = JSON.parse(fs.readFileSync(file))
  const gone = path.join(root, 'gone')
  importArchive(from, gone)
  eraseExperience(gone, { id, reason: '撤回', actor: 'self' })
  fs.truncateSync(file)
  const later = { id, thought: '随撤回走', day: '2026-12-20' }
  fs.writeFileSync(path.join(mem, 'later-events.jsonl'), JSON.stringify(later) + '\n')
  database(mem, db => { insertRecord(db, { ...row, sealed: { at: row.at } }); insertEvent(db, 'later', later) })
  assert.equal(importArchive(from, mem, { into }).keptSealed, 1)
  assert.deepEqual(loadAll(into), [])
  database(mem, db => db.prepare('UPDATE records SET json = ?').run(JSON.stringify(row)))
  const newer = exportArchive(gone, root).dir
  assert.equal(importArchive(newer, mem, { into: into + '-2' }).onlyInCurrent, undefined)
})

test('只剩封存账时备份的解封无效，旧 id 对应几条经历时拒绝猜归属', t => {
  const { mem, id, pack, into } = setup(t)
  setSealed(mem, { id })
  const file = path.join(mem, 'self-experience.jsonl'), log = path.join(mem, 'seal-events.jsonl')
  const seal = fs.readFileSync(log)
  setSealed(mem, { id, sealed: false })
  const from = pack()
  fs.truncateSync(file)
  fs.writeFileSync(log, seal)
  assert.equal(importArchive(from, mem, { into }).keptSealed, 1)
  assert.deepEqual(loadAll(into), [])
  for (const key of ['one', 'two']) fs.appendFileSync(file, JSON.stringify({ id: key, formerId: id, then: { text: key } }) + '\n')
  const ambiguous = exportArchive(mem, path.dirname(from), { name: 'ambiguous' }).dir
  fs.truncateSync(file)
  assert.throws(() => importArchive(ambiguous, mem, { into: into + '-2' }), /分不清/)
})

test('现库换了 id 后才封存，备份里还是旧 id 也要补封', t => {
  const { mem, id, pack, into } = setup(t)
  const from = pack(), file = path.join(mem, 'self-experience.jsonl')
  const row = JSON.parse(fs.readFileSync(file))
  fs.writeFileSync(file, JSON.stringify({ ...row, id: 'exp_modern', formerId: id }) + '\n')
  setSealed(mem, { id })
  assert.equal(importArchive(from, mem, { into }).keptSealed, 1)
  assert.deepEqual(loadAll(into), [])
})

for (const replace of [false, true]) test('现库在' + (replace ? '改名前被同名目录替换' : '重试前消失') + '不能当空库继续', t => {
  const { mem, id, pack, into } = setup(t)
  const from = pack()
  eraseExperience(mem, { id, actor: 'self', reason: '撤回' })
  const hook = replace ? 'beforeRename' : 'beforeInstall'
  t.after(() => { internals[hook] = null })
  internals[hook] = () => {
    internals[hook] = null
    fs.renameSync(mem, mem + '-old')
    if (replace) fs.mkdirSync(mem)
  }
  assert.throws(() => importArchive(from, mem, { into }), /现库目录.*消失.*替换/)
  assert.ok(!fs.existsSync(into))
})

for (const source of ['现库', '备份']) test(source + '墓碑和封存账的坏字节、半行都要报原文件和行号', t => {
  for (const name of ['tombstones.jsonl', 'seal-events.jsonl']) for (const torn of [false, true]) {
    const { mem, id, pack, into } = setup(t)
    const before = source === '现库' && pack()
    if (name.startsWith('tomb')) eraseExperience(mem, { id, actor: 'self', reason: '撤回' })
    else setSealed(mem, { id })
    const file = path.join(mem, name), bytes = fs.readFileSync(file)
    bytes[bytes.indexOf(id)] = 255
    fs.writeFileSync(file, Buffer.concat([Buffer.from('\n'), torn ? Buffer.from('{"id":') : bytes]))
    const from = before || pack()
    assert.throws(() => importArchive(from, before ? mem : null, { into }), e =>
      e.message.includes(source) && e.message.includes(name) && /第 2 行/.test(e.message))
    assert.ok(!fs.existsSync(into))
  }
})

test('备份只剩撤回 id 的后记，JSONL 和 SQLite 一起剔', { skip: !sqliteAvailable() }, t => {
  const { root, mem, id, into } = setup(t)
  const src = path.join(root, 'src')
  fs.mkdirSync(src)
  const note = { id, thought: '无主后记', day: '2026-09-11' }
  fs.writeFileSync(path.join(src, 'later-events.jsonl'), JSON.stringify(note) + '\n')
  database(src, db => insertEvent(db, 'later', note))
  eraseExperience(mem, { id, reason: '撤回', actor: 'self' })
  const receipt = importArchive(exportArchive(src, root).dir, mem, { into })
  assert.equal(receipt.purged.sqliteEvents, 1)
  assert.equal(fs.readFileSync(path.join(into, 'later-events.jsonl'), 'utf8'), '')
  assert.equal(readSnapshot(into).events.later.rows.length, 0)
})

test('半行后记有撤回 id 才剔，不相关的坏行保留', t => {
  const { mem, id, pack, into } = setup(t)
  fs.writeFileSync(path.join(mem, 'later-events.jsonl'), '{"other":\n{"id":"' + id + '","thought":"撤回原文')
  const from = pack()
  fs.truncateSync(path.join(mem, 'later-events.jsonl'))
  eraseExperience(mem, { id, reason: '撤回', actor: 'self' })
  importArchive(from, mem, { into })
  assert.equal(fs.readFileSync(path.join(into, 'later-events.jsonl'), 'utf8'), '{"other":\n')
})

test('带墓碑即使删零行也重写 SQLite，清掉空闲页里的原文', { skip: !sqliteAvailable() }, t => {
  const { root, mem, id, into } = setup(t)
  const src = path.join(root, 'src'), marker = 'free_page_7820'
  const row = JSON.parse(fs.readFileSync(path.join(mem, 'self-experience.jsonl')))
  fs.mkdirSync(src)
  database(src, db => {
    db.exec('PRAGMA secure_delete=OFF')
    insertRecord(db, { ...row, then: { text: marker.repeat(5000) } })
    db.exec('DELETE FROM records')
    assert.ok(db.prepare('PRAGMA freelist_count').get().freelist_count > 0)
  })
  const module = new URL('../packages/core/lib/archive.js', import.meta.url).href
  const code = 'import { exportArchive } from ' + JSON.stringify(module) + '; exportArchive(process.argv[1], process.argv[2], { name: "raw" })'
  const child = spawnSync(process.execPath, ['--no-experimental-sqlite', '--input-type=module', '-e', code, src, root], { encoding: 'utf8', timeout: 60000 })
  assert.equal(child.status, 0, child.stderr)
  const from = path.join(root, 'raw')
  assert.ok(fs.readFileSync(path.join(from, 'memory.sqlite')).includes(marker))
  eraseExperience(mem, { id, reason: '撤回', actor: 'self' })
  importArchive(from, mem, { into })
  assert.ok(!fs.readFileSync(path.join(into, 'memory.sqlite')).includes(marker))
  assert.equal(readSnapshot(into).records.rows.length, 0)
})

test('大整数和指数按原行比，字符串里的数字不影响对象比较', t => {
  const { mem, pack } = setup(t)
  const file = path.join(mem, 'autobiography.jsonl')
  fs.writeFileSync(file, '{"n":9007199254740992}\n{"n":null}\n{"n":100}\n{"note":"1e500"}\n')
  const from = pack()
  fs.writeFileSync(file, '{"n":9007199254740993}\n{"n":1e500}\n{"n":1E+2}\n{ "note": "1e500" }\n')
  assert.throws(() => importArchive(from, mem, { force: true }), { code: 'IMPORT_WOULD_LOSE', count: 3 })
})

for (const moved of [false, true]) test('覆盖在挪走旧目录' + (moved ? '后发现改写，回滚' : '前发现追加，停下') + '保住日记', t => {
  const { mem, pack } = setup(t)
  const file = 'autobiography.jsonl'
  fs.writeFileSync(path.join(mem, file), '1\n')
  const from = pack(), rename = fs.renameSync
  let moves = 0
  t.mock.method(fs, 'renameSync', (src, dest) => {
    rename(src, dest)
    if (src === mem) {
      moves++
      if (moved) {
        fs.writeFileSync(path.join(dest, file), '2\n')
        fs.utimesSync(path.join(dest, file), 10, 10)
      }
    }
  })
  t.after(() => { internals.beforeInstall = null })
  if (!moved) internals.beforeInstall = () => fs.appendFileSync(path.join(mem, file), '2\n')
  assert.throws(() => importArchive(from, mem, { force: true, dropNewer: true }), /记录变了/)
  assert.equal(moves, Number(moved))
  assert.equal(fs.readFileSync(path.join(mem, file), 'utf8'), moved ? '2\n' : '1\n2\n')
  assert.deepEqual(fs.readdirSync(path.dirname(mem)), [path.basename(mem)])
})

test('另存不占用中断的导入现场，安装前才出现的日志也拦', t => {
  const { mem, pack, into } = setup(t)
  const from = pack()
  t.after(() => { internals.beforeRename = null })
  for (const late of [false, true]) {
    const target = into + late, journal = importJournalPath(target)
    const interrupt = () => fs.writeFileSync(journal, '{}')
    if (late) internals.beforeRename = interrupt
    else interrupt()
    assert.throws(() => importArchive(from, mem, { into: target }), /先完成上次恢复/)
    assert.ok(!fs.existsSync(target))
    assert.equal(fs.readFileSync(journal, 'utf8'), '{}')
  }
})

test('最近日期跳过不存在的日子，依次读 at、date 和毫秒 ts', t => {
  const { mem, pack } = setup(t)
  const from = pack()
  for (const [row, newest] of [
    [{ day: '2026-99-32', at: '2026-07-16T12:00:00Z' }, '2026-07-16'],
    [{ day: '2026-02-29', at: '坏', date: '2026-07-17' }, '2026-07-17'],
    [{ ts: Date.parse('2026-07-18T06:00:00Z') }, '2026-07-18']
  ]) {
    fs.writeFileSync(path.join(mem, 'fact-cards.jsonl'), JSON.stringify(row) + '\n')
    assert.throws(() => importArchive(from, mem, { force: true }), { code: 'IMPORT_WOULD_LOSE', newest })
  }
})

test('复制现库 SQLite 失败仍报 IMPORT_STORAGE_DIVERGED 并保留原因', t => {
  const { mem, pack, into } = setup(t)
  const from = pack()
  fs.mkdirSync(path.join(mem, 'memory.sqlite'))
  for (const opts of [{ force: true }, { into }]) {
    assert.throws(() => importArchive(from, mem, opts), e => e.code === 'IMPORT_STORAGE_DIVERGED' && !!e.cause?.code)
  }
})

test('另存不漏掉主目录的现库，多库时列全路径要求 --data', t => {
  const { root, mem, pack, into, id } = setup(t)
  const from = pack(), home = path.join(root, 'home')
  const env = { ...process.env, HOME: home, USERPROFILE: home, THEN_LATER_DATA_DIR: '', WHALE_DATA_DIR: '' }
  const run = (...args) => {
    const r = spawnSync(process.execPath, [path.resolve('packages/core/bin/cli.mjs'), ...args], { cwd: root, env, encoding: 'utf8', timeout: 60000 })
    assert.ok(r.stdout, r.stderr)
    return JSON.parse(r.stdout)
  }
  const roots = [path.join(home, '.then-later/data'), path.join(home, '.whale-memory/data'), path.join(root, 'data')]
  const restore = n => run('import', '--from', from, '--into', into + n)
  assert.ok(restore(0).warning)
  setSealed(mem, { id })
  for (const [i, dir] of roots.entries()) {
    copyTree(mem, path.join(dir, 'plugin-data/biomimetic-memory'))
    const r = restore(i + 1)
    if (!i) {
      assert.ok(r.note.includes('撤回和封存是照这里带的：' + dir))
      assert.deepEqual(run('read', '--data', r.into).items, [])
      assert.deepEqual(run('read', '--sealed', 'true').items, [])
    } else {
      assert.match(r.error, /--data/)
      for (const candidate of roots.slice(0, i + 1)) assert.ok(r.error.includes(candidate))
      assert.ok(!fs.existsSync(into + (i + 1)))
    }
  }
})

test('另存不越过现库中断现场，入口、重试前和改名前都停', t => {
  for (const hook of ['', 'beforeInstall', 'beforeRename']) {
    const { mem, pack, id, into } = setup(t)
    const from = pack()
    const interrupt = () => {
      fs.mkdirSync(mem + '.pre-import-old')
      fs.mkdirSync(mem + '.import-stage-new')
      fs.writeFileSync(importJournalPath(mem), '{}')
    }
    if (hook) internals[hook] = () => {
      internals[hook] = null
      if (hook === 'beforeInstall') setSealed(mem, { id })
      interrupt()
    }
    else interrupt()
    try { assert.throws(() => importArchive(from, mem, { into }), /先完成上次恢复/) }
    finally { if (hook) internals[hook] = null }
    assert.ok(!fs.existsSync(into))
    assert.equal(fs.readFileSync(importJournalPath(mem), 'utf8'), '{}')
  }
})

test('另存不把现库、墓碑、封存账的断链当作缺失', t => {
  const { mem, pack, into } = setup(t)
  const from = pack()
  for (const file of [path.join(mem, 'tombstones.jsonl'), path.join(mem, 'seal-events.jsonl'), mem]) {
    if (file === mem) fs.renameSync(mem, mem + '-offline')
    fs.symlinkSync(mem + '-missing', file, 'junction')
    try {
      assert.throws(() => importArchive(from, mem, { into }), e => e.message.includes(path.basename(file)) && /断/.test(e.message))
      assert.ok(!fs.existsSync(into))
    } finally { fs.unlinkSync(file) }
  }
})

test('演练剔掉撤回半行后不抵消前一条坏行，仍提醒文件末尾', async t => {
  const { mem, pack, id } = setup(t)
  addExperience(mem, { text: '留下' })
  eraseExperience(mem, { id, actor: 'self', reason: '撤回' })
  fs.writeFileSync(path.join(mem, 'later-events.jsonl'), '{"broken":}\n{"id":"' + id + '","thought":"半行')
  const { restoreCheck } = await import('../packages/core/lib/ops/restore-check.js')
  const r = restoreCheck({ from: pack() })
  assert.match(r.checks.find(c => c.name === '事件文件没有坏行').detail, /later-events.jsonl 1 行/)
  assert.ok(r.checks.some(c => c.name === '文件末尾' && c.detail.includes('没写完')))
  assert.equal(r.verdict, '不可恢复')
})

for (const source of ['现库', '备份']) test(source + '两端当前或旧 id 不一致时拒绝合并身份', { skip: !sqliteAvailable() }, t => {
  for (const change of ['当前', '旧']) {
    const { mem, id, pack, into } = setup(t)
    const row = JSON.parse(fs.readFileSync(path.join(mem, 'self-experience.jsonl')))
    const clean = source === '现库' && pack()
    database(mem, db => insertRecord(db, { ...row, id: change === '当前' ? 'modern' : id, formerId: change === '当前' ? id : 'older' }))
    const from = clean || pack(), before = tree(mem)
    for (const opts of [{ into }, { force: true, dropNewer: true }]) {
      assert.throws(() => importArchive(from, clean ? mem : into, opts), e =>
        e.code === 'IMPORT_STORAGE_DIVERGED' && e.message.includes(source) && /核对.*JSONL.*memory.sqlite/.test(e.message))
    }
    assert.deepEqual(tree(mem), before)
    assert.ok(!fs.existsSync(into))
  }
})

test('正文缺失时备份里的解封不能露出后记和事实', async t => {
  const { mem, pack, id, into } = setup(t)
  const later = await import('../packages/core/lib/later-events.js')
  const facts = await import('../packages/core/lib/fact-key.js')
  const { reviseExperience } = await import('../packages/core/lib/self-experience.js')
  reviseExperience(mem, { id, thought: '后记' })
  facts.setFact(mem, { expId: id, key: 'test.color', value: '青' })
  setSealed(mem, { id })
  const log = path.join(mem, 'seal-events.jsonl'), seal = fs.readFileSync(log)
  setSealed(mem, { id, sealed: false })
  fs.truncateSync(path.join(mem, 'self-experience.jsonl'))
  const from = pack()
  fs.writeFileSync(log, seal)
  for (const opts of [{ into }, { force: true }]) {
    assert.equal(importArchive(from, mem, opts).keptSealed, 1)
    assert.deepEqual(later.list(opts.into || mem), [])
    assert.deepEqual(facts.currentFacts(opts.into || mem), [])
  }
})

test('备份缺旧 id 时仍封住旧键的后记', async t => {
  const { mem, id, pack, into } = setup(t)
  const file = path.join(mem, 'self-experience.jsonl'), row = JSON.parse(fs.readFileSync(file))
  fs.writeFileSync(path.join(mem, 'later-events.jsonl'), JSON.stringify({ id, thought: '旧后记', day: row.day }) + '\n')
  fs.writeFileSync(file, JSON.stringify({ ...row, id: 'modern' }) + '\n')
  const from = pack()
  fs.writeFileSync(file, JSON.stringify({ ...row, id: 'modern', formerId: id }) + '\n')
  setSealed(mem, { id: 'modern' })
  assert.equal(importArchive(from, mem, { into }).keptSealed, 1)
  assert.deepEqual((await import('../packages/core/lib/later-events.js')).list(into), [])
})

test('墓碑省略 ids 时仍认独占旧键的后记和半行，保留共享和歧义键', t => {
  const { mem, id, pack, into } = setup(t)
  const file = path.join(mem, 'self-experience.jsonl'), row = JSON.parse(fs.readFileSync(file))
  fs.writeFileSync(file, JSON.stringify({ ...row, formerId: 'old_key' }) + '\n')
  eraseExperience(mem, { id, actor: 'self', reason: '撤回' })
  const log = path.join(mem, 'tombstones.jsonl'), mark = JSON.parse(fs.readFileSync(log))
  delete mark.ids
  mark.basis.shared = ['shared_key']
  mark.ambiguousIds = ['unclear_key']
  fs.writeFileSync(log, JSON.stringify(mark) + '\n')
  const kept = '{"id":"shared_key"\n{"id":"unclear_key"\n'
  fs.writeFileSync(path.join(mem, 'later-events.jsonl'), kept + '{"id":"old_key"}\n{"id":"old_key"')
  importArchive(pack(), null, { into })
  assert.equal(fs.readFileSync(path.join(into, 'later-events.jsonl'), 'utf8'), kept)
})

test('没有主库时非空 WAL 阻止另存和覆盖，零字节不拦', t => {
  const { mem, pack, into } = setup(t)
  const from = pack(), wal = path.join(mem, 'memory.sqlite-wal')
  fs.writeFileSync(wal, 'WAL')
  for (const opts of [{ into }, { force: true }]) assert.throws(() => importArchive(from, mem, opts), /memory.sqlite-wal/)
  const orphan = exportArchive(mem, path.dirname(from), { name: 'wal-only' }).dir
  assert.throws(() => importArchive(orphan, null, { into }), /memory.sqlite-wal/)
  fs.truncateSync(wal)
  assert.ok(importArchive(from, mem, { into }).ok)
})

test('SQLite 未知事件逐行计数，经历和后记的坏字节不抵消替换字符', { skip: !sqliteAvailable() }, t => {
  const { mem, pack, into, id } = setup(t)
  const file = path.join(mem, 'self-experience.jsonl')
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('纸船', '�'))
  const note = { id, thought: '�', day: '2026-01-01' }
  fs.writeFileSync(path.join(mem, 'later-events.jsonl'), JSON.stringify(note) + '\n')
  const from = pack()
  database(mem, db => {
    insertRecord(db, JSON.parse(fs.readFileSync(file)))
    insertEvent(db, 'later', note)
    for (const table of ['records', 'events']) {
      const raw = Buffer.from(db.prepare('SELECT json FROM ' + table).get().json)
      const i = raw.indexOf('�')
      db.prepare('UPDATE ' + table + ' SET json=CAST(? AS TEXT)').run(Buffer.concat([raw.subarray(0, i), Buffer.from([255]), raw.subarray(i + 3)]))
    }
    for (let i = 0; i < 2; i++) db.prepare('INSERT INTO events(kind,json) VALUES (?,?)').run('unknown', '{"day":"2035-05-06"}')
  })
  assert.equal(importArchive(from, mem, { into }).onlyInCurrent, 4)
  assert.throws(() => importArchive(from, mem, { force: true }), { code: 'IMPORT_WOULD_LOSE', count: 4, newest: '2035-05-06' })
})

test('备份墓碑不能扣掉现库还认领的旧键后记及其日期', t => {
  const { mem, id, pack, into } = setup(t)
  const file = path.join(mem, 'self-experience.jsonl'), row = JSON.parse(fs.readFileSync(file))
  eraseExperience(mem, { id, actor: 'self', reason: '撤回' })
  const from = pack()
  fs.unlinkSync(path.join(mem, 'tombstones.jsonl'))
  fs.writeFileSync(file, JSON.stringify({ ...row, id: 'modern', formerId: id }) + '\n')
  fs.writeFileSync(path.join(mem, 'later-events.jsonl'), JSON.stringify({ id, thought: '新后记', day: '2030-03-30' }) + '\n')
  assert.equal(importArchive(from, mem, { into }).onlyInCurrent, 2)
  assert.throws(() => importArchive(from, mem, { force: true }), { code: 'IMPORT_WOULD_LOSE', count: 2, newest: '2030-03-30' })
})

test('超过十五位有效数字的小数按原行比，前导零和字符串不误计', t => {
  const { mem, pack } = setup(t)
  const file = path.join(mem, 'autobiography.jsonl')
  fs.writeFileSync(file, '{"n":9007199254740991}\n[0.1234567890123456]\n[0.000123456789012345]\n["1234567890123456"]\n')
  const from = pack()
  fs.writeFileSync(file, '{"n":9007199254740991.1}\n[ 0.1234567890123456 ]\n[ 0.000123456789012345 ]\n[ "1234567890123456" ]\n')
  assert.throws(() => importArchive(from, mem, { force: true }), { code: 'IMPORT_WOULD_LOSE', count: 2 })
})

test('日期字段有尾巴、时间无效或类型错误时回退到下个字段', t => {
  const { mem, pack } = setup(t)
  const from = pack()
  for (const day of ['2026-08-19x', '2026-08-19T99:99:99Z', '2026-08-19-01', ['2026-08-19'], '2026-02-29T05:00:00Z']) {
    fs.writeFileSync(path.join(mem, 'autobiography.jsonl'), JSON.stringify({ day, at: '2026-07-01T05:00:00+08:00' }))
    assert.throws(() => importArchive(from, mem, { force: true }), { code: 'IMPORT_WOULD_LOSE', newest: '2026-07-01' })
  }
})

test('手写重复键按原行比较，转义和嵌套也不能少算，恢复原文后可重试', t => {
  const { mem, pack, into } = setup(t)
  const file = path.join(mem, 'autobiography.jsonl')
  const original = [
    '{"x":0,"x":1}',
    '{"a":[{"x":0,"\\u0078":1}]}',
    '{"a":0,"a":1}',
    JSON.stringify({ a: { x: 1 }, b: { x: 2 }, text: '"x":0,"x":1' })
  ]
  const current = [
    '{"x":2,"x":1}',
    '{"a":[{"x":1}]}',
    '{ "a":0,"a":1}',
    JSON.stringify({ text: '"x":0,"x":1', b: { x: 2 }, a: { x: 1 } })
  ]
  const write = lines => fs.writeFileSync(file, lines.join('\n') + '\n')
  write(original)
  const from = pack()
  write(current)
  assert.equal(importArchive(from, mem, { into }).onlyInCurrent, 3)
  assert.throws(() => importArchive(from, mem, { force: true }), { code: 'IMPORT_WOULD_LOSE', count: 3 })
  assert.equal(fs.readFileSync(file, 'utf8'), current.join('\n') + '\n')
  write(original)
  importArchive(from, mem, { force: true })
  assert.equal(fs.readFileSync(file, 'utf8'), original.join('\n') + '\n')
  assert.deepEqual(loadAll(mem).map(r => r.then.text), ['纸船'])
})
