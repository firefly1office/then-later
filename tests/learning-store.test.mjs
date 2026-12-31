// then-later-learning 的存盘：SQLite 一个文件。要 Node.js 22.13 或更新，更早的版本只测「当场说清楚」和 folderStamp。
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { safeRemove, tmpDir } from './_safety.mjs'
import { eraseExperience, sealEvents, selfExperience, unfinishedEvents } from '../packages/core/index.js'
import { exportArchive, importArchive } from '../packages/core/lib/archive.js'
import { createLearner } from '../packages/learning/index.js'
import { folderStamp, sqliteStore } from '../packages/learning/node.js'

const sqlite = await import('node:sqlite').catch(() => null)
const skip = sqlite ? false : '这个版本的 Node.js 没有 node:sqlite'

const owner = { account: 'lamp-bot', chatKey: 'group:studio', person: 'violet' }
const names = ['纸灯', '木刻', '布旗', '陶杯']
const pause = () => new Promise((done) => setTimeout(done, 3))

async function studio(t) {
  const root = tmpDir('learning-store-')
  const dir = join(root, 'memory')
  const file = join(root, 'learning.db')
  const opened = []
  t.after(() => { for (const x of opened) { try { x.close() } catch { /* 用例里自己关过了 */ } } safeRemove(root) })
  const open = {}
  const done = {}
  for (const [i, name] of names.entries()) {
    const later = () => { open[name] = selfExperience.addExperience(dir, { text: name + '的侧面还空着', unfinished: '补上那一笔' }).id }
    const plain = () => { done[name] = selfExperience.addExperience(dir, { text: name + '的底面收好了' }).id }
    for (const write of i % 2 ? [plain, later] : [later, plain]) { write(); await pause() }
  }
  const store = () => { const s = sqliteStore(file); opened.push(s); return s }
  let reads = 0
  const learner = (s, more = {}) => createLearner({ owner, store: s, mode: 'recommend', stamp: () => folderStamp(dir),
    read: () => { reads++; return selfExperience.loadAll(dir) }, ...more })
  const ask = (l, name) => l.ask({ question: '接着做' + name, goal: 'resume', items: [{ id: done[name], score: 1 }, { id: open[name], score: 0.97 }] })
  const teach = (l) => names.slice(0, 3).map((name) => l.result({ forId: ask(l, name).id, target: open[name] }).id)
  return { root, dir, file, open, done, store, learner, ask, teach, reads: () => reads }
}

test('关掉再开，学到的还在；上回给的收据照样能撤', { skip }, async (t) => {
  const s = await studio(t)
  const db = s.store()
  const receipts = s.teach(s.learner(db))
  db.close()
  const again = s.learner(s.store())
  const asked = s.ask(again, '陶杯')
  assert.deepEqual([asked.changed, asked.basis], [true, receipts])
  again.takeBack(receipts[2])
  assert.equal(s.ask(again, '陶杯').changed, false)
})

test('另存和覆盖旧备份都会让撤回的学习结果重新计数，回执提醒再撤回', { skip }, async (t) => {
  const s = await studio(t)
  const withLedger = (dir, run) => {
    const store = sqliteStore(join(dir, 'choices.db'))
    try { return run(createLearner({ owner, store, read: () => selfExperience.loadAll(dir) })) } finally { store.close() }
  }
  const receipt = withLedger(s.dir, l => l.result({ forId: s.ask(l, '纸灯').id, target: s.open.纸灯 }).id)
  const from = exportArchive(s.dir, join(s.root, 'packs')).dir
  withLedger(s.dir, l => l.takeBack(receipt))
  const count = dir => withLedger(dir, l => l.report().goals.resume.results)
  assert.equal(count(s.dir), 0)
  const into = join(s.root, 'copy')
  const copy = importArchive(from, s.dir, { into, lang: 'en' })
  assert.deepEqual([count(into), count(s.dir)], [1, 0])
  const replaced = importArchive(from, s.dir, { force: true, lang: 'zh' })
  assert.equal(count(s.dir), 1)
  assert.match(copy.warning, /learning.*withdraw/i)
  assert.match(replaced.warning, /学习.*撤回.*再撤/)
})

test('没动过记忆目录就不重读；封存、解封、写完、擦掉，下一问就跟上', { skip }, async (t) => {
  const s = await studio(t)
  const l = s.learner(s.store())
  s.teach(l)
  const before = s.reads()
  assert.deepEqual([s.ask(l, '陶杯').changed, s.reads()], [true, before])
  const after = (change, changed) => { change(); assert.equal(s.ask(l, '陶杯').changed, changed) }
  after(() => sealEvents.decide(s.dir, { id: s.open.布旗, action: 'seal' }), false)
  assert.equal(s.reads(), before + 1)
  after(() => sealEvents.decide(s.dir, { id: s.open.布旗, action: 'unseal' }), true)
  after(() => unfinishedEvents.decide(s.dir, { id: s.open.陶杯, choice: 'done' }), false)
  after(() => unfinishedEvents.decide(s.dir, { id: s.open.陶杯, choice: 'reopen' }), true)
  after(() => eraseExperience(s.dir, { id: s.open.布旗, reason: '写错了', actor: 'owner' }), false)
})

test('文件里没有原话，也没有账号；忘掉的一个字节都不剩', { skip }, async (t) => {
  const s = await studio(t)
  const l = s.learner(s.store())
  s.teach(l)
  s.ask(l, '陶杯')
  const has = (text) => readFileSync(s.file).includes(text)
  for (const word of [...names, '侧面', '接着做', ...Object.values(owner)]) assert.ok(!has(word), word)
  assert.ok(has(s.open.木刻) && has(s.open.纸灯))
  l.forget(s.open.木刻)
  assert.deepEqual([has(s.open.木刻), has(s.done.木刻), has(s.open.纸灯)], [false, false, true])
})

test('一个文件里几段对话各学各的', { skip }, async (t) => {
  const s = await studio(t)
  const db = s.store()
  s.teach(s.learner(db))
  for (const change of [{ person: 'lin' }, { chatKey: 'group:harbor' }, { role: 'guest' }]) {
    const other = s.learner(db, { owner: { ...owner, ...change } })
    assert.equal(other.report().goals.resume.results, 0)
    assert.equal(s.ask(other, '陶杯').changed, false)
  }
})

test('刚建好文件就断了电，只剩一个空文件，也照样打得开', { skip }, async (t) => {
  const s = await studio(t)
  writeFileSync(s.file, '')
  const l = s.learner(s.store())
  s.teach(l)
  assert.equal(l.report().goals.resume.results, 3)
})

test('几个进程同时头一回打开、同时往里写，一份都不丢', { skip, timeout: 120_000 }, async (t) => {
  const s = await studio(t)
  const code = `
    import { createLearner } from ${JSON.stringify(new URL('../packages/learning/index.js', import.meta.url).href)}
    import { sqliteStore } from ${JSON.stringify(new URL('../packages/learning/node.js', import.meta.url).href)}
    const [file, me] = process.argv.slice(1)
    const rows = Array.from({ length: 20 }, (_, i) => ({ id: me + '-' + i, at: new Date(1e12 + i * 1000).toISOString(), then: { text: '第' + (i >> 1) + '盏' + me + '灯' } }))
    // 磁盘慢的时候，别人连着写，等满五秒也可能轮不到，那就下回再来。没怎么等就说锁住的，是真毛病，照旧算没过
    async function turn(job) {
      for (let n = 1; ; n++) {
        const from = Date.now()
        try { return job() } catch (error) {
          if (n === 6 || error.code !== 'ERR_SQLITE_ERROR' || Date.now() - from < 4000) throw error
        }
        await new Promise((next) => setTimeout(next, 20 * n))
      }
    }
    while (Date.now() < Number(process.argv[3])) { /* 等到同一刻再动手 */ }
    const store = await turn(() => sqliteStore(file))
    const learner = createLearner({ owner: ${JSON.stringify(owner)}, store, read: () => rows, stamp: () => 1 })
    for (let i = 0; i < 20; i += 2) {
      const asked = await turn(() => {
        const a = learner.ask({ question: me + '灯' + i, goal: 'resume', items: [{ id: me + '-' + i }, { id: me + '-' + (i + 1) }] })
        if (!a.id) throw Object.assign(new Error(a.reason + ' ' + a.code), { code: a.code })
        return a
      })
      await turn(() => learner.result({ forId: asked.id, target: me + '-' + i }))
    }
    store.close()`
  const start = String(Date.now() + 1500)
  const runs = await Promise.all(['甲', '乙', '丙'].map((me) => new Promise((done) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code, s.file, me, start], { stdio: ['ignore', 'ignore', 'pipe'] })
    let err = ''
    child.stderr.on('data', (x) => { err += x })
    child.on('close', (status) => done([status, err]))
  })))
  for (const [status, err] of runs) assert.equal(status, 0, err)
  const raw = new sqlite.DatabaseSync(s.file)
  const { state } = raw.prepare('SELECT state FROM learning_v1').get()
  raw.close()
  assert.equal(JSON.parse(state).asks.filter((x) => x.target).length, 30)
})

test('文件坏了当场说，不当成空的重来', { skip }, async (t) => {
  const s = await studio(t)
  const db = s.store()
  s.teach(s.learner(db))
  db.close()
  const raw = new sqlite.DatabaseSync(s.file)
  raw.exec(`UPDATE learning_v1 SET state = '{'`)
  raw.close()
  assert.throws(() => s.learner(s.store()).report(), SyntaxError)
  writeFileSync(join(s.root, 'not.db'), '这不是一个数据库文件，只是一段字。'.repeat(40))
  assert.throws(() => sqliteStore(join(s.root, 'not.db')))
  rmSync(join(s.root, 'not.db'))
})

test('开错地方当场说；没有 node:sqlite 的版本，说清楚要哪一版', async (t) => {
  for (const bad of ['', '  ', undefined, 'file:x.db']) assert.throws(() => sqliteStore(bad), { code: 'PATH' })
  if (!sqlite) assert.throws(() => sqliteStore(join(tmpDir('learning-old-'), 'x.db')), { code: 'NEEDS_NODE_22' })
  const root = tmpDir('learning-stamp-')
  t.after(() => safeRemove(root))
  assert.equal(folderStamp(join(root, '还没有这个目录')), '')
  const empty = folderStamp(root)
  writeFileSync(join(root, 'a.txt'), '一')
  const one = folderStamp(root)
  assert.notEqual(one, empty)
  assert.equal(folderStamp(root), one)
})
