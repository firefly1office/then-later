// 早先写在经历行里的后记，迁库以后再用工具搬进事件日志；搬完那份日志漏拷了、少了一行，要看得出来。
// 不然她读到的只剩「约好周六去看灯塔」，没有哪里说少了「取消了」，而库里其实还留着那句。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import * as exp from '../packages/core/lib/self-experience.js'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { checkFileSources } from '../packages/core/lib/sqlite-store.js'
import { migrate, rollback } from '../tools/migrate-later-events.mjs'
import { tmpDir } from './_safety.mjs'

const sq = (name, fn) => test(name, { skip: !process.getBuiltinModule?.('node:sqlite') && '要 node:sqlite' }, fn)
const toStore = fileURLToPath(new URL('../tools/migrate-storage.mjs', import.meta.url))
const at = (n) => '2026-11-0' + n + 'T10:00:00.000Z'
const note = (n, thought, extra) => ({ at: at(n), day: at(n).slice(0, 10), thought, reason: '', ...extra })
const row = (id, text, later) => ({ id, at: at(1), day: at(1).slice(0, 10), then: { text }, later })

function seed(rows = [
  row('a', '约好周六去看灯塔', [note(2, '改成周日了'), note(3, '灯塔取消了，不去了')]),
  row('b', '买了一把旧伞', [note(4, '伞其实漏雨')])
]) {
  const dataDir = tmpDir('moved-'), dir = path.join(dataDir, 'plugin-data', 'biomimetic-memory')
  const file = path.join(dir, 'self-experience.jsonl'), log = path.join(dir, 'later-events.jsonl')
  fs.mkdirSync(dir, { recursive: true })
  const put = (target, list) => fs.writeFileSync(target, list.map((r) => JSON.stringify(r) + '\n').join(''))
  const get = (target) => fs.readFileSync(target, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  put(file, rows)
  execFileSync(process.execPath, [toStore, dir, '--write'], { stdio: 'pipe' })
  return { dataDir, dir, file, log, put, get, read: () => exp.loadAll(dir).map((r) => r.later.map((l) => l.thought)) }
}
const lost = (missing) => ({ code: 'STORAGE_SOURCE_DIVERGED', missing })

sq('搬完没动的照常读；丢一行、整份漏拷，都拦下来报条数', () => {
  const s = seed()
  const before = s.read()
  const out = migrate({ dataDir: s.dataDir, apply: true })
  assert.deepEqual([out.ok, out.eventsCreated], [true, 3], JSON.stringify(out))
  assert.equal(checkFileSources(s.dir), 'differs')
  assert.deepEqual(s.read(), before)
  const all = s.get(s.log)
  s.put(s.log, all.filter((r) => !r.thought.includes('取消')))
  assert.throws(s.read, lost(1))
  fs.rmSync(s.log)
  assert.throws(s.read, lost(3))
  // 找回来就好；换了序、改了字、后来又写了一笔，都照常
  s.put(s.log, [...all].reverse().map((r) => ({ ...r, thought: r.thought + '。' })).concat({ id: 'b', ...note(5, '补好了') }))
  assert.equal(s.read()[1].length, 2)
})

sq('搬完以后才把行改了字、撤回了一件、又退回去，都不误拦', () => {
  const s = seed()
  const out = migrate({ dataDir: s.dataDir, apply: true })
  s.put(s.file, s.get(s.file).map((r) => ({ ...r, then: { text: r.then.text + '！' } })))
  assert.equal(s.read().length, 2)
  const gone = seed()
  migrate({ dataDir: gone.dataDir, apply: true })
  const erased = eraseExperience(gone.dir, { id: 'a', actor: 'self', reason: '不想留' })
  assert.equal(erased.ok, true, JSON.stringify(erased))
  assert.deepEqual(gone.read(), [['伞其实漏雨']])
  const back = seed()
  const want = back.read(), done = migrate({ dataDir: back.dataDir, apply: true })
  rollback({ dataDir: back.dataDir, backup: done.backup, eventsBackup: done.eventsBackup })
  assert.deepEqual(back.read(), want)
  assert.ok(out.ok)
})

sq('搬完才迁的库，再把后记退回行里：说的还是同一笔，不算少', () => {
  const s = seed()
  for (const name of fs.readdirSync(s.dir)) if (name.startsWith('memory.sqlite')) fs.rmSync(path.join(s.dir, name))
  const want = s.read(), done = migrate({ dataDir: s.dataDir, apply: true })
  execFileSync(process.execPath, [toStore, s.dir, '--write'], { stdio: 'pipe' })
  rollback({ dataDir: s.dataDir, backup: done.backup, eventsBackup: done.eventsBackup })
  assert.deepEqual(s.read(), want)
})

// 搬到一半断了：日志和回执写好了，经历行还没换上去。这时候迁的库，同一笔在行里和日志里各有一份
for (const [name, extra, left] of [['整行搬走的', [], [2, 0]], ['整行要留着、日志里的得撤出来的', [note(5, '', { feeling: ['怅然'] })], [0, 2]]]) {
  sq('断在半路时迁的库，接着搬完照常读，丢了照报：' + name, () => {
    const s = seed([row('a', '约好周六去看灯塔', [note(2, '改成周日了'), note(3, '灯塔取消了，不去了'), ...extra])])
    const moved = [note(2, '改成周日了'), note(3, '灯塔取消了，不去了')].map((n) => ({ id: 'a', ...n }))
    s.put(s.log, moved)
    const sha = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex')
    fs.writeFileSync(path.join(s.dir, 'later-events-migration-receipt.json'),
      JSON.stringify({ version: 2, sourceHash: sha(s.file), eventsHash: sha(s.log), events: moved }) + '\n')
    for (const f of fs.readdirSync(s.dir)) if (f.startsWith('memory.sqlite')) fs.rmSync(path.join(s.dir, f))
    execFileSync(process.execPath, [toStore, s.dir, '--write'], { stdio: 'pipe' })
    const out = migrate({ dataDir: s.dataDir, apply: true })
    assert.deepEqual([out.ok, out.eventsMatched ?? 0, out.eventsRemoved ?? 0], [true, ...left], JSON.stringify(out))
    assert.equal(s.read()[0].filter(Boolean).length, 2)
    if (extra.length) s.put(s.file, s.get(s.file).map((r) => ({ ...r, later: r.later.filter((l) => !l.thought.includes('取消')) })))
    else s.put(s.log, s.get(s.log).filter((r) => !r.thought.includes('取消')))
    assert.throws(s.read, lost(1))
  })
}

sq('缺时刻的、只写了感受的留在行里；以前的工具把它们挪走或丢掉过的目录照常读', () => {
  const bare = { thought: '没写时刻的' }, felt = note(3, '', { feeling: ['怅然'] })
  const s = seed([row('a', '约好周六去看灯塔', [bare, note(2, '改成周日了')]), row('b', '买了一把旧伞', [felt, note(4, '伞其实漏雨')])])
  assert.equal(s.read().flat().length, 4)
  // 很早的工具把缺时刻的借经历的时刻搬走；0.51.0 把只写感受的丢了
  s.put(s.log, [{ id: 'a', ...note(1, '没写时刻的') }, { id: 'a', ...note(2, '改成周日了') }, { id: 'b', ...note(4, '伞其实漏雨') }])
  s.put(s.file, s.get(s.file).map(({ later, ...rest }) => rest))
  assert.equal(s.read().flat().length, 3)
  s.put(s.log, s.get(s.log).slice(1))
  assert.throws(s.read, lost(1))
})
