import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createServer } from '../packages/core/bin/mcp.mjs'
import { invoke } from './_cli.mjs'
import { dayOf, iso, rec, tmp, writeStore } from './_memory-search-helpers.mjs'

const umbrella = '那把折伞是什么颜色？'
function store(t, files) {
  const data = tmp(t)
  const mem = writeStore(path.join(data, 'plugin-data', 'biomimetic-memory'), files)
  const cli = (args, status = 0, lang = 'zh') => invoke(['search', '--data', data, '--lang', lang, ...args], status)
  const find = (query, ...args) => cli(['--query', query, ...args])
  // 即使宿主设过向量服务，也只比较两边的默认字面查询。
  const env = process.env
  process.env = { ...env, THEN_LATER_EMBED_PORT: '', WHALE_EMBED_PORT: '' }
  t.after(() => { process.env = env })
  const handle = createServer({ data, mem, lang: 'zh', profile: 'full' })
  let id = 0
  const mcp = async args => (await handle({ jsonrpc: '2.0', id: ++id, method: 'tools/call',
    params: { name: 'memory_search', arguments: args } })).result.structuredContent
  return { data, mem, cli, find, mcp }
}

test('同库十问，CLI 与 MCP 交回的编号、原文、时间及顺序一致', async t => {
  const pairs = [
    [umbrella, '折伞是墨绿色的。'], ['车票放哪了？', '车票夹在字典里。'],
    ['山顶有几座灯塔？', '山顶有两座灯塔。'], ['谁种了薄荷？', '阿岚种了薄荷。'],
    ['演出几点开始？', '演出晚上八点开始。'], ['午饭吃什么？', '午饭吃荞麦面。'],
    ['松鼠叼走了什么？', '松鼠叼走了栗子。'], ['暗号是什么？', '暗号是“月光”。'],
    ['Where did we meet?', 'We met at the harbor.'], ['Which train?', 'We took the silver train.']
  ]
  const exp = pairs.map(([, text], i) => rec('row-' + i, text, { min: i, then: { state: { at: iso(i), episode: 'e' + i } } }))
  const { data, find, mcp } = store(t, { exp })
  for (const [i, [query, text]] of pairs.entries()) {
    const got = await find(query)
    const expected = await mcp({ query })
    assert.equal(expected.status, 'ok', query)
    assert.deepEqual({ ok: got.ok, status: got.status, text: got.text }, expected, query)
    const hit = got.items.flatMap(group => group.records).find(r => r.id === exp[i].id)
    assert.equal(hit?.when, iso(i), query)
    assert.equal(hit.fields[0].text, text)
    assert.ok(expected.text.includes('（' + hit.id + '）') && expected.text.includes(text))
  }
  assert.deepEqual((await invoke(['recall', '--data', data, '--query', umbrella])).items, [])
  const entry = await invoke(['search', '--data', data, '--query', umbrella, '--lang', 'zh'], 0, true)
  assert.deepEqual(JSON.parse(entry), await find(umbrella))
})

test('无会话键的行可查，封存、撤回、带键及引用它们的行都不交出', async t => {
  const denied = [rec('sealed', '折伞隐藏甲'), rec('gone', '折伞隐藏乙'),
    ...['local:owner', 'group:1', ' ', false].map((chatKey, i) => rec('private' + i, '折伞隐藏丙', { chatKey }))]
  const { find, mcp } = store(t, {
    exp: [rec('a', '折伞可见甲'), rec('b', '折伞可见乙', { chatKey: null }), rec('c', '折伞可见丙', { chatKey: '' }),
      ...denied, ...denied.map(({ id }) => rec('via-' + id, '折伞隐藏引用', { then: { refs: [id] } }))],
    seal: [{ id: 'sealed', action: 'seal', at: iso(3), day: dayOf(3), note: '' }],
    tomb: [{ v: 1, id: 'gone', at: iso(3), reason: 'r', actor: 'test', hash: '0'.repeat(64) }]
  })
  for (const args of [[], ['--as-of', iso(1)]]) {
    const got = await find('折伞', ...args)
    assert.deepEqual(got.items.flatMap(g => g.records.map(r => r.id)), ['a', 'b', 'c'])
    assert.equal(got.text, (await mcp({ query: '折伞', ...(args.length ? { asOf: args[1] } : {}) })).text)
    assert.doesNotMatch(JSON.stringify(got), /隐藏|sealed|gone|private|via-/)
  }
})

test('按人须全部在场，翻回那天只给截至当时的原文和后记', async t => {
  const row = (id, personId, min) => rec(id, '书签' + id, { min, then: { state: { personId, episode: id, at: iso(min) } } })
  const { find, mcp } = store(t, {
    exp: [row('both', ['Lin', 'Jo'], 0), row('solo', 'Lin', 1), row('future', ['Lin', 'Jo'], 4320)],
    later: [{ id: 'both', at: iso(4321), day: dayOf(4321), thought: '改用纸条' }]
  })
  const got = await find('书签', '--who', 'Lin,Jo', '--as-of', '2026-03-02', '--limit', '2')
  assert.equal(got.text, (await mcp({ query: '书签', who: ['Lin', 'Jo'], asOf: '2026-03-02', limit: 2 })).text)
  assert.match(got.text, /书签both/)
  assert.doesNotMatch(JSON.stringify(got), /solo|future|纸条/)
  assert.match((await find('书签', '--who', 'Lin')).text, /书签solo/)
  assert.match((await find('书签')).text, /改用纸条/)
  assert.equal((await find('书签', '--limit=1')).items.length, 1)
})

test('查空和字数不足都成功，预算按语言选择', async t => {
  const { cli, find, mcp } = store(t, { exp: [rec('long', 'lighthouse ' + 'context '.repeat(4500))] })
  assert.equal((await find('quasar')).status, 'none')
  const partial = await find('lighthouse', '--max-chars', '2000')
  assert.equal(partial.status, 'partial')
  assert.match(partial.note, /--max-chars/)
  assert.equal(partial.text, (await mcp({ query: 'lighthouse', maxChars: 2000 })).text)
  for (const [lang, budget] of [['zh', 16000], ['en', 32000]]) {
    const got = await cli(['--query', 'lighthouse'], 0, lang)
    assert.equal([...got.text].length, budget)
  }
})

test('参数错点名开关，整段 stdout 是 JSON，退出码 1', async t => {
  const { cli } = store(t, {})
  for (const args of [[], ['--query', ' '], ['--query', '🌂'.repeat(501)], ['--who', 'a,,b'], ['--who='],
    ['--limit', '0'], ['--limit', '21'], ['--limit', '1.5'], ['--max-chars', '1999'], ['--max-chars', '64001'],
    ['--as-of', '2026-02-30'], ['--as-of', '2026-03-01T10:00'], ['--owner', 'true'], ['--sealed', 'true'], ['--maxChars', '2000']]) {
    const bad = await cli(!args.length || args[0] === '--query' ? args : ['--query', 'test', ...args], 1, 'en')
    assert.equal(bad.code, 'INVALID_INPUT')
    assert.ok(bad.error.includes(args[0]?.split('=')[0] ?? '--query'), bad.error)
    assert.doesNotMatch(bad.error, /\p{Script=Han}/u)
  }
  assert.equal((await cli(['--query', '🌂'.repeat(500)])).status, 'none')
})

test('后端不支持、库读不出分开报错，不交出原文', async t => {
  const { cli, mem } = store(t, { exp: [rec('a', '不可泄露'), '{bad'] })
  const args = ['--query', '查不到']
  const broken = await cli(args, 1)
  assert.equal(broken.code, 'SEARCH_STORE_UNREADABLE')
  assert.doesNotMatch(JSON.stringify(broken), /不可泄露|bad/)
  fs.writeFileSync(path.join(mem, 'memory.sqlite'), '')
  const unsupported = await cli(args, 1)
  assert.equal(unsupported.code, 'SEARCH_BACKEND_UNSUPPORTED')
  assert.match(unsupported.error, /sqlite/i)
})

test('实际迁移后核对原件，原件缺行时报错', { skip: !process.getBuiltinModule?.('node:sqlite') }, async t => {
  const { mem, find, cli, mcp } = store(t, { exp: [rec('a', '折伞是墨绿色的。')] })
  const argv = process.argv
  try {
    process.argv = [...argv.slice(0, 2), mem, '--write']
    await import('../tools/migrate-storage.mjs')
  } finally { process.argv = argv }
  const got = await find(umbrella)
  const expected = await mcp({ query: umbrella })
  assert.match(got.text, /墨绿色/)
  assert.equal(got.text, expected.text)
  assert.deepEqual(got.storage, { backend: 'file', relation: 'equal' })
  assert.deepEqual(got.vectors, { used: false, reason: 'sqlite' })
  fs.writeFileSync(path.join(mem, 'self-experience.jsonl'), '')
  const missing = await cli(['--query', umbrella], 1, 'en')
  assert.equal(missing.code, 'SEARCH_STORE_UNREADABLE')
  assert.match(missing.error, /missing 1/)
  assert.doesNotMatch(missing.error, /\p{Script=Han}/u)
})
