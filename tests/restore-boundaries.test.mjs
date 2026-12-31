import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { tmpDir, safeRemove } from './_safety.mjs'
import { addExperience, loadAll, setSealed } from '../packages/core/lib/self-experience.js'
import { main, restoreCheck } from '../packages/core/lib/ops/restore-check.js'
import { withWriteLock } from '../packages/core/lib/file-lock.js'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { exportArchive, verifyArchive, importArchive, internals, importJournalPath, recoverImport } from '../packages/core/lib/archive.js'

function setup(t) {
  const root = tmpDir('tl-restore-')
  t.after(() => safeRemove(root))
  t.mock.method(os, 'homedir', () => root)
  const mem = join(root, 'plugin-data', 'biomimetic-memory')
  const { id } = addExperience(mem, { text: '甲' })
  const into = join(root, 'into')
  const pack = () => exportArchive(mem, root, { name: 'pack' }).dir
  return { root, mem, id, into, pack }
}

test('同名导出抢先建好目录后，迟到的不能覆盖或清理它', t => {
  const { root, pack } = setup(t)
  const other = join(root, 'other')
  addExperience(other, { text: '乙' })
  const { mkdirSync } = fs
  let first
  const hook = t.mock.method(fs, 'mkdirSync', (dir, ...args) => {
    if (dir === join(root, 'pack')) {
      hook.mock.restore()
      first = exportArchive(other, root, { name: 'pack' })
    }
    return mkdirSync(dir, ...args)
  })
  assert.throws(pack, /导出目录已存在/)
  verifyArchive(first.dir)
  assert.equal(loadAll(first.dir)[0].then.text, '乙')
})

test('导出到还没有的上级目录，包名和内容照旧', t => {
  const { mem, root, id } = setup(t)
  const out = join(root, 'new', 'folder')
  const r = exportArchive(mem, out, { name: 'one' })
  assert.equal(r.dir, join(out, 'one'))
  assert.equal(verifyArchive(r.dir).counts.experiences, 1)
  assert.equal(loadAll(r.dir)[0].id, id)
})

test('另存最后核对前完成的撤回和封存会重算，核对后写者要等到改名结束', t => {
  const { mem, id, pack, into } = setup(t)
  const b = addExperience(mem, { text: '乙' })
  const from = pack()
  let calls = 0
  t.after(() => { internals.beforeRename = null })
  internals.beforeRename = () => {
    if (++calls !== 1) return
    assert.ok(eraseExperience(mem, { id, actor: 'self', reason: '测试' }).ok)
    assert.ok(setSealed(mem, { id: b.id }).ok)
  }
  const { renameSync } = fs
  t.mock.method(fs, 'renameSync', (src, dst) => {
    if (dst === into) assert.throws(() => withWriteLock(mem, () => {}, { timeoutMs: 0 }), { code: 'LOCK_TIMEOUT' })
    return renameSync(src, dst)
  })
  assert.ok(importArchive(from, mem, { into }).ok)
  assert.equal(calls, 2)
  assert.deepEqual(loadAll(into), [])
})

test('现库旁边写不进东西（只读的盘），另存照样装好，不用等锁', t => {
  const { mem, pack, into } = setup(t)
  const from = pack()
  for (const name of ['mkdirSync', 'mkdtempSync']) {
    const real = fs[name]
    t.mock.method(fs, name, (p, ...args) => {
      if (String(p).includes('.write.lock') && !String(p).startsWith(into)) throw Object.assign(Error('read-only'), { code: 'EPERM' })
      return real(p, ...args)
    })
  }
  const at = Date.now()
  assert.ok(importArchive(from, mem, { into }).ok)
  assert.ok(Date.now() - at < 5000)
  assert.equal(loadAll(into).length, 1)
})

for (const [where, code] of [['mkdtempSync', 'EBUSY'], ['rmdirSync', 'EBUSY']]) test('试着建锁那一下碰巧被占着（' + where + '）：照旧去等锁，不能当成只读的盘', t => {
  const { mem, id, pack, into } = setup(t)
  const from = pack()
  const real = fs[where]
  t.mock.method(fs, where, (p, ...args) => {
    if (String(p).includes('.probe-')) throw Object.assign(Error('busy'), { code })
    return real(p, ...args)
  })
  const { renameSync } = fs
  let held = 0
  t.mock.method(fs, 'renameSync', (src, dst) => {
    if (dst === into) { held++; assert.throws(() => withWriteLock(mem, () => {}, { timeoutMs: 0 }), { code: 'LOCK_TIMEOUT' }) }
    return renameSync(src, dst)
  })
  assert.ok(importArchive(from, mem, { into }).ok)
  assert.equal(held, 1)
  assert.equal(loadAll(into)[0].id, id)
})

test('没法加锁又正好有人撤回：装好以后再核一眼，变了就撤下来重做', t => {
  const { mem, id, pack, into } = setup(t)
  const from = pack()
  const { mkdtempSync, renameSync } = fs
  t.mock.method(fs, 'mkdtempSync', (p, ...args) => {
    if (String(p).includes('.probe-')) throw Object.assign(Error('read-only'), { code: 'EROFS' })
    return mkdtempSync(p, ...args)
  })
  let done = false
  t.mock.method(fs, 'renameSync', (src, dst) => {
    if (dst === into && !done) { done = true; assert.ok(eraseExperience(mem, { id, actor: 'self', reason: '测试' }).ok) }
    return renameSync(src, dst)
  })
  assert.ok(importArchive(from, mem, { into }).ok)
  assert.deepEqual(loadAll(into), [])
})

test('现库没变时按原样另存，随后仍能写', t => {
  const { mem, id, pack, into } = setup(t)
  const r = importArchive(pack(), mem, { into })
  assert.equal(r.warning, undefined)
  assert.deepEqual(loadAll(into), loadAll(mem))
  assert.ok(setSealed(mem, { id }).ok)
})

for (const busy of [true, false]) test(busy ? '日志被占用时保留两份旧库和暂存，解占后按日志恢复' : '没有日志仍能按旧版目录恢复', t => {
  const { mem, id } = setup(t)
  const backup = mem + '.pre-import-1', stage = mem + '.import-stage-a'
  fs.renameSync(mem, backup)
  fs.mkdirSync(stage)
  if (busy) {
    const older = mem + '.pre-import-2'
    fs.mkdirSync(older)
    const journal = importJournalPath(mem)
    fs.writeFileSync(journal, JSON.stringify({ format: 'whale-memory-import-journal', target: mem, stage, backup }))
    const { readFileSync } = fs
    const hook = t.mock.method(fs, 'readFileSync', (p, ...args) => {
      if (p === journal) throw Object.assign(Error('busy'), { code: 'EBUSY' })
      return readFileSync(p, ...args)
    })
    const r = recoverImport(mem)
    assert.equal(r.recovered, false)
    assert.match(r.error, /稍后再试/)
    assert.ok(!fs.existsSync(mem) && [older, backup, stage, journal].every(p => fs.existsSync(p)))
    hook.mock.restore()
  }
  assert.equal(recoverImport(mem).action, busy ? 'restored-backup' : 'restored-backup-fallback')
  assert.equal(loadAll(mem)[0].id, id)
})

for (const full of [true, false]) test(full ? '仅另存演练盘满也以 2 退出' : '两次演练通过仍给另存命令并以 0 退出', t => {
  const { root, pack } = setup(t)
  const from = pack()
  const { copyFileSync } = fs
  if (full) t.mock.method(fs, 'copyFileSync', (src, dst, ...args) => {
    if (dst.includes('into.import-stage-')) throw Object.assign(Error('full'), { code: 'ENOSPC' })
    return copyFileSync(src, dst, ...args)
  })
  let report
  t.mock.method(console, 'log', s => { report = JSON.parse(s) })
  const previous = process.exitCode
  try {
    const code = main(['--data', root, '--from', from, '--lang', 'zh'])
    assert.equal(report.ok, !full)
    assert.equal(code, full ? 2 : 0)
    assert.equal(process.exitCode, code)
    if (full) {
      assert.match(report.verdict, /另存/)
      assert.match(report.notes.join(), /ENOSPC/)
      assert.doesNotMatch(report.notes.join(), /--into/)
    } else {
      assert.equal(report.verdict, '可恢复，且与原数据一致')
      assert.match(report.notes.join(), /--into/)
    }
  } finally { process.exitCode = previous }
})

for (const change of ['仅换行', '原样', '改内容']) test('合并封存历史：' + change, t => {
  const { mem, id, pack, into } = setup(t)
  assert.ok(setSealed(mem, { id }).ok)
  const from = pack()
  const log = join(mem, 'seal-events.jsonl')
  const before = fs.readFileSync(log, 'utf8')
  if (change === '改内容') {
    fs.writeFileSync(log, JSON.stringify({ ...JSON.parse(before), note: '另一笔' }) + '\r\n')
    assert.throws(() => importArchive(from, mem, { into }), { code: 'IMPORT_SEAL_LOG_DIVERGED' })
    return
  }
  if (change === '仅换行') fs.writeFileSync(log, before.replaceAll('\n', '\r\n'))
  importArchive(from, mem, { into })
  assert.deepEqual(loadAll(into), [])
  assert.equal(fs.readFileSync(join(into, 'seal-events.jsonl'), 'utf8'), before)
})

for (const name of ['SEAL-EVENTS.JSONL', 'Tombstones.Jsonl', 'notes.txt']) test('清单漏列 ' + name, t => {
  const { mem, id, pack, into } = setup(t)
  const ordinary = name === 'notes.txt'
  if (ordinary) fs.writeFileSync(join(mem, name), '备注')
  else {
    if (name.startsWith('S')) assert.ok(setSealed(mem, { id }).ok)
    else assert.ok(eraseExperience(mem, { id, actor: 'self', reason: '测试' }).ok)
    fs.renameSync(join(mem, name.toLowerCase()), join(mem, name))
  }
  const from = pack()
  const file = join(from, 'manifest.json')
  const m = JSON.parse(fs.readFileSync(file))
  assert.ok(m.files.some(f => f.name === name))
  m.files = m.files.filter(f => f.name !== name)
  fs.writeFileSync(file, JSON.stringify(m))
  const restore = () => importArchive(from, null, { into, force: true })
  if (ordinary) {
    assert.deepEqual(restore().unlisted, [name])
    assert.equal(loadAll(into)[0].id, id)
    return
  }
  for (let i = 0; i < 6; i++) fs.writeFileSync(join(from, '0' + i), '')
  const r = restoreCheck({ from })
  assert.equal(r.verdict, '不可恢复')
  assert.ok(r.checks[0].detail.includes(name))
  assert.throws(restore, e => e.message.includes(name))
  assert.ok(!fs.existsSync(into))
})
