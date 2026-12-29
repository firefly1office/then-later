import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, parseArgs } from '../packages/core/bin/mcp.mjs'
import { tmpDir, safeRemove } from './_safety.mjs'

function client(t, readonly = false, lang = 'zh') {
  const data = tmpDir('mcp-args-')
  t.after(() => safeRemove(data))
  const prev = process.env.THEN_LATER_LOCAL_RECALL_PORT
  process.env.THEN_LATER_LOCAL_RECALL_PORT = '8081'
  const cfg = parseArgs(['--data', data, '--owner', 'true', '--imagined', 'true', '--lang', lang])
  let handle
  try { handle = createServer({ ...cfg, readonly }) } finally {
    if (prev === undefined) delete process.env.THEN_LATER_LOCAL_RECALL_PORT
    else process.env.THEN_LATER_LOCAL_RECALL_PORT = prev
  }
  const send = (method, params) => handle({ jsonrpc: '2.0', method, params, id: 1 })
  const tools = send('tools/list').result.tools
  const tool = name => tools.find(x => x.name === 'memory_' + name)
  const call = async (name, args) => (await send('tools/call', { name: 'memory_' + name, arguments: args })).result.structuredContent
  return { tool, call, send }
}

test('动作说明列出必填项，漏填或空白指出字段', async t => {
  const { tool, call } = client(t)
  for (const [name, action, key, extra] of [
    ['chapter', 'open', 'name'], ['chapter', 'rename', 'id'], ['chapter', 'rename', 'name', { id: 'a' }],
    ['chapter', 'close', 'id'], ['unsaid', 'leave', 'text'], ['unsaid', 'spoken', 'id'],
    ['unsaid', 'discard', 'id'], ['imagined', 'leave', 'text'], ['imagined', 'letgo', 'id']
  ]) {
    assert.match(tool(name).description, new RegExp(action + '.{0,30}' + key))
    for (const args of [{ action, ...extra }, { action, ...extra, [key]: '  ' }]) {
      const bad = await call(name, args)
      assert.match(bad.code, /^INVALID_/)
      assert.match(bad.error, new RegExp(key))
    }
  }
})

test('整数声明有上下界，错误指出字段和取值', async t => {
  const { tool, call } = client(t)
  for (const [name, key, min, max, extra] of [
    ['recap', 'days', 1, 366],
    ['attention', 'turn', 0, Number.MAX_SAFE_INTEGER, { trigger: 'wake' }],
    ['recall_local', 'limit', 0, 10, { query: 'q' }], ['search', 'limit', 1, 20, { query: 'q' }]
  ]) {
    const field = tool(name).inputSchema.properties[key]
    assert.deepEqual([field.type, field.minimum, field.maximum], ['integer', min, max])
    for (const n of [min - 1, max + 1, 1.5]) {
      const bad = await call(name, { ...extra, [key]: n })
      assert.match(bad.code, /^(INVALID_|SEARCH_ARG_INVALID)/)
      assert.match(bad.error, new RegExp(key + '.*' + min + '.*' + max))
    }
  }
})

test('翻读和召回的条数填多了按 50 算，不报错；说明里写着上限', async t => {
  const { tool, call } = client(t)
  for (let i = 0; i < 52; i++) await call('write', { text: '第 ' + i + ' 只纸船', confirm: true })
  for (const [name, args] of [['read', {}], ['recall', { query: '纸船' }]]) {
    assert.match(tool(name).inputSchema.properties.limit.description, /50/)
    assert.equal((await call(name, { ...args, limit: 100 })).items.length, 50, name)
    const bad = await call(name, { ...args, limit: -1 })
    assert.match(bad.error, /limit.*不小于 0/)
  }
})

test('搜索、正文上限和不相容的参数说清怎么改', async t => {
  for (const lang of ['zh', 'en']) {
    const { tool, call } = client(t, false, lang)
    for (const [name, key, n] of [['search', 'query', 500], ['write', 'text', 2000], ['detail', 'query', 500], ['recall_dual', 'query', 500]]) {
      assert.match(tool(name).inputSchema.properties[key].description, new RegExp(n))
      const bad = await call(name, { [key]: 'x'.repeat(n + 1) })
      assert.match(bad.code, /^(INVALID_|SEARCH_ARG_INVALID)/)
      assert.match(bad.error, new RegExp(key + '.*' + n))
    }
    for (const [name, args, field] of [['read', { from: '2001-02-29' }, 'from'], ['read', { asOf: 'bad' }, 'asOf'],
      ['recall', { ranker: 'literal', context: '船' }, 'context'], ['write', { text: ' ' }, 'text']]) {
      const bad = await call(name, args)
      assert.match(bad.code, /^INVALID_/)
      assert.match(bad.error, new RegExp(field))
    }
    assert.equal((await call('write', { text: 'x'.repeat(2000) })).ok, true)
    assert.equal((await call('search', { query: '🐟'.repeat(500) })).ok, true)
  }
})

test('只读只提示查看和预览，保留测试功能标记', t => {
  const { tool, send } = client(t, true)
  for (const name of ['unsaid', 'imagined']) {
    assert.match(tool(name).description, /list/)
    assert.doesNotMatch(JSON.stringify(tool(name)), /\b(leave|letgo|spoken|discard)\b/)
  }
  assert.match(tool('imagined').description, /Test feature.*测试功能/)
  assert.doesNotMatch(tool('waking').description, /once per day|每天只出一次/)
  assert.doesNotMatch(send('initialize').result.instructions, /memory_revise/)
})
