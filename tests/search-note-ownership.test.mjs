// Two identical stores apart from notes that must not be disclosed.
// Check the complete result, including rank, passages, reference counts and basis.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { tmp, writeStore, rec, iso } from './_memory-search-helpers.mjs'
import { searchMemory, searchablePassages } from '../packages/core/lib/memory-search.js'
import { sqliteAvailable } from '../packages/core/lib/sqlite-store.js'
import { createServer } from '../packages/core/bin/mcp.mjs'
import { createApp } from '../packages/core/bin/serve.mjs'

const migration = fileURLToPath(new URL('../tools/migrate-storage.mjs', import.meta.url))
const allows = () => true
const secret = /紫罗兰|老槐树|雪松|黑曜石|铜铃|风信子/
const queries = ['纸船小店', '灯塔停业', '木桥改道', '渡口新图', '紫罗兰', '老槐树', '黑曜石']
function sample(t, hidden, migrated = false) {
  const data = tmp(t)
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  const later = [
    { at: iso(1), thought: '木桥改道' },
    ...(hidden ? [
      { at: iso(5), id: 'exp_b', thought: '紫罗兰', feeling: ['雪松'] },
      { at: iso(6), sealed: true, thought: '老槐树' },
      { at: iso(7), id: '', thought: '铜铃' },
      { at: iso(8), id: 'exp_c', thought: '风信子' }
    ] : []),
    { at: iso(2), id: 'exp_a', thought: '灯塔停业' }
  ]
  const state = { personId: '小舟' }
  writeStore(mem, {
    exp: [
      rec('exp_a', '纸船小店', { then: { state }, later }),
      rec('exp_b', '合上的册子', { sealed: true }),
      rec('exp_c', '渡口新图', { min: 3, then: { state, refs: ['exp_a'] } })
    ],
    later: [
      { id: 'exp_a', at: iso(2.5), thought: '晴空' },
      ...(hidden ? [{ id: 'exp_a', at: iso(9), thought: '黑曜石', sealed: true }] : [])
    ]
  })
  if (migrated) execFileSync(process.execPath, [migration, mem, '--write'], { stdio: 'pipe' })
  return { data, mem, token: 't'.repeat(32), owner: true, lang: 'zh', profile: 'full', searchExtensions: true }
}

function compare(a, b, label) {
  assert.doesNotMatch(JSON.stringify(a), secret, label)
  assert.deepEqual(a, b, label)
}

test('向量补算的全库和单次候选都不能读到隐藏笔记', t => {
  const a = sample(t, true), b = sample(t, false)
  for (const view of [undefined, { allows }]) {
    const passages = searchablePassages(a.mem, view)
    assert.match(JSON.stringify(passages), /灯塔停业/)
    compare(passages, searchablePassages(b.mem, view), 'vector input')
  }
})

test('按人和按时点找，代表行仍能认领同编号另一行登记的独占旧号', t => {
  const mem = writeStore(tmp(t), {
    exp: [
      rec('r', '灯塔纸船', { then: { state: { personId: '小舟' } } }),
      rec('r', '同一经历另一行', { min: 200, formerId: 'old-owner' })
    ],
    later: [
      { id: 'old-owner', at: iso(1), thought: '翠竹开花' },
      { id: 'old-owner', at: iso(2), thought: '紫罗兰', sealed: true }
    ]
  })
  for (const asOf of [null, iso(100)]) {
    const found = searchMemory(mem, '翠竹开花', { allows, personId: '小舟', asOf })
    assert.match(found.text, /翠竹开花/)
    assert.doesNotMatch(found.text, secret)
  }
})

test('只剩隐藏后记的空白行不能作为别条回想的可见出处', t => {
  const dir = writeStore(tmp(t), {
    exp: [
      rec('basis', '  ', { later: [{ thought: '老槐树', sealed: true }] }),
      rec('child', '飞鱼信笺', { then: { refs: ['basis'] } })
    ]
  })
  assert.equal(searchMemory(dir, '飞鱼信笺', { allows }).status, 'none')
})

for (const migrated of [false, true]) {
  const mode = migrated ? '迁移后' : '原件'
  const skip = migrated && !sqliteAvailable()
  test(mode + '：搜索与没有错属或封存后记的对照库完全一致', { skip }, t => {
    const a = sample(t, true), b = sample(t, false)
    for (const extra of [{}, { lang: 'en' }, { personId: '小舟' }, { asOf: iso(7) }, { basisChars: 2000 }]) {
      const options = { allows, ...extra }
      for (const q of queries) {
        const control = searchMemory(b.mem, q, options)
        if (q === '灯塔停业' || q === '木桥改道') assert.match(control.text, new RegExp(q))
        compare(searchMemory(a.mem, q, options), control, q + JSON.stringify(extra))
      }
    }
  })

  test(mode + '：MCP 和 HTTP 按编号与搜索一致，保留无编号旧笔、本人和合法事件', { skip }, async t => {
    const cfg = sample(t, true)
    const rpc = createServer(cfg)
    const app = createApp(cfg)
    async function mcp(name, args) {
      const reply = await rpc({ jsonrpc: '2.0', method: 'tools/call', id: 1, params: { name, arguments: args } })
      assert.ok(!reply.error && !reply.result.isError)
      assert.deepEqual(JSON.parse(reply.result.content[0].text), reply.result.structuredContent)
      return reply.result.structuredContent
    }
    async function http(name, args) {
      const reply = await app.handle({ method: 'POST', url: '/v1/tools/' + name,
        headers: { authorization: 'Bearer ' + cfg.token, host: '127.0.0.1', 'content-type': 'application/json' },
        body: JSON.stringify(args) })
      assert.equal(reply.status, 200)
      return reply.body.result
    }
    for (const call of [mcp, http]) {
      const read = await call('memory_read', { id: 'exp_a' })
      assert.doesNotMatch(JSON.stringify(read), secret)
      assert.deepEqual(read.items[0].later, ['木桥改道', '灯塔停业', '晴空'])
      for (const query of queries) {
        const found = await call('memory_search', { query })
        assert.ok(found.ok)
        assert.doesNotMatch(JSON.stringify(found), secret, call.name + query)
        if (query === '纸船小店') assert.match(found.text, /灯塔停业/)
      }
    }
  })
}
