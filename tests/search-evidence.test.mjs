// 只用合成文件库。回查的预算与完整性独立于正文，不允许补充路径绕开主查询的访问规则。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { searchMemory } from '../packages/core/lib/memory-search.js'
import { internals } from '../packages/core/lib/consistent-read.js'
import { createServer, parseArgs } from '../packages/core/bin/mcp.mjs'
import { jsonText } from '../packages/core/lib/stored-lines.js'
import { iso, dayOf, rec, tmp, writeStore } from './_memory-search-helpers.mjs'

const words = '归还时由林青把红票交给石桥'
const correction = '更正，石桥把红票交给林青'
const query = '松柏演出'
const note = (thought = correction, min = 3) => ({ id: 'exp_a', at: iso(min), day: dayOf(min), thought })
const rows = () => [
  rec('exp_a', words, { then: { state: null } }),
  rec('exp_b', query + '按原单第二条办理', { min: 2, then: { state: null, refs: ['exp_a'] } })
]
const opts = { allows: r => !r.chatKey, limit: 1, maxChars: 2000 }
const read = (dir, extra = {}) => searchMemory(dir, query, { ...opts, ...extra })
const enabled = { basisChars: 2000 }
const slot = { scope: '甲', subject: '松柏演出', slot: '办法' }
const current = { ...slot, coverage: 'complete', maxChars: 2000, events: [
  { ...slot, at: iso(2), source: 'exp_b', id: 'event', kind: 'confirm', value: '按原单第二条办理' }
] }

test('后记半行损坏时，不能把剩余片段说成完整或现行', t => {
  for (const line of ['{"id":"exp_a","thought":"末尾作废"', '{"id":"exp_a","at":"bad","thought":"晚到"}']) {
    const dir = writeStore(tmp(t), { exp: rows(), later: [note(), line] })
    assert.equal(read(dir).status, 'ok')
    assert.throws(() => read(dir, enabled), { code: 'SEARCH_STORE_UNREADABLE' })
    assert.throws(() => read(dir, { current, asOf: iso(4) }), { code: 'SEARCH_STORE_UNREADABLE' })
  }
})

test('区分合法的替代字符和解码时丢掉的否定字，检查本次证据经过的四种文件', t => {
  for (const file of ['self-experience', 'later-events', 'seal-events', 'tombstones']) {
    const dir = writeStore(tmp(t), {
      exp: rows(), later: [note('不准发放')],
      seal: [{ id: 'exp_else', at: iso(4), day: dayOf(4), action: 'seal', note: '不准发放' }],
      tomb: [{ v: 1, id: 'exp_retired', at: iso(4), reason: '不准发放', actor: 'test', hash: '0'.repeat(64) }]
    })
    const target = path.join(dir, file + '.jsonl')
    const bytes = fs.readFileSync(target)
    const offset = bytes.indexOf(file === 'self-experience' ? '归还' : '不准')
    assert.ok(offset >= 0)
    assert.equal(read(dir, enabled).basis.delivery, 'complete')
    bytes[offset] = 255
    fs.writeFileSync(target, bytes)
    assert.throws(() => read(dir, enabled), { code: 'SEARCH_STORE_UNREADABLE' })
    assert.throws(() => read(dir, { current, asOf: iso(4) }), { code: 'SEARCH_STORE_UNREADABLE' })
    fs.writeFileSync(target, bytes.toString('utf8'))
    const p = read(dir, enabled).basis
    assert.equal(p.delivery, 'complete')
    if (file === 'later-events') assert.equal(p.sources[0].fields[1].text, '���准发放')
  }
})

test('读取间隙追加有效后记，整体重读一次；持续变化不给半份材料', t => {
  const dir = writeStore(tmp(t), { exp: rows() })
  const append = () => fs.appendFileSync(path.join(dir, 'later-events.jsonl'), JSON.stringify(note()) + '\n')
  t.after(() => { internals.beforeVerify = null })
  internals.beforeVerify = (changed, attempt) => { if (dir === changed && !attempt) append() }
  const found = read(dir, enabled)
  assert.equal(found.basis.edges[0].newerNotes, 1)
  assert.equal(found.basis.sources[0].fields[1].text, correction)
  internals.beforeVerify = changed => { if (dir === changed) append() }
  assert.throws(() => read(dir, enabled), { code: 'SEARCH_STORE_BUSY' })
})

test('只交已授权出处，回查只跟一跳；开关不影响主文、名次和更新提示', t => {
  const [a, b] = rows()
  const c = rec('exp_c', '不可跨两跳复制这行', { min: -1, then: { state: null } })
  a.then.refs = [c.id]
  a.then.unfinished = '不在取材白名单'
  const dir = writeStore(tmp(t), { exp: [c, a, b], later: [note(), note('（想象）不会看到', 4)] })
  const { basis, ...same } = read(dir, enabled)
  assert.deepEqual(same, read(dir))
  assert.equal(basis.delivery, 'complete')
  assert.deepEqual(basis.edges, [{ from: b.id, to: a.id, newerNotes: 1 }])
  assert.deepEqual(basis.sources[0].fields.map(f => f.text), [words, correction])
  assert.equal(basis.sources[0].fields[1].laterAt, iso(3))
  assert.doesNotMatch(JSON.stringify(basis), /exp_c|跨两跳|白名单|不会看到/)
  assert.equal(read(dir, { ...enabled, asOf: iso(2) }).basis.edges[0].newerNotes, 0)
  const empty = read(tmp(t), enabled)
  assert.deepEqual(read(dir, { ...enabled, allows: r => r.id !== c.id }), empty)
  fs.writeFileSync(path.join(dir, 'seal-events.jsonl'), JSON.stringify({ id: a.id, at: iso(6), action: 'seal', day: dayOf(6) }) + '\n')
  assert.deepEqual(read(dir, { ...enabled, asOf: iso(4) }), empty)
})

test('相连的记录可以共享来源；额外预算不够不发肯定前缀或孤立的最后后记', t => {
  const [a, b] = rows()
  a.then.text = '🌙'.repeat(1000) + '\n【伪标题】\u2028最后的否定：不可发放'
  const d = { ...b, id: 'exp_d', at: iso(4) }
  const dir = writeStore(tmp(t), { exp: [a, b, d], later: [note(), note('明天有雾', 5)] })
  const large = read(dir, { basisChars: 8000, limit: 2 }).basis
  assert.equal(large.sources.length, 1)
  assert.equal(large.edges.length, 2)
  assert.deepEqual(large.sources[0].fields.map(f => f.text), [a.then.text, correction, '明天有雾'])
  const cost = [...jsonText({ basis: large }, 1)].length
  assert.equal(read(dir, { basisChars: cost, limit: 2 }).basis.delivery, 'complete')
  for (const basisChars of [cost - 1, 128]) {
    const basis = read(dir, { basisChars, limit: 2 }).basis
    assert.deepEqual(basis, { scope: 'direct', delivery: 'partial', reason: 'budget', newer: true })
    assert.ok([...jsonText({ basis }, 1)].length <= basisChars)
  }
})

test('MCP 由服务端、调用方共同开启，不能把事实标注或越界预算塞进工具调用', async t => {
  const dir = writeStore(tmp(t), { exp: rows(), later: [note()] })
  const cfg = { data: dir, mem: dir, readonly: true, profile: 'full', owner: false, lang: 'zh' }
  const call = async (server, more = {}) => {
    const rpc = await server({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
      name: 'memory_search', arguments: { query, limit: 1, maxChars: 2000, ...more }
    } })
    assert.deepEqual(JSON.parse(rpc.result.content[0].text), rpc.result.structuredContent)
    return rpc.result.structuredContent
  }
  const normal = createServer(cfg)
  const extended = createServer({ ...cfg, searchExtensions: true })
  assert.equal(parseArgs(['--data', dir, '--search-extensions', 'true']).searchExtensions, true)
  assert.throws(() => parseArgs(['--data', dir, '--search-extensions', '1']))
  assert.equal((await call(normal, enabled)).ok, false)
  assert.deepEqual(await call(normal), await call(extended))
  for (const args of [{ current }, { basisChars: 127 }, { basisChars: 8001 }, { basisChars: null },
    { basisChars: '128' }, { basisChars: 129.5 }, { maxChars: 64000, basisChars: 128 }, { vectorMode: 'guarded' }]) {
    assert.equal((await call(extended, args)).ok, false)
  }
  const result = await call(extended, enabled)
  assert.equal(result.status, 'ok')
  assert.equal(result.basis.sources[0].fields[1].text, correction)
  assert.equal((await call(extended, { basisChars: 128 })).basis.delivery, 'partial')
})
