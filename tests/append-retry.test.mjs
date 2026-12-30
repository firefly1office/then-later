import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tmpDir, safeRemove } from './_safety.mjs'
import { addExperience, loadAll, reviseExperience, setSealed } from '../packages/core/lib/self-experience.js'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { createSelfActionLog } from '../packages/core/lib/self-actions.js'
import * as imagined from '../packages/core/lib/imagined.js'
import * as sql from '../packages/core/lib/sqlite-store.js'
import { saveDraft, readDraft } from '../packages/drafts/index.js'

function fixture(t, backend) {
  const dir = tmpDir('append-retry-')
  t.after(() => safeRemove(dir))
  if (backend === 'sqlite') {
    const db = sql.openDatabase(dir, { create: true })
    try { sql.writeSources(db, sql.sourceVersions(dir)) } finally { db.close() }
  }
  return dir
}

const rows = file => fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
const full = () => Object.assign(Error('disk full'), { code: 'ENOSPC' })

// 只拦目标文件，临时副本和锁照常写。模拟一次系统调用只写进一截后报错。
function interrupt(file, run, mode = 'partial') {
  const { appendFileSync, writeFileSync, writeSync, ftruncateSync } = fs
  const ino = fs.statSync(file, { bigint: true }).ino
  let hit = false
  function cut(fd, data) {
    if (hit || typeof fd !== 'number' || fs.fstatSync(fd, { bigint: true }).ino !== ino) return
    hit = true
    const buf = Buffer.from(data)
    writeSync(fd, mode === 'different' ? Buffer.from('other') : buf.subarray(0, 11))
    if (mode === 'long') writeSync(fd, buf)
    throw full()
  }
  fs.appendFileSync = (target, data, ...args) => {
    if (target === file) {
      const fd = fs.openSync(file, 'a')
      try { cut(fd, data) } finally { fs.closeSync(fd) }
    }
    return appendFileSync(target, data, ...args)
  }
  fs.writeFileSync = (fd, data, ...args) => { cut(fd, data); return writeFileSync(fd, data, ...args) }
  fs.writeSync = (fd, data, ...args) => { cut(fd, data); return writeSync(fd, data, ...args) }
  if (mode === 'busy') fs.ftruncateSync = () => { throw full() }
  try {
    const out = run()
    assert.equal(out.ok, false)
    return out.error
  } catch (error) {
    if (error.code === 'ERR_ASSERTION') throw error
    return error
  } finally {
    Object.assign(fs, { appendFileSync, writeSync, writeFileSync, ftruncateSync })
    assert.ok(hit)
  }
}

for (const backend of ['file', 'sqlite']) test(backend + ' 追加失败，旧行不变，重试只多一条', t => {
  if (backend === 'sqlite' && !sql.sqliteAvailable()) return t.skip()
  const dir = fixture(t, backend)
  const file = path.join(dir, 'self-experience.jsonl')
  const add = text => addExperience(dir, { text }, { backend })
  add('甲')
  if (backend === 'file') fs.truncateSync(file, fs.statSync(file).size - 1)
  const before = fs.readFileSync(file)
  interrupt(file, () => add('乙'))
  assert.ok(before.equals(fs.readFileSync(file)))
  add('乙')
  assert.equal(rows(file).length, 2)
  for (const opts of [{}, { backend }]) assert.deepEqual(loadAll(dir, opts).map(r => r.then.text), ['甲', '乙'])
})

for (const mode of ['different', 'long', 'busy']) test(mode + ' 无法安全回退，原样保留并指出起点', t => {
  const dir = fixture(t)
  const file = path.join(dir, 'self-experience.jsonl')
  addExperience(dir, { text: '甲' })
  const before = fs.readFileSync(file)
  const error = interrupt(file, () => addExperience(dir, { text: '乙' }), mode)
  assert.match(error.message, /self-experience\.jsonl.*字节.*备份/)
  assert.ok(error.message.includes(String(before.length)))
  const after = fs.readFileSync(file)
  assert.ok(after.subarray(0, before.length).equals(before))
  assert.ok(after.length > before.length)
  if (mode === 'different') assert.equal(after.subarray(before.length).toString(), 'other')
  fs.writeFileSync(file, before)
  addExperience(dir, { text: '乙' })
  assert.equal(rows(file).length, 2)
  assert.equal(loadAll(dir).length, 2)
})

for (const name of ['seal-events', 'tombstones', 'later-events']) test(name + ' 原地修尾保住硬链接，重试只记一次', t => {
  const dir = fixture(t)
  const file = path.join(dir, name + '.jsonl')
  const link = file + '.link'
  const first = addExperience(dir, { text: '甲' })
  const next = addExperience(dir, { text: '乙' })
  const write = id => name === 'seal-events' ? setSealed(dir, { id })
    : name === 'tombstones' ? eraseExperience(dir, { id, actor: 'self', reason: 'test' })
      : reviseExperience(dir, { id, thought: '记号' })
  assert.ok(write(first.id).ok)
  fs.linkSync(file, link)
  const before = fs.readFileSync(file)
  interrupt(file, () => write(next.id))
  assert.ok(before.equals(fs.readFileSync(file)))
  assert.ok(write(next.id).ok)
  assert.equal(rows(link).length, 2)
  assert.equal(loadAll(dir).length, name === 'later-events' ? 2 : 0)
})

for (const name of ['draft', 'action', 'imagined']) test(name + ' 写到一半，重试后两条都能读', t => {
  const dir = fixture(t)
  const action = createSelfActionLog({ dir })
  const draft = { scopeKey: 'self', itemId: 'fiction' }
  const chatKey = 'local:owner'
  const write = n => name === 'draft' ? saveDraft(dir, { ...draft, text: String(n), baseRevision: n - 1 })
    : name === 'action' ? action.record({ action: String(n) })
      : imagined.leaveImagined(dir, { chatKey, text: String(n) })
  assert.ok(write(1).ok)
  const file = path.join(dir, fs.readdirSync(dir, { recursive: true }).find(n => n.endsWith('.jsonl')))
  interrupt(file, () => write(2))
  assert.ok(write(2).ok)
  assert.equal(rows(file).length, 2)
  if (name === 'draft') assert.equal(readDraft(dir, draft).text, '2')
  if (name === 'action') assert.equal(action.read().rows.length, 2)
  if (name === 'imagined') assert.equal(imagined.listImagined(dir, { chatKey }).total, 2)
  assert.deepEqual(loadAll(dir), [])
})

for (const backend of ['file', 'sqlite']) for (const kept of [true, false]) {
  test(backend + ' 同步失败，按 ID 核对后再决定是否重写，保留=' + kept, t => {
    if (backend === 'sqlite' && !sql.sqliteAvailable()) return t.skip()
    const dir = fixture(t, backend)
    const file = path.join(dir, 'self-experience.jsonl')
    const add = text => addExperience(dir, { text }, { backend })
    add('甲')
    const before = fs.statSync(file)
    let candidate
    const { fsyncSync } = fs
    const mock = t.mock.method(fs, 'fsyncSync', fd => {
      if (fs.fstatSync(fd).ino !== before.ino) return fsyncSync(fd)
      candidate = rows(file).at(-1)
      if (!kept) fs.truncateSync(file, before.size)
      throw full()
    })
    let failure
    try { add('乙') } catch (error) { failure = error } finally { mock.mock.restore() }
    assert.equal(failure.id, candidate.id)
    assert.equal(failure.maybeWritten, true)
    assert.ok(failure.message.includes(candidate.id))
    assert.match(failure.message, /先.*ID.*重写.*ID/i)
    const found = loadAll(dir).some(row => row.id === failure.id)
    assert.equal(found, kept)
    if (backend === 'sqlite') {
      assert.equal(failure.storeStale, kept)
      if (kept) assert.throws(() => loadAll(dir, { backend }), { code: 'STORAGE_STALE' })
      else assert.equal(loadAll(dir, { backend }).length, 1)
    }
    if (!found) add('乙')
    assert.deepEqual(rows(file).map(r => r.then.text), ['甲', '乙'])
    assert.deepEqual(loadAll(dir).map(r => r.then.text), ['甲', '乙'])
  })
}
