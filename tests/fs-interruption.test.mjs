import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tmpDir, safeRemove } from './_safety.mjs'
import { addExperience, loadAll, setSealed } from '../packages/core/lib/self-experience.js'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { createServer, toolFailure } from '../packages/core/bin/mcp.mjs'
import { writeFailure } from '../packages/core/lib/write-receipt.js'
import { readLinesAsync } from '../packages/core/lib/jsonl-stream.js'
import { exportArchive, importArchive, verifyArchive } from '../packages/core/lib/archive.js'
import { saveFacts, loadFacts } from '../packages/core/lib/fact-store.js'
import { FileBackend } from '../packages/core/lib/storage/file-backend.js'
import * as recalls from '../packages/core/lib/recall-events.js'
import * as unfinished from '../packages/core/lib/unfinished-events.js'
import { withFileLock } from '../packages/core/lib/file-lock.js'
import { consumeWaking } from '../packages/core/lib/waking.js'
import * as settings from '../packages/core/lib/self-settings.js'
import * as prompt from '../packages/core/lib/self-prompt.js'
import { runDoctor } from '../packages/core/lib/ops/doctor.js'
import { backup } from '../packages/core/lib/ops/backup.js'
import os from 'node:os'
import { restoreCheck } from '../packages/core/lib/ops/restore-check.js'
import { repairSealTail } from '../tools/lib/seal-maintenance.mjs'
import { openDatabase, insertEvent, sqliteAvailable } from '../packages/core/lib/sqlite-store.js'
import { generateTokenFile } from '../packages/core/bin/private-token.mjs'
import { createEvidence } from '../packages/desk/backend/evidence.mjs'

function fixture(t) {
  const root = tmpDir('fs-interrupt-')
  t.after(() => safeRemove(root))
  const dir = path.join(root, 'plugin-data', 'biomimetic-memory')
  const { id } = addExperience(dir, { text: '甲' })
  const other = addExperience(dir, { text: '乙' })
  return { root, dir, id, other, file: name => path.join(dir, name) }
}

test('撤回时只读到第一行就提前结束，不能连下一条一起删掉', t => {
  const { dir, id, file } = fixture(t)
  const mock = shortRead(t, file('self-experience.jsonl'), Infinity, data => data.subarray(0, data.indexOf(10) + 1))
  assert.throws(() => eraseExperience(dir, { id, actor: 'owner', reason: 'test' }), /没读完/)
  mock.restore()
  assert.equal(loadAll(dir).length, 2)
})

test('异步逐行读取也不能把提前结束当作读完', async () => {
  const fh = { stat: async () => ({ size: 100 }), read: async () => ({ bytesRead: 0 }) }
  await assert.rejects(readLinesAsync(fh).next(), /没读完/)
})

function shortRead(t, target, times = Infinity, cut = data => data.slice(0, 0)) {
  const open = fs.openSync
  const read = fs.readFileSync
  const opened = new Set()
  const opening = t.mock.method(fs, 'openSync', (file, ...args) => {
    const fd = open(file, ...args)
    if (file === target) opened.add(fd)
    else opened.delete(fd)
    return fd
  }).mock
  const reading = t.mock.method(fs, 'readFileSync', (file, ...args) => {
    const data = read(file, ...args)
    return (file === target || opened.has(file)) && times-- > 0 ? cut(data) : data
  }).mock
  return { restore() { opening.restore(); reading.restore() } }
}

for (const [name, code] of [['self-experience.jsonl', 'EIO'], ['seal-events.jsonl', 'SEAL_EVENTS_UNREADABLE'], ['later-events.jsonl', 'EVENTS_UNREADABLE']]) {
  test(name + ' 提前读到末尾，MCP 提示停写重试，不带路径或内容', t => {
    const { root, dir, id, file } = fixture(t)
    if (name === 'seal-events.jsonl') assert.ok(setSealed(dir, { id }).ok)
    if (name === 'later-events.jsonl') fs.writeFileSync(file(name), '{}\n')
    const target = fs.statSync(file(name), { bigint: true }).ino
    const stat = fs.fstatSync
    t.mock.method(fs, 'fstatSync', (fd, ...args) => {
      const info = stat(fd, ...args)
      if (typeof info.size === 'number' && stat(fd, { bigint: true }).ino === target) info.size++
      return info
    })
    const handle = createServer({ data: root, mem: dir, readonly: true })
    const { result } = handle({ jsonrpc: '2.0', method: 'tools/call', id: 1, params: { name: 'memory_read', arguments: {} } })
    assert.equal(result.isError, true)
    const reply = result.structuredContent
    assert.equal(reply.code, code)
    assert.match(reply.error, /文件没读完，请停写后重试.*Stop writers and retry/)
    assert.deepEqual(toolFailure(reply), reply)
    assert.doesNotMatch(JSON.stringify(result), /fs-interrupt-|甲|乙/)
  })
}

test('命令行遇到封存日志短读时显示重试方法', async t => {
  const { root, dir, id, file } = fixture(t)
  assert.ok(setSealed(dir, { id }).ok)
  shortRead(t, file('seal-events.jsonl'))
  const { argv, exitCode } = process
  const output = t.mock.method(console, 'log', () => {})
  const exit = t.mock.method(process, 'exit', () => {})
  try {
    process.argv = [...argv.slice(0, 2), 'read', '--lang', 'zh', '--data', root]
    await import('../packages/core/bin/memory-cli.mjs?short-read')
    assert.equal(exit.mock.calls[0].arguments[0], 1)
    const reply = JSON.parse(output.mock.calls[0].arguments[0])
    assert.equal(reply.code, 'SEAL_EVENTS_UNREADABLE')
    assert.equal(reply.error, '文件没读完，请停写后重试。')
  } finally {
    process.argv = argv
    process.exitCode = exitCode
  }
})

test('普通 I/O 或封存权限错误不公开原话，也不误报短读', () => {
  const cause = Object.assign(new Error('C:/secret/甲'), { code: 'EIO' })
  const wrapped = Object.assign(new Error('C:/secret/乙', { cause }), { code: 'SEAL_EVENTS_UNREADABLE' })
  for (const error of [cause, wrapped]) assert.doesNotMatch(writeFailure(error).error, /secret|甲|乙|没读完/)
})

test('读的时候文件被换成更短的一份，按打开的那份读完，不误报没读完', t => {
  const { dir, file } = fixture(t)
  const target = file('recall-events.jsonl')
  const row = id => JSON.stringify({ id, at: new Date().toISOString() }) + '\n'
  fs.writeFileSync(target, row('exp_a') + row('exp_b'))
  const stat = fs.statSync
  t.mock.method(fs, 'statSync', (name, ...args) => {
    const size = stat(name, ...args)
    if (name === target) fs.writeFileSync(target, row('exp_a'))
    return size
  })
  assert.doesNotThrow(() => recalls.readAll(dir))
})

test('封存日志只读出空串，不能展示封存过的内容', t => {
  const { dir, id, file } = fixture(t)
  assert.ok(setSealed(dir, { id }).ok)
  const mock = shortRead(t, file('seal-events.jsonl'))
  assert.throws(() => loadAll(dir), /没读完/)
  mock.restore()
  assert.equal(loadAll(dir).length, 1)
})

test('墓碑只读出空串，不能展示撤回后又被放回的原文', t => {
  const { dir, id, file } = fixture(t)
  const original = fs.readFileSync(file('self-experience.jsonl'))
  eraseExperience(dir, { id, actor: 'owner', reason: 'test' })
  fs.writeFileSync(file('self-experience.jsonl'), original)
  shortRead(t, file('tombstones.jsonl'))
  assert.throws(() => loadAll(dir), /没读完/)
})

test('恢复到新目录时读不全现库墓碑，不安装会复活原文的副本', t => {
  const { root, dir, id, file } = fixture(t)
  const pack = exportArchive(dir, path.join(root, 'out'))
  eraseExperience(dir, { id, actor: 'owner', reason: 'test' })
  const into = path.join(root, 'restored')
  const mock = shortRead(t, file('tombstones.jsonl'), 1)
  assert.throws(() => importArchive(pack.dir, dir, { into }), /没读完/)
  assert.ok(!fs.existsSync(into))
  mock.restore()
  importArchive(pack.dir, dir, { into })
  assert.equal(loadAll(into).length, 1)
})

test('导出读到短文件不能生成校验通过的残缺备份', t => {
  const { root, dir, file } = fixture(t)
  const out = path.join(root, 'out')
  const mock = shortRead(t, file('self-experience.jsonl'))
  assert.throws(() => exportArchive(dir, out), /没读完/)
  mock.restore()
  assert.equal(verifyArchive(exportArchive(dir, out).dir).counts.experiences, 2)
})

test('读不全事实卡时，合并写入不能冲掉旧卡', t => {
  const { dir, file } = fixture(t)
  const cards = ['甲', '乙'].map(value => ({ kind: 'like', value }))
  saveFacts(dir, cards)
  const mock = shortRead(t, file('fact-cards.jsonl'))
  assert.throws(() => saveFacts(dir, [cards[0]]), /没读完/)
  mock.restore()
  assert.deepEqual(loadFacts(dir).map(f => f.value), ['甲', '乙'])
})

test('迁移读源文件时不能拿半份数据和自己对拍', async t => {
  const { dir, file, id } = fixture(t)
  for (const [name, mod] of [['recall', recalls], ['unfinished', unfinished]]) {
    const target = file(name + '-events.jsonl')
    fs.writeFileSync(target, JSON.stringify({ id, at: new Date().toISOString(), choice: 'done' }) + '\n')
    const mock = shortRead(t, target)
    assert.throws(() => mod.readAll(dir), /没读完/)
    mock.restore()
  }
  shortRead(t, file('self-experience.jsonl'))
  await assert.rejects(new FileBackend(dir).all(), /没读完/)
})

test('活锁的持有者文件暂时读不了，不能按无主锁回收', t => {
  const { file } = fixture(t)
  const lock = file('writer.lock')
  withFileLock(lock, () => {
    fs.utimesSync(lock, 1, 1)
    const read = fs.readFileSync
    const mock = t.mock.method(fs, 'readFileSync', (name, ...args) => {
      if (name === path.join(lock, 'owner.json')) throw Object.assign(Error('busy'), { code: 'EBUSY' })
      return read(name, ...args)
    })
    assert.throws(() => withFileLock(lock, () => {}, { timeoutMs: 90, pollMs: 2 }), { code: 'LOCK_TIMEOUT' })
    mock.mock.restore()
  })
  assert.equal(withFileLock(lock, () => true), true)
})

test('确认醒来时读失败或写到一半，旧会话的标记仍在', t => {
  const { root, file } = fixture(t)
  const flags = file('waking-flags.json')
  consumeWaking(root, 'private_a')
  const before = fs.readFileSync(flags)
  for (const method of ['openSync', 'writeSync']) {
    const original = fs[method]
    const mock = t.mock.method(fs, method, (p, ...args) => {
      if (p === flags || (method === 'writeSync' && Buffer.isBuffer(args[0]) && args[0].includes('private_b'))) {
        throw Object.assign(Error('busy'), { code: 'EBUSY' })
      }
      return original(p, ...args)
    })
    assert.throws(() => consumeWaking(root, 'private_b'), { code: 'EBUSY' })
    mock.mock.restore()
    assert.deepEqual(fs.readFileSync(flags), before)
  }
  assert.equal(consumeWaking(root, 'private_b'), true)
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(flags))).length, 2)
})

test('醒来标记的内容坏了就重新记，不会每次都出现一遍', t => {
  const { root, file } = fixture(t)
  for (const broken of ['{"半截', '[]', 'null', '']) {
    fs.writeFileSync(file('waking-flags.json'), broken)
    assert.equal(consumeWaking(root, 'private_a'), true)
    assert.equal(Object.keys(JSON.parse(fs.readFileSync(file('waking-flags.json')))).length, 1)
  }
})

for (const name of ['self-settings.json', 'prompt-overlay/prompt-overlay.md']) {
  test(name + ' 改名失败不留下临时原文', t => {
    const { dir, root, file } = fixture(t)
    const rename = fs.renameSync
    const mock = t.mock.method(fs, 'renameSync', (from, to) => {
      if (to === file(name)) throw Object.assign(Error('busy'), { code: 'EPERM' })
      return rename(from, to)
    })
    if (name.endsWith('.json')) assert.throws(() => settings.save(root, { note: 'hello' }), { code: 'EPERM' })
    else assert.equal(prompt.save(root, 'hello').ok, false)
    mock.mock.restore()
    assert.deepEqual(fs.readdirSync(dir, { recursive: true }).filter(n => n.includes('.tmp-')), [])
  })
}

test('疑似冲突副本只提醒，不读取、不删除，撤回也点名', t => {
  const { dir, file, id } = fixture(t)
  const names = ['self-experience (1).jsonl', 'self-experience-冲突.jsonl']
  for (const name of names) fs.writeFileSync(file(name), '---')
  const report = runDoctor(dir)
  assert.ok(report.ok)
  assert.deepEqual(report.inventory.unknown, names)
  assert.match(report.notices.join(' '), /冲突副本/)
  const result = eraseExperience(dir, { id, actor: 'owner', reason: 'test' })
  assert.deepEqual(result.leftoverCopies, names)
  for (const name of names) assert.equal(fs.readFileSync(file(name), 'utf8'), '---')
})

test('只剩冲突副本时，备份保留文件并说明为什么经历数为零', t => {
  const { root, file } = fixture(t)
  const name = 'self-experience (1).jsonl'
  fs.renameSync(file('self-experience.jsonl'), file(name))
  const out = tmpDir('conflict-')
  t.after(() => safeRemove(out))
  const pack = backup({ data: root, out })
  assert.equal(pack.counts.experiences, 0)
  assert.match(pack.warning, /冲突副本/)
  assert.ok(fs.existsSync(path.join(pack.dir, name)))
})

test('新备份少了冲突副本或内容不同，轮换时留下旧包', t => {
  const { root, file } = fixture(t)
  const out = tmpDir('rotation-')
  t.after(() => safeRemove(out))
  const make = () => backup({ data: root, out, keep: 1 })
  const copy = file('self-experience-冲突.jsonl')
  fs.copyFileSync(file('self-experience.jsonl'), copy)
  const old = make()
  fs.writeFileSync(copy, '')
  const changed = make()
  assert.ok(changed.kept.includes(path.basename(old.dir)))
  assert.match(changed.warning, /冲突副本/)
  fs.unlinkSync(copy)
  assert.equal(make().kept.length, 3)
})

test('导出统计日记数时读不了文件，不报零条，也不留半包', t => {
  const { root, dir, file } = fixture(t)
  fs.writeFileSync(file('autobiography.jsonl'), '{}\n')
  const out = path.join(root, 'out')
  const open = fs.openSync
  const mock = t.mock.method(fs, 'openSync', (name, flag, ...rest) => {
    if (flag === 'r' && String(name).startsWith(out) && String(name).endsWith('autobiography.jsonl')) {
      throw Object.assign(Error('locked'), { code: 'EBUSY' })
    }
    return open(name, flag, ...rest)
  })
  assert.throws(() => exportArchive(dir, out))
  mock.mock.restore()
  assert.deepEqual(fs.readdirSync(out), [])
  assert.equal(exportArchive(dir, out).counts.diaries, 1)
})

test('演练结束时清理受阻，保留演练结论并提示临时目录有原文', t => {
  const { root, dir } = fixture(t)
  t.mock.method(os, 'tmpdir', () => root)
  const pack = exportArchive(dir, path.join(root, 'out'))
  const rm = fs.rmSync
  const mock = t.mock.method(fs, 'rmSync', (file, opts) => {
    if (path.basename(file).startsWith('then-later-restore-check-')) throw Object.assign(Error('busy'), { code: 'EBUSY' })
    return rm(file, opts)
  })
  const report = restoreCheck({ from: pack.dir })
  mock.mock.restore()
  assert.equal(report.ok, false)
  assert.match(report.verdict, /^可恢复.*清理/)
  assert.match(report.checks.find(c => !c.ok).detail, /原文.*then-later-restore-check-/)
})

test('补封存日志时末字节读失败也要关文件', { skip: !sqliteAvailable() }, t => {
  const { dir, file, id, other } = fixture(t)
  const row = { id, action: 'seal' }
  fs.writeFileSync(file('seal-events.jsonl'), JSON.stringify(row) + '\n')
  const db = openDatabase(dir, { create: true })
  try {
    insertEvent(db, 'seal', row)
    insertEvent(db, 'seal', { ...row, id: other.id })
  } finally { db.close() }
  const read = fs.readSync
  let handle
  const mock = t.mock.method(fs, 'readSync', (fd, ...args) => {
    if (args[2] !== 1) return read(fd, ...args)
    handle = fd
    throw Object.assign(Error('busy'), { code: 'EBUSY' })
  })
  assert.throws(() => repairSealTail(dir, { write: true }), { code: 'EBUSY' })
  mock.mock.restore()
  try { assert.throws(() => fs.fstatSync(handle), { code: 'EBADF' }) }
  finally { try { fs.closeSync(handle) } catch {} }
  assert.equal(repairSealTail(dir, { write: true }).appended, 1)
})

for (const type of ['token', 'evidence']) {
  test(type + ' 一次只写进几个字节也要写完再返回', t => {
    const { file } = fixture(t)
    const target = file(type)
    const write = fs.writeSync
    t.mock.method(fs, 'writeSync', (fd, data, ...args) => {
      if (typeof data === 'string') return write(fd, data.slice(0, 3), ...args)
      return write(fd, data, args[0], Math.min(3, args[1]), args[2])
    })
    if (type === 'token') {
      const result = generateTokenFile(target, 'test')
      assert.equal(fs.readFileSync(target, 'utf8').trim() === result.token, true)
    } else {
      const ev = createEvidence(target)
      try { ev.record({ status: 'done' }) } finally { ev.close() }
      assert.deepEqual(JSON.parse(fs.readFileSync(target)), { status: 'done' })
    }
  })
}

test('关闭书桌日志时，即使落盘失败也要释放句柄', t => {
  const { file } = fixture(t)
  const evidence = createEvidence(file('desk'))
  let handle
  const mock = t.mock.method(fs, 'fsyncSync', fd => {
    handle = fd
    throw Object.assign(Error('disk full'), { code: 'ENOSPC' })
  })
  assert.throws(() => evidence.close(), { code: 'ENOSPC' })
  mock.mock.restore()
  try { assert.throws(() => fs.fstatSync(handle), { code: 'EBADF' }) }
  finally { try { fs.closeSync(handle) } catch {} }
})

test('向量缓存改名失败时保住原缓存并清理临时文件', async t => {
  const { dir, file } = fixture(t)
  const { writeCache } = await import('../tools/ollama-embed.mjs')
  const target = file('vectors')
  writeCache(target, [['prior', [1, 0]]])
  const original = fs.readFileSync(target)
  const rename = fs.renameSync
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === target) throw Object.assign(Error('busy'), { code: 'EPERM' })
    return rename(from, to)
  })
  assert.throws(() => writeCache(target, [['next', [0, 1]]]), { code: 'EPERM' })
  assert.deepEqual(fs.readFileSync(target), original)
  assert.equal(fs.readdirSync(dir).some(n => n.startsWith('vectors.tmp-')), false)
})

test('锁的持有者只读出一部分，不能让第二个写者抢到锁', t => {
  const { file } = fixture(t)
  const lock = file('busy.lock')
  withFileLock(lock, () => {
    fs.utimesSync(lock, 1, 1)
    const mock = shortRead(t, path.join(lock, 'owner.json'))
    try {
      assert.throws(() => withFileLock(lock, () => {}, { timeoutMs: 90, pollMs: 2 }), { code: 'LOCK_TIMEOUT' })
    } finally { mock.restore() }
  })
  assert.equal(withFileLock(lock, () => true), true)
})

test('冲突副本和迁移临时库同时存在时分别提醒', t => {
  const { dir, file } = fixture(t)
  fs.writeFileSync(file('self-experience (1).jsonl'), '')
  fs.writeFileSync(file('.memory.sqlite.migrating-1234-abcdefgh'), '')
  const { notices } = runDoctor(dir)
  assert.ok(notices.some(n => n.includes('冲突副本') && !n.includes('migrating-')))
  assert.ok(notices.some(n => n.includes('迁移已经停止') && n.includes('migrating-')))
})

test('撤回生效后审计失败要说明撤回已生效和怎样核对', async t => {
  const { dir, id } = fixture(t)
  const { internals } = await import('../packages/core/lib/erase.js')
  t.mock.method(internals, 'auditRecord', () => { throw Object.assign(Error('busy'), { code: 'EBUSY' }) })
  assert.throws(() => eraseExperience(dir, { id, actor: 'owner', reason: 'test' }), {
    code: 'ERASE_AUDIT_FAILED', erased: true, message: /撤回已生效.*核对 audit\.jsonl/
  })
  assert.equal(loadAll(dir).some(r => r.id === id), false)
})
