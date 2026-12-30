import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { tmpDir, safeRemove } from './_safety.mjs'
import { withFileLock } from '../packages/core/lib/file-lock.js'

function fixture(t) {
  const root = tmpDir('tl-retry-')
  t.after(() => safeRemove(root))
  return root
}

function fail(t, method, when, code = 'EBUSY') {
  const original = fs[method]
  return t.mock.method(fs, method, (...args) => {
    if (when(...args)) throw Object.assign(new Error(code), { code })
    return original(...args)
  }).mock
}

function warnings(t) {
  const lines = []
  t.mock.method(console, 'warn', (...args) => lines.push(args.join(' ')))
  return lines
}

for (const fault of ['read', 'remove', 'changed']) {
  test('放锁失败后核对令牌再试 ' + fault, t => {
    const lock = path.join(fixture(t), '.write.lock')
    const owner = path.join(lock, 'owner.json')
    const lines = warnings(t)
    const run = fn => withFileLock(lock, fn, { timeoutMs: 10 })
    const faults = []
    assert.equal(run(() => {
      if (fault === 'read') faults.push(fail(t, 'readFileSync', p => p === owner))
      else for (const method of ['renameSync', 'rmSync']) faults.push(fail(t, method, p => p === lock))
      return 42
    }), 42)
    for (const f of faults) f.restore()
    if (fault === 'changed') {
      const changed = { ...JSON.parse(fs.readFileSync(owner)), token: 'other' }
      fs.writeFileSync(owner, JSON.stringify(changed))
      assert.throws(() => run(assert.fail), { code: 'LOCK_TIMEOUT' })
      assert.deepEqual(JSON.parse(fs.readFileSync(owner)), changed)
    } else assert.equal(run(() => 43), 43)
    assert.ok(lines.some(line => line.includes(lock)))
  })
}

test('建锁失败和立刻再试均提示空锁路径和回收期限', t => {
  const lock = path.join(fixture(t), '.write.lock')
  const run = () => withFileLock(lock, () => 42, { staleMs: 12345, timeoutMs: 15, pollMs: 1 })
  const write = fail(t, 'writeFileSync', p => p === path.join(lock, 'owner.json'), 'ENOSPC')
  const remove = fail(t, 'rmSync', p => p === lock, 'ENOTEMPTY')
  const check = code => assert.throws(run, e => e.code === code && e.message.includes(lock) && /12345/.test(e.message))
  check('ENOSPC')
  write.restore()
  remove.restore()
  check('LOCK_TIMEOUT')
  fs.utimesSync(lock, 0, 0)
  assert.equal(run(), 42)
})

import { exportArchive, importArchive, recoverImport, verifyArchive } from '../packages/core/lib/archive.js'

function archiveFiles(t) {
  const root = fixture(t)
  const target = path.join(root, 'mem')
  fs.mkdirSync(target)
  fs.writeFileSync(path.join(target, 'entry'), 'new')
  const pack = exportArchive(target, root).dir
  fs.writeFileSync(path.join(target, 'entry'), 'old')
  const install = () => importArchive(pack, target, { force: true })
  return { target, install, root, journal: target + '.import-journal.json' }
}

test('导入换名和回滚都失败，恢复接回旧库并报告清理残留', t => {
  const { target, install, journal } = archiveFiles(t)
  const rename = fail(t, 'renameSync', (_, dest) => dest === target)
  let message
  assert.throws(install, e => { message = e.message; return true })
  const { stage, backup } = JSON.parse(fs.readFileSync(journal))
  const failed = recoverImport(target)
  assert.equal(failed.action, 'restore-failed')
  for (const text of [message, failed.error]) {
    for (const p of [target, stage, backup, journal]) assert.ok(text.includes(p), text)
    assert.match(text, /旧库/)
  }
  rename.restore()
  const remove = fail(t, 'rmSync', p => p === stage || p === journal)
  const result = recoverImport(target)
  assert.equal(result.action, 'restored-backup')
  assert.deepEqual(result.leftovers, [stage, journal])
  assert.match(result.warning, /已还原/)
  assert.equal(fs.readFileSync(path.join(target, 'entry'), 'utf8'), 'old')
  remove.restore()
  recoverImport(target)
  assert.ok(!fs.existsSync(stage) && !fs.existsSync(journal))
})

test('已安装但日志没删掉，保留并指出旧库', t => {
  const { target, install, journal } = archiveFiles(t)
  const remove = fail(t, 'rmSync', p => p === journal)
  const receipt = install()
  assert.equal(receipt.ok, true)
  assert.deepEqual(receipt.leftovers, [journal])
  assert.match(receipt.warning, /已装好/)
  assert.ok(receipt.warning.includes(receipt.backup))
  remove.restore()
  recoverImport(target)
  assert.ok(!fs.existsSync(journal))
  assert.equal(fs.readFileSync(path.join(receipt.backup, 'entry'), 'utf8'), 'old')
})

test('导出失败点名没清掉的半包，另存可重试', t => {
  const { target, root } = archiveFiles(t)
  const partial = path.join(root, 'partial')
  const write = fail(t, 'writeFileSync', p => String(p).endsWith('manifest.json'), 'ENOSPC')
  const remove = fail(t, 'rmSync', p => p === partial)
  assert.throws(() => exportArchive(target, root, { name: 'partial' }), e => e.message.includes(partial))
  write.restore()
  remove.restore()
  verifyArchive(exportArchive(target, root, { name: 'again' }).dir)
})

import { backup } from '../packages/core/lib/ops/backup.js'

function memory(t) {
  const root = fixture(t)
  const data = path.join(root, 'data')
  const dir = path.join(data, 'plugin-data', 'biomimetic-memory')
  fs.mkdirSync(dir, { recursive: true })
  return { root, data, dir }
}

test('轮换逐包报告删除失败，新包可校验，解除后继续轮换', t => {
  const { root, data } = memory(t)
  const run = keep => backup({ data, out: path.join(root, 'out'), keep })
  const old = run(0).dir
  const other = run(0).dir
  const remove = fail(t, 'rmSync', p => p === old, 'ENOTEMPTY')
  const receipt = run(1)
  assert.equal(receipt.ok, true)
  verifyArchive(receipt.dir)
  assert.deepEqual(receipt.removalFailed, [old])
  assert.deepEqual(receipt.removed, [path.basename(other)])
  assert.ok(receipt.warning.includes(old) && receipt.warning.includes(receipt.dir))
  remove.restore()
  assert.ok(run(1).removed.includes(path.basename(old)))
})
