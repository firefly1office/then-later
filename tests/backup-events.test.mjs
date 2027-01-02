import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { copyTree } from '../tools/lib/copy-tree.mjs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpDir, safeRemove } from './_safety.mjs'
import { backup } from './_backup.mjs'
import * as exp from '../packages/core/lib/self-experience.js'
import * as chapter from '../packages/core/lib/chapter-events.js'
import { setFact } from '../packages/core/lib/fact-key.js'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { insertEvent, openDatabase, sqliteAvailable } from '../packages/core/lib/sqlite-store.js'

function setup(t) {
  const root = tmpDir('backup-events-')
  t.after(() => safeRemove(root))
  const data = path.join(root, 'old'), moved = path.join(root, '搬家 副本'), out = path.join(root, '备份')
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  const { id } = exp.addExperience(mem, { text: '云船', unfinished: '缆绳还没收' })
  const { id: to } = exp.addExperience(mem, { text: '灯塔' })
  copyTree(data, moved)
  return { data, moved, out, mem, id, to }
}

for (const kind of ['later', 'recall', 'link', 'chapter', 'unfinished', 'fact', 'tombstone']) test('搬完旧库才写入的事件不能轮换掉 ' + kind, (t) => {
  const { data, moved, out, mem, id, to } = setup(t)
  if (kind === 'later') exp.reviseExperience(mem, { id, thought: '靠岸' })
  if (kind === 'recall') exp.markRecalled(mem, id)
  if (kind === 'link') exp.linkExperiences(mem, { from: id, to, reason: '靠岸' })
  if (kind === 'chapter') chapter.open(mem, { name: '靠岸', from: '2026-01-01' })
  if (kind === 'unfinished') exp.setUnfinishedState(mem, { id, choice: 'done', note: '靠岸' })
  if (kind === 'fact') setFact(mem, { key: '船.停在', value: '靠岸' })
  if (kind === 'tombstone') eraseExperience(mem, { id: to, actor: 'self', reason: '靠岸' })
  const a = backup({ data, out }), b = backup({ data, out })
  const now = backup({ data: moved, out, keep: 1 })
  assert.deepEqual(now.removed, [])
  assert.ok(fs.existsSync(a.dir) && fs.existsSync(b.dir))
  assert.equal(now.keptForEvents, 2)
  assert.match(now.warning, /2 份.*事件.*events/)
  assert.ok(!now.warning.includes('靠岸') && !now.warning.includes(id) && !now.warning.includes(data))
  const full = backup({ data, out, keep: 1 })
  assert.equal(full.removed.length, 3)
  assert.equal(full.warning, undefined)
  assert.equal('keptForEvents' in full, false)
})

test('相同的两次想起只剩一次也保留旧包', (t) => {
  const { data, out, mem, id } = setup(t)
  exp.markRecalled(mem, id)
  const file = path.join(mem, 'recall-events.jsonl')
  const line = fs.readFileSync(file, 'utf8')
  fs.appendFileSync(file, line)
  backup({ data, out })
  fs.writeFileSync(file, line)
  assert.equal(backup({ data, out, keep: 1 }).keptForEvents, 1)
})

test('撤回过的经历，它的后记、想起、关联不算缺：装着原文的旧备份照常轮换掉；别的经历少了事件仍留着', (t) => {
  for (const lost of [false, true]) {
    const { data, out, mem, id, to } = setup(t)
    exp.reviseExperience(mem, { id, thought: '靠岸' })
    exp.markRecalled(mem, id)
    exp.linkExperiences(mem, { from: to, to: id, reason: '同一夜' })
    exp.setUnfinishedState(mem, { id, choice: 'done' })
    setFact(mem, { key: '船.停在', value: '东岸', expId: id })
    exp.reviseExperience(mem, { id: to, thought: '还亮着' })
    const old = backup({ data, out })
    eraseExperience(mem, { id, actor: 'self', reason: '不想留' })
    if (lost) fs.writeFileSync(path.join(mem, 'later-events.jsonl'), '')
    const now = backup({ data, out, keep: 1 })
    assert.equal(fs.existsSync(old.dir), lost)
    assert.equal(now.keptForEvents, lost ? 1 : undefined)
  }
})

test('同一条撤回记录写了两行，新包里剩一行：不算缺', (t) => {
  const { data, out, mem, to } = setup(t)
  eraseExperience(mem, { id: to, actor: 'self', reason: '不想留' })
  const file = path.join(mem, 'tombstones.jsonl')
  const line = fs.readFileSync(file, 'utf8')
  fs.appendFileSync(file, line)
  const old = backup({ data, out })
  fs.writeFileSync(file, line)
  assert.deepEqual(backup({ data, out, keep: 1 }).removed, [path.basename(old.dir)])
})

test('撤回记录丢了：带着它的旧备份留着，找回来以后接着轮换', (t) => {
  const { data, out, mem, to } = setup(t)
  eraseExperience(mem, { id: to, actor: 'self', reason: '不想留' })
  const file = path.join(mem, 'tombstones.jsonl')
  const line = fs.readFileSync(file)
  const old = backup({ data, out })
  safeRemove(file)
  const now = backup({ data, out, keep: 1 })
  assert.equal(now.keptForEvents, 1)
  assert.ok(fs.existsSync(old.dir))
  fs.writeFileSync(file, line)
  assert.equal(backup({ data, out, keep: 1 }).removed.length, 2)
})

test('撤回过的旧 id 名下的事件也不算缺', (t) => {
  const { data, out, mem } = setup(t)
  const file = path.join(mem, 'self-experience.jsonl')
  fs.appendFileSync(file, JSON.stringify({ id: 'exp_new', formerId: 'exp_old', at: '2026-11-04T03:00:00.000Z', day: '2026-11-04', then: { text: '有旧 id 的' } }) + '\n')
  fs.writeFileSync(path.join(mem, 'later-events.jsonl'), JSON.stringify({ id: 'exp_old', at: '2026-11-05T03:00:00.000Z', day: '2026-11-05', thought: '写在旧 id 上', reason: '' }) + '\n')
  const old = backup({ data, out })
  eraseExperience(mem, { id: 'exp_new', actor: 'self', reason: '不想留' })
  assert.equal(fs.readFileSync(path.join(mem, 'later-events.jsonl'), 'utf8').includes('写在旧 id 上'), false)
  assert.deepEqual(backup({ data, out, keep: 1 }).removed, [path.basename(old.dir)])
})

test('撤回那条用过的旧 id，现在归了别的经历：名下的事件少了，照样留着旧备份', (t) => {
  const { data, out, mem } = setup(t)
  const file = path.join(mem, 'self-experience.jsonl'), notes = path.join(mem, 'later-events.jsonl')
  const row = (id, text) => JSON.stringify({ id, formerId: 'exp_old', at: '2026-11-04T03:00:00.000Z', day: '2026-11-04', then: { text } }) + '\n'
  fs.appendFileSync(file, row('exp_new', '有旧 id 的'))
  eraseExperience(mem, { id: 'exp_new', actor: 'self', reason: '不想留' })
  fs.appendFileSync(file, row('exp_next', '后来接着用这个旧 id 的'))
  fs.writeFileSync(notes, JSON.stringify({ id: 'exp_old', at: '2026-11-05T03:00:00.000Z', day: '2026-11-05', thought: '写在旧 id 上', reason: '' }) + '\n')
  const old = backup({ data, out })
  fs.writeFileSync(notes, '')
  assert.equal(backup({ data, out, keep: 1 }).keptForEvents, 1)
  assert.ok(fs.existsSync(old.dir))
})

// 旧包里的后记到底是谁的，照旧包自己的归属认；撤回的到底是不是它，拿原文核
for (const [name, swap] of Object.entries({
  '旧 id 后来换了主人，撤回的是新主人': (row) => row('exp_a', '第一条') + row('exp_x', '接手旧 id 的', 'exp_old'),
  '同一个 id 换了正文以后才撤回': (row) => row('exp_a', '换过的正文', 'exp_old')
})) test('撤回的不是它：唯一带着后记的旧备份留着（' + name + '）', (t) => {
  const { data, out, mem } = setup(t)
  const file = path.join(mem, 'self-experience.jsonl'), notes = path.join(mem, 'later-events.jsonl')
  const row = (id, text, formerId) => JSON.stringify({ id, ...(formerId ? { formerId } : {}), at: '2026-11-04T03:00:00.000Z', day: '2026-11-04', then: { text } }) + '\n'
  fs.writeFileSync(file, row('exp_a', '第一条', 'exp_old'))
  fs.writeFileSync(notes, JSON.stringify({ id: 'exp_old', at: '2026-11-05T03:00:00.000Z', day: '2026-11-05', thought: '第一条的后记', reason: '' }) + '\n')
  const old = backup({ data, out })
  fs.writeFileSync(notes, '')
  fs.writeFileSync(file, swap(row))
  eraseExperience(mem, { id: swap(row).includes('exp_x') ? 'exp_x' : 'exp_a', actor: 'self', reason: '不想留' })
  assert.equal(backup({ data, out, keep: 1 }).keptForEvents, 1)
  assert.ok(fs.existsSync(old.dir))
})

test('文件和 SQLite 双写的库：撤回过的经历名下的事件也不算缺', { skip: !sqliteAvailable() }, (t) => {
  const { data, out, mem } = setup(t)
  const row = { id: 'exp_new', formerId: 'exp_old', at: '2026-11-04T03:00:00.000Z', day: '2026-11-04', then: { text: '有旧 id 的' } }
  const note = { id: 'exp_old', at: '2026-11-05T03:00:00.000Z', day: '2026-11-05', thought: '写在旧 id 上', reason: '' }
  fs.appendFileSync(path.join(mem, 'self-experience.jsonl'), JSON.stringify(row) + '\n')
  fs.writeFileSync(path.join(mem, 'later-events.jsonl'), JSON.stringify(note) + '\n')
  const moved = spawnSync(process.execPath, [fileURLToPath(new URL('../tools/migrate-storage.mjs', import.meta.url)), mem, '--write'], { encoding: 'utf8' })
  assert.equal(moved.status, 0, moved.stderr)
  const old = backup({ data, out })
  eraseExperience(mem, { id: 'exp_new', actor: 'self', reason: '不想留' })
  assert.deepEqual(backup({ data, out, keep: 1 }).removed, [path.basename(old.dir)])
})

test('旧包里只写进 SQLite 的后记也要核对', { skip: !sqliteAvailable() }, (t) => {
  const { data, out, mem, moved, id } = setup(t)
  exp.reviseExperience(mem, { id, thought: '晚风' })
  const file = path.join(mem, 'later-events.jsonl')
  const db = openDatabase(mem, { create: true })
  try { insertEvent(db, 'later', JSON.parse(fs.readFileSync(file, 'utf8'))) } finally { db.close() }
  safeRemove(file)
  backup({ data, out })
  assert.equal(backup({ data: moved, out, keep: 1 }).keptForEvents, 1)
  assert.equal(backup({ data, out, keep: 1 }).kept.length, 1)
})

test('写在经历那行里的「取消」丢了，库里还有也留着旧包；搬去事件文件的不算丢', { skip: !sqliteAvailable() }, (t) => {
  const { data, out, mem } = setup(t)
  const file = path.join(mem, 'self-experience.jsonl')
  const row = { ...JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n')[0]), later: [{ at: '2026-11-03T10:00:00.000Z', day: '2026-11-03', thought: '取消了', reason: '' }] }
  fs.writeFileSync(file, JSON.stringify(row) + '\n')
  const moved = spawnSync(process.execPath, [fileURLToPath(new URL('../tools/migrate-storage.mjs', import.meta.url)), mem, '--write'], { encoding: 'utf8' })
  assert.equal(moved.status, 0, moved.stderr)
  backup({ data, out })
  const { later, ...bare } = row
  fs.writeFileSync(file, JSON.stringify(bare) + '\n')
  const lost = backup({ data, out, keep: 1 })
  assert.equal(lost.keptForEvents, 1)
  assert.deepEqual(lost.removed, [])
  fs.writeFileSync(path.join(mem, 'later-events.jsonl'), JSON.stringify({ id: row.id, ...later[0] }) + '\n')
  assert.equal(backup({ data, out, keep: 1 }).keptForEvents, undefined)
})

const tool = (name, ...args) => {
  const out = spawnSync(process.execPath, [fileURLToPath(new URL('../tools/' + name + '.mjs', import.meta.url)), ...args], { encoding: 'utf8' })
  assert.equal(out.status, 0, out.stdout + out.stderr)
}

test('搬过后记、想起次数再撤回一条：搬之前打的旧包照常轮换，不会一直留着撤回的原文', (t) => {
  const { data, out, mem, id } = setup(t)
  const file = path.join(mem, 'self-experience.jsonl')
  const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  Object.assign(rows[0], { later: [{ at: '2026-11-03T10:00:00.000Z', day: '2026-11-03', thought: '取消了', reason: '' }], recalls: 2, lastRecalledAt: '2026-11-04T10:00:00.000Z' })
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  const packs = [backup({ data, out })]
  tool('migrate-later-events', '--data', data, '--apply')
  packs.push(backup({ data, out }))
  tool('migrate-recall-events', '--data', data, '--apply')
  packs.push(backup({ data, out }))
  eraseExperience(mem, { id, actor: 'self', reason: '不想留' })
  const now = backup({ data, out, keep: 1 })
  assert.deepEqual([now.removed.length, now.warning], [packs.length, undefined])
})

test('搬完后记、还没重新迁库时打的包：重新迁库以后照常轮换，不误报缺失', { skip: !sqliteAvailable() }, (t) => {
  const { data, out, mem } = setup(t)
  const file = path.join(mem, 'self-experience.jsonl'), db = path.join(mem, 'memory.sqlite')
  const row = { ...JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n')[0]), later: [{ at: '2026-11-03T10:00:00.000Z', day: '2026-11-03', thought: '取消了', reason: '' }] }
  fs.writeFileSync(file, JSON.stringify(row) + '\n')
  tool('migrate-storage', mem, '--write')
  tool('migrate-later-events', '--data', data, '--apply')
  backup({ data, out })
  for (const s of ['', '-wal', '-shm']) fs.rmSync(db + s, { force: true })
  tool('migrate-storage', mem, '--write')
  const now = backup({ data, out, keep: 1 })
  assert.deepEqual([now.removed.length, now.keptForEvents, now.warning], [1, undefined, undefined])
})

// 平常读的是 JSONL。那边比库里少，读会停下来叫人去找原件，旧包里可能就是最后一份。丢了末尾一笔、整份空了、整份没了，都照读的那份规矩
for (const kind of ['later', 'recall', 'link', 'chapter', 'unfinished', 'record']) test('迁过库的：JSONL 丢了、库里还有，也留着旧包 ' + kind, { skip: !sqliteAvailable() }, (t) => {
  const { data, out, mem, id, to } = setup(t)
  exp.markRecalled(mem, id)
  exp.linkExperiences(mem, { from: id, to, reason: '靠岸' })
  chapter.open(mem, { name: '靠岸', from: '2026-01-01' })
  exp.setUnfinishedState(mem, { id, choice: 'done', note: '靠岸' })
  exp.reviseExperience(mem, { id, thought: '靠岸' })
  tool('migrate-storage', mem, '--write')
  const file = path.join(mem, kind === 'record' ? 'self-experience.jsonl' : kind + '-events.jsonl')
  const whole = fs.readFileSync(file, 'utf8')
  const ways = {
    '末尾一笔': () => fs.writeFileSync(file, whole.trim().split('\n').slice(0, -1).map((l) => l + '\n').join('')),
    '整份空了': () => fs.writeFileSync(file, ''), '整份没了': () => fs.rmSync(file)
  }
  for (const [how, lose] of Object.entries(ways)) {
    const old = backup({ data, out, keep: 1 })
    lose()
    assert.throws(() => exp.loadAll(mem), { code: 'STORAGE_SOURCE_DIVERGED' }, how)
    const lost = backup({ data, out, keep: 1 })
    assert.deepEqual([lost.removed, fs.existsSync(old.dir)], [[], true], how)
    assert.ok(lost.warning, how)
    assert.ok(!lost.warning.includes('靠岸') && !lost.warning.includes(id), how)
    // 找回来了就照常轮换
    fs.writeFileSync(file, whole)
    const back = backup({ data, out, keep: 1 })
    assert.deepEqual([back.kept.length, back.warning], [1, undefined], how)
  }
})

test('迁过库、两边都好好的：接着记、撤回、解除，旧包照常轮换', { skip: !sqliteAvailable() }, (t) => {
  const { data, out, mem, id, to } = setup(t)
  exp.markRecalled(mem, id)
  exp.linkExperiences(mem, { from: id, to, reason: '靠岸' })
  exp.setUnfinishedState(mem, { id, choice: 'done', note: '靠岸' })
  tool('migrate-storage', mem, '--write')
  backup({ data, out })
  // 迁过库以后平常只写 JSONL，库旧了不算丢
  assert.ok(exp.setUnfinishedState(mem, { id, choice: 'reopen' }).ok)
  exp.addExperience(mem, { text: '又起雾了' })
  let now = backup({ data, out, keep: 1 })
  assert.deepEqual([now.removed.length, now.warning], [1, undefined])
  eraseExperience(mem, { id, actor: 'self', reason: '不想留' })
  now = backup({ data, out, keep: 1 })
  assert.deepEqual([now.removed.length, now.warning], [1, undefined])
})

test('旧包里只写进 SQLite 的结案也要核对', { skip: !sqliteAvailable() }, (t) => {
  const { data, out, mem, moved, id } = setup(t)
  exp.setUnfinishedState(mem, { id, choice: 'done' })
  const file = path.join(mem, 'unfinished-events.jsonl')
  const db = openDatabase(mem, { create: true })
  try { insertEvent(db, 'unfinished', JSON.parse(fs.readFileSync(file, 'utf8'))) } finally { db.close() }
  safeRemove(file)
  backup({ data, out })
  assert.equal(backup({ data: moved, out, keep: 1 }).keptForEvents, 1)
  assert.equal(backup({ data, out, keep: 1 }).kept.length, 1)
})

const line = row => JSON.stringify(row) + '\n'
test('轮换抽屉：两份都少，都点名，不报少了几条；旧包里的坏行不算', t => {
  const { data, out, mem, id } = setup(t)
  const file = kind => path.join(mem, kind + '-events.jsonl')
  const row = { id: 'imag_secret', day: '2026-01-01', at: '2026-01-01T00:00:00Z' }
  exp.markRecalled(mem, id)
  fs.writeFileSync(file('unsaid'), line({ ...row, status: 'spoken' }) + '{}\n')
  fs.writeFileSync(file('imagined'), line({ ...row, imagined: true, act: 'leave', imagining: { text: '纸船' } }) +
    line({ ...row, imagined: true, act: 'letgo' }) + '{}\n')
  backup({ data, out })
  for (const kind of ['recall', 'unsaid', 'imagined']) safeRemove(file(kind))
  safeRemove(path.join(mem, 'self-experience.jsonl')) // 经历也丢了，不能只提醒这一样
  const result = backup({ data, out, keep: 1 })
  assert.equal(result.keptForEvents, 1)
  assert.match(result.warning, /经历/)
  assert.match(result.warning, /Records missing from）：unsaid-events\.jsonl、imagined-events\.jsonl。/)
  assert.doesNotMatch(JSON.stringify(result), /imag_secret|纸船/)
})

for (const kind of ['unsaid', 'imagined']) test('轮换抽屉：重复、改字、整份丢失都要数，回执不带内容和编号 ' + kind, t => {
  const { data, out, mem } = setup(t)
  const name = kind + '-events.jsonl', file = path.join(mem, name)
  const base = { id: 'imag_private', day: '2026-01-01', at: '2026-01-01T00:00:00Z' }
  const open = line(kind === 'unsaid' ? { ...base, kind: 'draft', status: 'open', text: '暗蓝' }
    : { ...base, imagined: true, act: 'leave', imagining: { text: '暗蓝' } })
  const close = line(kind === 'unsaid' ? { ...base, status: 'discarded' } : { ...base, imagined: true, act: 'letgo' })
  const full = open + close + close
  fs.writeFileSync(file, full)
  const old = backup({ data, out })
  for (const next of [open + close, full.replace('暗蓝', '深红'), '']) {
    if (next) fs.writeFileSync(file, next)
    else safeRemove(file)
    const result = backup({ data, out, keep: 1 })
    assert.ok(fs.existsSync(old.dir))
    assert.ok(result.keptForEvents > 0)
    assert.ok(result.warning.includes('Records missing from）：' + name + '。'), result.warning)
    assert.doesNotMatch(result.warning, /events\.jsonl[^、。]*\d/) // 少了几条也不说
    assert.doesNotMatch(JSON.stringify(result), /暗蓝|深红|imag_private/)
  }
  fs.writeFileSync(file, full)
  // 只有改过字的那一包仍有新包里没有的记录。
  assert.equal(backup({ data, out, keep: 1 }).keptForEvents, 1)
})

for (const [kind, row] of Object.entries({
  'notes-to-tomorrow': { day: '2026-01-01', text: '暗蓝' }, autobiography: { event: '暗蓝' },
  'fact-cards': { kind: 'like', value: '暗蓝' }, 'self-actions': { action: '暗蓝', at: 1 }
})) test('轮换整份：丢失或读不出要留，改写和清空照常轮换 ' + kind, t => {
  const { data, out, mem } = setup(t)
  const name = kind + '.jsonl', file = path.join(mem, name)
  const run = () => backup({ data, out, keep: 1 })
  fs.writeFileSync(file, line(row).repeat(2))
  const old = run()
  safeRemove(file)
  for (const next of [null, '{}\n', 'oops\n']) {
    if (next) fs.writeFileSync(file, next)
    const result = run()
    assert.ok(fs.existsSync(old.dir))
    assert.ok(result.warning.includes(name))
    assert.doesNotMatch(result.warning, /暗蓝/)
  }
  for (const next of [line(row).replace('暗蓝', '浅灰'), '', null]) {
    if (next === null) safeRemove(file)
    else fs.writeFileSync(file, next)
    const result = run()
    assert.deepEqual([result.kept.length, result.warning], [1, undefined])
  }
})
