import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tmpDir, safeRemove } from './_safety.mjs'
import { backup } from './_backup.mjs'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { importArchive, verifyArchive } from '../packages/core/lib/archive.js'
import { insertRecord, openDatabase, sqliteAvailable } from '../packages/core/lib/sqlite-store.js'
import { addExperience, loadAll } from '../packages/core/lib/self-experience.js'

function setup(t) {
  const root = tmpDir('rotation-')
  t.after(() => safeRemove(root))
  const data = path.join(root, 'data'), out = path.join(root, 'out')
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  const row = addExperience(mem, { text: '虚构的纸船' })
  return { out, mem, row, file: path.join(mem, 'self-experience.jsonl'), pack: () => backup({ data, out, keep: 1 }) }
}

test('两个 keep=1 交错：清单刚写完就打第二份，双方都不能删对方', t => {
  const { pack, out } = setup(t)
  const write = fs.writeFileSync
  let second
  t.mock.method(fs, 'writeFileSync', (file, ...args) => {
    const result = write(file, ...args)
    if (typeof file === 'string' && file.startsWith(out + path.sep) && path.basename(file) === 'manifest.json') {
      t.mock.restoreAll()
      second = pack()
    }
    return result
  })
  const first = pack()
  assert.notEqual(first.dir, second.dir)
  for (const r of [first, second]) {
    assert.deepEqual(r.removed, [])
    verifyArchive(r.dir)
  }
})

test('单独跑 keep=1 照常轮换，旧包名字里的时间更晚也一样', t => {
  const { pack, out } = setup(t)
  const old = 'memory-backup-2099-01-01T00-00-00-000Z'
  fs.renameSync(pack().dir, path.join(out, old))
  const r = pack()
  assert.deepEqual(r.removed, [old])
  assert.deepEqual(r.kept, [path.basename(r.dir)])
  assert.equal(r.warning, undefined)
  assert.deepEqual(fs.readdirSync(out), r.kept)
  verifyArchive(r.dir)
})

for (const hours of [1, 25]) test('强行停掉留下的标记：' + hours + ' 小时前的也不删那一份' + (hours < 24 ? '' : '，回执说一声'), t => {
  const { pack, out } = setup(t)
  const old = path.basename(pack().dir)
  const mark = path.join(out, '.' + old + '.busy')
  fs.mkdirSync(mark)
  const at = new Date(Date.now() - hours * 3600000)
  fs.utimesSync(mark, at, at)
  const r = pack()
  assert.deepEqual(r.removed, [])
  assert.ok(fs.existsSync(mark))
  verifyArchive(path.join(out, old))
  if (hours < 24) assert.equal(r.warning, undefined)
  else assert.ok(r.warning.includes(path.basename(mark)), r.warning)
})

test('刚看见标记，对方正好收尾删掉：这一次备份照样打完', t => {
  const { pack, out } = setup(t)
  const old = path.basename(pack().dir)
  const mark = path.join(out, '.' + old + '.busy')
  fs.mkdirSync(mark)
  const { statSync } = fs
  t.mock.method(fs, 'statSync', (p, ...args) => {
    if (p === mark && fs.existsSync(mark)) fs.rmdirSync(mark)
    return statSync(p, ...args)
  })
  assert.deepEqual(pack().removed, [old])
})

test('标记一时删不掉，备份照样算成功', t => {
  const { pack } = setup(t)
  const { rmdirSync } = fs
  t.mock.method(fs, 'rmdirSync', (p, ...args) => {
    if (String(p).endsWith('.busy')) throw Object.assign(Error('busy'), { code: 'EPERM' })
    return rmdirSync(p, ...args)
  })
  verifyArchive(pack().dir)
})

for (const kind of ['换稿后撤回', '两条撤回记录互相矛盾', '原稿撤回']) test('无后记：' + kind, t => {
  const { pack, mem, file, row, out } = setup(t)
  const old = pack()
  if (kind === '换稿后撤回') fs.writeFileSync(file, JSON.stringify({ ...row, then: { ...row.then, text: '改稿' } }) + '\r\n')
  assert.ok(eraseExperience(mem, { id: row.id, actor: 'self', reason: '测试' }).ok)
  if (kind === '两条撤回记录互相矛盾') {
    const marks = path.join(mem, 'tombstones.jsonl')
    fs.appendFileSync(marks, JSON.stringify({ ...JSON.parse(fs.readFileSync(marks)), hash: '0'.repeat(64) }) + '\n')
  }
  if (kind !== '原稿撤回') {
    assert.throws(() => importArchive(old.dir, mem, { into: path.join(out, 'copy') }), { code: 'IMPORT_TOMBSTONE_UNCERTAIN' })
  }
  const r = pack()
  if (kind === '原稿撤回') {
    assert.deepEqual(r.removed, [path.basename(old.dir)])
    assert.equal(r.warning, undefined)
  } else {
    assert.deepEqual(r.removed, [])
    assert.ok(r.kept.includes(path.basename(old.dir)))
    verifyArchive(old.dir)
    assert.match(r.warning, /撤回/)
    assert.ok(!r.warning.includes(row.id) && !r.warning.includes(row.then.text))
  }
})

function withNotes(t) {
  const { row, file, ...rest } = setup(t)
  const note = { at: row.at, day: row.day, thought: '周四出发', feeling: ['高兴'] }
  const write = later => fs.writeFileSync(file, JSON.stringify({ ...row, later }) + '\n')
  const event = { id: row.id, at: note.at, day: note.day, thought: note.thought, reason: '', feeling: note.feeling }
  const log = () => fs.writeFileSync(path.join(rest.mem, 'later-events.jsonl'), JSON.stringify(event) + '\n')
  return { ...rest, row, note, write, log }
}

for (const kind of ['整条丢失', '少一条重复的', '只改了感受', '只剩事件文件里的同一条']) test('行内后记：' + kind, t => {
  const { pack, note, write, log } = withNotes(t)
  if (kind === '只剩事件文件里的同一条') log()
  write(kind === '少一条重复的' ? [note, note] : [note])
  const old = pack()
  assert.deepEqual(loadAll(old.dir)[0].later[0], note)
  if (kind === '少一条重复的') write([note])
  else if (kind === '只改了感受') write([{ ...note, feeling: ['紧张'] }])
  else write([])
  const r = pack()
  assert.deepEqual(r.removed, [])
  assert.equal(r.keptForEvents, 1)
  assert.ok(r.warning && !r.warning.includes(note.thought))
  verifyArchive(old.dir)
})

test('行内后记：SQLite 里的少了也留，双写同一条只算一次', { skip: !sqliteAvailable() }, t => {
  const { mem, row, pack, note, write } = withNotes(t)
  const db = openDatabase(mem, { create: true })
  try { insertRecord(db, { ...row, later: [note] }) } finally { db.close() }
  pack()
  const file = path.join(mem, 'memory.sqlite')
  const saved = fs.readFileSync(file)
  fs.unlinkSync(file)
  assert.deepEqual(pack().removed, [])
  fs.writeFileSync(file, saved)
  write([note])
  const both = pack()
  fs.unlinkSync(file)
  assert.deepEqual(pack().removed, [path.basename(both.dir)])
})

for (const kind of ['追加', '搬到事件文件', '整条撤回']) test('行内后记照常轮换：' + kind, t => {
  const { pack, mem, row, note, write, log } = withNotes(t)
  write([note])
  const old = pack()
  if (kind === '追加') write([note, { ...note, thought: '改到周五' }])
  if (kind === '搬到事件文件') {
    write([])
    log()
  }
  if (kind === '整条撤回') assert.ok(eraseExperience(mem, { id: row.id, actor: 'self', reason: '测试' }).ok)
  const r = pack()
  assert.deepEqual(r.removed, [path.basename(old.dir)])
  assert.equal(r.warning, undefined)
})
