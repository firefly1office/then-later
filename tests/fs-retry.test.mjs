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

import { addExperience } from '../packages/core/lib/self-experience.js'

let bookCalls = 0
async function bookCli(t, data, target) {
  const saved = { argv: process.argv, exitCode: process.exitCode }
  const exit = t.mock.method(process, 'exit', () => {}).mock
  const log = t.mock.method(console, 'log', () => {}).mock
  try {
    process.argv = [process.execPath, 'memory-cli.mjs', 'book', '--data', data, '--out', target]
    await import('../packages/core/bin/memory-cli.mjs?book=' + (++bookCalls))
    return JSON.parse(log.calls.at(-1).arguments[0])
  } finally {
    Object.assign(process, saved)
    exit.restore()
    log.restore()
  }
}

test('Markdown 写到一半盘满保住旧稿，重试后权限不变', async t => {
  const { root, data, dir } = memory(t)
  addExperience(dir, { text: '新的一章' })
  const target = path.join(root, 'book.md')
  fs.writeFileSync(target, '手改的旧稿', { mode: 0o600 })
  const mode = fs.statSync(target).mode
  const write = fs.writeFileSync
  const fault = t.mock.method(fs, 'writeFileSync', (p, content, opts) => {
    if (!String(content).includes('新的一章')) return write(p, content, opts)
    write(p, String(content).slice(0, 8), opts)
    throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
  }).mock
  assert.equal((await bookCli(t, data, target)).ok, false)
  assert.equal(fs.readFileSync(target, 'utf8'), '手改的旧稿')
  assert.deepEqual(fs.readdirSync(root).sort(), ['book.md', 'data'])
  fault.restore()
  assert.equal((await bookCli(t, data, target)).ok, true)
  assert.match(fs.readFileSync(target, 'utf8'), /新的一章/)
  assert.equal(fs.statSync(target).mode, mode)
  const link = path.join(root, 'second.md')
  fs.linkSync(target, link)
  const before = fs.readFileSync(target)
  assert.equal((await bookCli(t, data, link)).ok, false)
  assert.deepEqual(fs.readFileSync(target), before)
  assert.equal(fs.statSync(link).ino, fs.statSync(target).ino)
})

test('Markdown 更新链接指向的普通文件，保留符号链接', async t => {
  const { root, data, dir } = memory(t)
  addExperience(dir, { text: '书里的字' })
  const file = path.join(root, 'draft.md')
  const link = path.join(root, 'book.md')
  fs.writeFileSync(file, '旧稿')
  try { fs.symlinkSync(file, link, 'file') } catch (error) {
    if (error.code === 'EPERM') return t.skip('没有创建文件符号链接的权限')
    throw error
  }
  assert.equal((await bookCli(t, data, link)).ok, true)
  assert.ok(fs.lstatSync(link).isSymbolicLink())
  assert.match(fs.readFileSync(file, 'utf8'), /书里的字/)
})

import { generateTokenFile } from '../packages/core/bin/private-token.mjs'

test('令牌写到一半没有发布，重试独占发布', t => {
  const root = fixture(t)
  const token = path.join(root, 'secret')
  const run = () => generateTokenFile(token, 'test')
  const write = fs.writeFileSync
  const fault = t.mock.method(fs, 'writeFileSync', (fd, text) => {
    write(fd, text.slice(0, 3))
    throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
  }).mock
  assert.throws(run, { code: 'ENOSPC' })
  assert.deepEqual(fs.readdirSync(root), [])
  fault.restore()
  const created = run()
  assert.throws(run, { code: 'EEXIST' })
  assert.equal(fs.readFileSync(token, 'utf8'), created.token + '\n')
  assert.deepEqual(fs.readdirSync(root), ['secret'])
})

test('令牌临时名被替换或正式名被抢先创建时不删别人的文件', t => {
  const root = fixture(t)
  const token = path.join(root, 'secret')
  const run = () => generateTokenFile(token, 'test')
  const write = fs.writeFileSync
  let replaced
  const fault = t.mock.method(fs, 'writeFileSync', () => {
    replaced = path.join(root, fs.readdirSync(root)[0])
    fs.renameSync(replaced, replaced + '.moved')
    write(replaced, '其他文件')
    throw new Error('stop')
  }).mock
  assert.throws(run, /stop/)
  assert.equal(fs.readFileSync(replaced, 'utf8'), '其他文件')
  fault.restore()
  const link = fs.linkSync
  const race = t.mock.method(fs, 'linkSync', (src, dest) => {
    write(dest, '先到', { flag: 'wx' })
    link(src, dest)
  }).mock
  assert.throws(run, { code: 'EEXIST' })
  assert.equal(fs.readFileSync(token, 'utf8'), '先到')
  race.restore()
  fs.unlinkSync(token)
  assert.equal(run().created, true)
})
