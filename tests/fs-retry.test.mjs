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
