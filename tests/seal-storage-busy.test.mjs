import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { once } from 'node:events'
import { addExperience, loadAll, setSealed } from '../packages/core/lib/self-experience.js'
import { openDatabase, sqliteAvailable, writeSources, sourceVersions } from '../packages/core/lib/sqlite-store.js'
import { arena, waitFor } from './_contend.mjs'
import { tmpDir, safeRemove } from './_safety.mjs'
import { checkSealStorage } from '../packages/core/lib/seal-storage.js'

// 让写连接保持打开，避免只读连接自己创建 WAL 也改变版本键。
function fixture(t) {
  const dir = tmpDir('seal-check-')
  let db
  t.after(() => {
    db?.close()
    safeRemove(dir)
  })
  const { id } = addExperience(dir, { text: '虚构渡船' })
  db = openDatabase(dir, { create: true })
  const log = path.join(dir, 'seal-events.jsonl')
  const seal = JSON.stringify({ id, action: 'seal' })
  function close() {
    db.close()
    db = null
  }
  return { dir, db, log, seal, id, close }
}

function onSealQuery(t, during) {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const prepare = DatabaseSync.prototype.prepare
  let reads = 0
  t.mock.method(DatabaseSync.prototype, 'prepare', function (sql, ...args) {
    if (sql.includes("kind = 'seal'")) during(++reads)
    return prepare.call(this, sql, ...args)
  })
  return () => reads
}

test('封存核对中连变三次，第四次读到最新封存，只缓存稳定结果', { skip: !sqliteAvailable() }, (t) => {
  const { dir, log, seal } = fixture(t)
  t.mock.method(performance, 'now', () => 0)
  const reads = onSealQuery(t, (n) => {
    if (n <= 3) fs.appendFileSync(log, n === 3 ? seal + '\n' : '\n')
  })
  assert.deepEqual(loadAll(dir), [])
  assert.equal(checkSealStorage(dir).jsonl.length, 1)
  assert.equal(reads(), 4)
})

test('封存核对中一直变，读满八次报 STORE_BUSY，不缓存未核成的结果', { skip: !sqliteAvailable() }, (t) => {
  const { dir, log } = fixture(t)
  t.mock.method(performance, 'now', () => 0)
  const wait = t.mock.method(Atomics, 'wait', () => 'timed-out')
  let changing = true
  const reads = onSealQuery(t, () => {
    if (changing) fs.appendFileSync(log, '\n')
  })
  assert.throws(() => loadAll(dir), { code: 'STORE_BUSY', message: /记忆库正忙.*请稍后重试/ })
  assert.equal(reads(), 8)
  assert.deepEqual(wait.mock.calls.map(call => call.arguments[3]), [10, 10, 10, 10, 10, 10])
  changing = false
  assert.equal(loadAll(dir).length, 1)
  assert.equal(reads(), 9)
})

for (const closed of [false, true]) {
  test(`封存历史真分叉，写连接${closed ? '已关闭' : '仍打开'}，完整重读一次就拒读`, { skip: !sqliteAvailable() }, (t) => {
    const { dir, db, log, seal, id, close } = fixture(t)
    db.prepare("INSERT INTO events (kind, json) VALUES ('seal', ?)").run(seal)
    fs.writeFileSync(log, JSON.stringify({ id, action: 'unseal' }) + '\n')
    if (closed) close() // 首次只读打开可能创建 WAL，这次也算一次核对。
    const reads = onSealQuery(t, () => {})
    assert.throws(() => loadAll(dir), { code: 'STORAGE_SEAL_DIVERGED', relation: 'diverged' })
    assert.equal(reads(), 2)
  })
}

test('封存历史真分叉，第二次核对中途日志变化，第三次稳定后按分叉拒读', { skip: !sqliteAvailable() }, (t) => {
  const { dir, db, log, seal, id } = fixture(t)
  t.mock.method(performance, 'now', () => 0)
  db.prepare("INSERT INTO events (kind, json) VALUES ('seal', ?)").run(seal)
  fs.writeFileSync(log, JSON.stringify({ id, action: 'unseal' }) + '\n')
  const reads = onSealQuery(t, (n) => {
    if (n === 2) fs.appendFileSync(log, '\n')
  })
  assert.throws(() => loadAll(dir), { code: 'STORAGE_SEAL_DIVERGED', relation: 'diverged' })
  assert.equal(reads(), 3)
})

test('封存核对本身耗尽重试时间，不再开下一轮', { skip: !sqliteAvailable() }, (t) => {
  const { dir, log } = fixture(t)
  let now = 0
  t.mock.method(performance, 'now', () => now)
  const reads = onSealQuery(t, () => {
    fs.appendFileSync(log, '\n')
    now += 250
  })
  assert.throws(() => checkSealStorage(dir), { code: 'STORE_BUSY' })
  assert.equal(reads(), 2)
})

test('库里的封存行损坏，核对期间日志也在变，仍按坏行拒读', { skip: !sqliteAvailable() }, (t) => {
  const { dir, db, log } = fixture(t)
  db.exec("INSERT INTO events (kind, json) VALUES ('seal', '{}')")
  const reads = onSealQuery(t, () => fs.appendFileSync(log, '\n'))
  assert.throws(() => loadAll(dir), { code: 'STORAGE_SEAL_UNVERIFIABLE', storeBad: 1 })
  assert.equal(reads(), 2)
})

test('SQLite 忙或查询失败仍只试两次，不加等待', { skip: !sqliteAvailable() }, (t) => {
  const { dir } = fixture(t)
  let errcode = 261 // SQLITE_BUSY_RECOVERY
  const reads = onSealQuery(t, () => { throw Object.assign(new Error('查询失败'), { errcode }) })
  const wait = t.mock.method(Atomics, 'wait')
  assert.throws(() => loadAll(dir), { code: 'STORE_BUSY' })
  assert.equal(reads(), 2)
  errcode = 11 // SQLITE_CORRUPT
  assert.throws(() => loadAll(dir), { code: 'STORAGE_SEAL_UNVERIFIABLE', message: /查询失败/ })
  assert.equal(reads(), 4)
  assert.equal(wait.mock.callCount(), 0)
})

test('另一进程短暂占用 SQLite 时，等到能核对封存历史再读', { skip: !sqliteAvailable() }, async (t) => {
  const { root, start } = arena(t)
  const dir = path.join(root, 'mem')
  const db = openDatabase(dir, { create: true })
  try { writeSources(db, sourceVersions(dir)) } finally { db.close() }
  const options = { backend: 'sqlite' }
  const { id } = addExperience(dir, { text: '虚构盐湖' }, options)
  assert.ok(setSealed(dir, { id }, options).ok)
  const open = addExperience(dir, { text: '虚构渡船' }, options)
  const child = start(`
    import fs from 'node:fs'
    import { waitFor } from './tests/_contend.mjs'
    import { openDatabase } from './packages/core/lib/sqlite-store.js'
    const dir = process.argv[1]
    const db = openDatabase(dir)
    db.exec('PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE')
    fs.writeFileSync(dir + '.ready', '')
    waitFor(dir + '.query')
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30)
    db.exec('ROLLBACK')
    db.close()
  `, dir)
  waitFor(dir + '.ready')
  assert.throws(() => loadAll(dir), (error) =>
    error.code === 'STORE_BUSY' && /try again/i.test(error.message) && /重试/.test(error.message) &&
    !error.message.includes(root) && !error.message.includes('虚构'))
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const prepare = DatabaseSync.prototype.prepare
  try {
    // 从核对真正发起时算占用时间，避免把进程启动时间算进去。
    DatabaseSync.prototype.prepare = function (...args) {
      DatabaseSync.prototype.prepare = prepare
      fs.writeFileSync(dir + '.query', '')
      return prepare.apply(this, args)
    }
    assert.deepEqual(loadAll(dir).map((row) => row.id), [open.id])
  } finally {
    DatabaseSync.prototype.prepare = prepare
  }
  assert.equal((await once(child, 'exit'))[0], 0)
})
