import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { tmpDir, safeRemove } from './_safety.mjs'
import { withFileLock, setWriteLockTimeout } from '../packages/core/lib/file-lock.js'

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
  // 这次要真的回收，机器忙时十几毫秒不够，用平常的等法
  assert.equal(withFileLock(lock, () => 42, { staleMs: 12345 }), 42)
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
async function memoryCli(t, data, target) {
  const saved = { argv: process.argv, exitCode: process.exitCode }
  const exit = t.mock.method(process, 'exit', () => {}).mock
  const log = t.mock.method(console, 'log', () => {}).mock
  try {
    const args = Array.isArray(target) ? target : target ? ['book', '--out', target] : ['doctor']
    process.argv = [process.execPath, 'memory-cli.mjs', ...args, '--data', data]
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
  const failed = await memoryCli(t, data, target)
  assert.equal(failed.ok, false)
  assert.equal(failed.code, 'ENOSPC')
  assert.equal(fs.readFileSync(target, 'utf8'), '手改的旧稿')
  assert.deepEqual(fs.readdirSync(root).sort(), ['book.md', 'data'])
  fault.restore()
  const retry = await memoryCli(t, data, target)
  assert.equal(retry.ok, true, JSON.stringify(retry))
  assert.match(fs.readFileSync(target, 'utf8'), /新的一章/)
  assert.equal(fs.statSync(target).mode, mode)
  const link = path.join(root, 'second.md')
  fs.linkSync(target, link)
  const before = fs.readFileSync(target)
  assert.equal((await memoryCli(t, data, link)).ok, false)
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
  assert.equal((await memoryCli(t, data, link)).ok, true)
  assert.ok(fs.lstatSync(link).isSymbolicLink())
  assert.match(fs.readFileSync(file, 'utf8'), /书里的字/)
})

test('从 PowerShell 7 里运行也能覆盖旧稿', { skip: process.platform !== 'win32' && '只有 Windows 要抄权限' }, async t => {
  const { root, data, dir } = memory(t)
  addExperience(dir, { text: '换个终端' })
  const target = path.join(root, 'book.md')
  fs.writeFileSync(target, '旧稿')
  // PowerShell 7 会把自己的模块目录传给子进程，系统自带的 5.1 加载不了里头的同名模块
  const name = 'Microsoft.PowerShell.Security'
  fs.mkdirSync(path.join(root, 'ps7', name), { recursive: true })
  fs.writeFileSync(path.join(root, 'ps7', name, name + '.psd1'),
    "@{ ModuleVersion = '7.0.0.0'; CompatiblePSEditions = @('Core'); PowerShellVersion = '7.0'; CmdletsToExport = @('Get-Acl', 'Set-Acl') }")
  const before = process.env.PSModulePath
  t.after(() => { if (before === undefined) delete process.env.PSModulePath; else process.env.PSModulePath = before })
  process.env.PSModulePath = path.join(root, 'ps7') + ';' + (before || '')
  const receipt = await memoryCli(t, data, target)
  assert.equal(receipt.ok, true, JSON.stringify(receipt))
  assert.match(fs.readFileSync(target, 'utf8'), /换个终端/)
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

test('盘上没有硬链接时直接建令牌，不覆盖先建好的，写一半的清掉', t => {
  const root = fixture(t)
  const token = path.join(root, 'secret')
  const run = () => generateTokenFile(token, 'test')
  t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('no hard links'), { code: 'EISDIR' }) })
  const made = run()
  assert.equal(fs.readFileSync(token, 'utf8'), made.token + '\n')
  assert.throws(run, { code: 'EEXIST' })
  assert.equal(fs.readFileSync(token, 'utf8'), made.token + '\n')
  assert.deepEqual(fs.readdirSync(root), ['secret'])
  fs.unlinkSync(token)
  const write = fs.writeFileSync
  let n = 0
  t.mock.method(fs, 'writeFileSync', (fd, text, ...rest) => {
    if (++n === 1) return write(fd, text, ...rest)
    write(fd, text.slice(0, 3))
    throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
  })
  assert.throws(run, { code: 'ENOSPC' })
  assert.deepEqual(fs.readdirSync(root), [])
})

import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { writeFileAtomic } from '../packages/core/lib/file-lock.js'
import { appendLog } from '../packages/core/lib/append-line.js'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { cleanStaleCopies } from '../packages/core/lib/ops/temp-copies.js'
import { runDoctor, renderReport } from '../packages/core/lib/ops/doctor.js'

function checkResidue(t, root, dir, file) {
  const temp = os.tmpdir() === root ? null : t.mock.method(os, 'tmpdir', () => root).mock
  const other = path.join(dir, 'my-notes.tmp-123-' + randomUUID())
  fs.writeFileSync(other, '自留')
  const report = runDoctor(dir)
  temp?.restore()
  const notices = report.notices.join(' ')
  assert.ok(notices.includes(file), notices)
  assert.match(notices, /删/)
  assert.ok(renderReport(report, { lang: 'en' }).includes(file))
  assert.ok(!notices.includes(path.basename(other)))
  assert.equal(fs.readFileSync(other, 'utf8'), '自留')
  assert.ok(fs.existsSync(file))
}

for (const mode of ['lock', 'atomic', 'append']) {
  test('清理受阻提示路径，体检只认工具留下的文件 ' + mode, t => {
    const { root, dir } = memory(t)
    const lines = warnings(t)
    const name = { lock: '.write.lock', atomic: 'fact-cards.jsonl', append: 'seal-events.jsonl' }[mode]
    const target = path.join(dir, name)
    const run = () => {
      if (mode === 'lock') return withFileLock(target, () => true)
      if (mode === 'atomic') return writeFileAtomic(target, '')
      return appendLog(target, '\n', { atomic: true })
    }
    const prefix = target + (mode === 'lock' ? '.stale-' : '.tmp-')
    const rename = fail(t, 'renameSync', (_, dest) => dest === target)
    const remove = fail(t, mode === 'append' ? 'unlinkSync' : 'rmSync', p => String(p).startsWith(prefix))
    if (mode === 'atomic') assert.throws(run, { code: 'EBUSY' })
    else run()
    rename.restore()
    remove.restore()
    const left = fs.readdirSync(dir).find(n => path.join(dir, n).startsWith(prefix))
    assert.ok(left)
    const file = path.join(dir, left)
    assert.ok(lines.some(s => s.includes(file)), file)
    checkResidue(t, root, dir, file)
    run()
    assert.equal(fs.readdirSync(dir).filter(n => path.join(dir, n).startsWith(prefix)).length, 1)
  })
}

test('撤回时临时原文删不掉，提示完整路径，再撤清掉', t => {
  const { root, dir } = memory(t)
  const { id } = addExperience(dir, { text: '甲' })
  const main = path.join(dir, 'self-experience.jsonl')
  const tmp = main + '.tmp-123-' + randomUUID()
  fs.copyFileSync(main, tmp)
  const run = () => eraseExperience(dir, { id, actor: 'owner', reason: 'test' })
  const remove = fail(t, 'rmSync', p => p === tmp)
  const receipt = run()
  remove.restore()
  assert.deepEqual(receipt.leftoverCopies, [path.basename(tmp)])
  assert.ok(receipt.warning?.includes(tmp))
  checkResidue(t, root, dir, tmp)
  assert.ok(run().alreadyGone)
  assert.ok(!fs.existsSync(tmp))
})

test('过期演练副本删不掉，报告路径，解除后只清匹配的目录', t => {
  const { root, dir } = memory(t)
  const stale = path.join(root, 'then-later-restore-check-Ab12Cd')
  const other = stale + '0'
  for (const p of [stale, other]) {
    fs.mkdirSync(p)
    fs.utimesSync(p, 0, 0)
  }
  t.mock.method(os, 'tmpdir', () => root)
  const lines = warnings(t)
  const remove = fail(t, 'rmSync', p => p === stale)
  cleanStaleCopies(dir)
  remove.restore()
  assert.ok(lines.some(s => s.includes(stale)))
  checkResidue(t, root, dir, stale)
  assert.ok(!runDoctor(dir).notices.join(' ').includes(other))
  cleanStaleCopies(dir)
  assert.ok(!fs.existsSync(stale))
  assert.ok(fs.existsSync(other))
})

test('两种体检都只提示本库外锁残留，名字相像的和仍在用的锁不报可删', async t => {
  const { root, data, dir } = memory(t)
  t.mock.method(os, 'tmpdir', () => root)
  const outer = path.join(path.dirname(dir), '.' + path.basename(dir) + '.write.lock')
  const released = outer + '.stale-123-' + randomUUID()
  const other = released + 'x'
  for (const name of [outer, released, other]) fs.mkdirSync(name)
  const journal = dir + '.import-journal.json.tmp-123-' + randomUUID()
  fs.writeFileSync(journal, 'test')
  for (const result of [runDoctor(dir), await memoryCli(t, data)]) {
    assert.equal(result.notices.length, 2)
    assert.ok(result.notices.some(n => n.endsWith(released)))
    assert.ok(result.notices.some(n => n.endsWith(journal)))
  }
  for (const name of [outer, released, other, journal]) assert.ok(fs.existsSync(name))
})

test('命令行导入换名失败后仍显示回滚状态和清理路径', async t => {
  const { root, data, dir } = memory(t)
  fs.writeFileSync(path.join(dir, 'entry'), 'new')
  const pack = exportArchive(dir, root).dir
  fs.writeFileSync(path.join(dir, 'entry'), 'old')
  const run = () => memoryCli(t, data, ['import', '--from', pack, '--force', 'true'])
  const rename = fail(t, 'renameSync', (src, dest) => dest === dir && src.startsWith(dir + '.import-stage-'))
  const remove = fail(t, 'rmSync', p => String(p).startsWith(dir + '.import-stage-'))
  const failed = await run()
  assert.equal(failed.ok, false)
  assert.match(failed.error, /已还原/)
  const journal = dir + '.import-journal.json'
  const { stage, backup } = JSON.parse(fs.readFileSync(journal))
  for (const p of [dir, stage, backup, journal]) assert.ok(failed.error.includes(p), failed.error)
  assert.equal(fs.readFileSync(path.join(dir, 'entry'), 'utf8'), 'old')
  rename.restore()
  remove.restore()
  assert.equal((await run()).ok, true)
  assert.ok(!fs.existsSync(stage) && !fs.existsSync(journal))
  assert.equal(fs.readFileSync(path.join(dir, 'entry'), 'utf8'), 'new')
})

test('命令行的建锁错误和重试超时都能看见空锁位置和等待时间', async t => {
  const { data, dir } = memory(t)
  const lock = path.join(dir, '.write.lock')
  const run = () => memoryCli(t, data, ['write', '--text', '编的'])
  const prior = setWriteLockTimeout(30)
  t.after(() => setWriteLockTimeout(prior))
  const write = fail(t, 'writeFileSync', p => p === path.join(lock, 'owner.json'), 'ENOSPC')
  const remove = fail(t, 'rmSync', p => p === lock)
  const first = await run()
  write.restore()
  remove.restore()
  for (const receipt of [first, await run()]) {
    assert.equal(receipt.ok, false)
    assert.ok(receipt.error.includes(lock) && receipt.error.includes('10000'), receipt.error)
  }
  fs.utimesSync(lock, 0, 0)
  assert.equal((await run()).ok, true)
})
