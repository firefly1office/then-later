// 用同一份虚构记录换语言、换工具档。走 MCP 的工具表和实际调用，也检查进程内直接调用。
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { buildTools, createServer } from '../packages/core/bin/mcp.mjs'
import { dayOf } from '../packages/core/lib/as-of.js'
import { iso, rec, tmp, writeStore } from './_memory-search-helpers.mjs'

function config(t) {
  const data = tmp(t)
  return { data, mem: path.join(data, 'plugin-data', 'biomimetic-memory'), lang: 'zh' }
}

function client(cfg) {
  const handle = createServer(cfg)
  let id = 0
  const request = (method, params) => handle({ jsonrpc: '2.0', id: ++id, method, params })
  const tools = request('tools/list').result.tools
  return {
    tool: name => tools.find(tool => tool.name === name),
    async call(name, args) {
      const { result } = await request('tools/call', { name, arguments: args })
      return result.structuredContent
    }
  }
}

test('MCP 搜索同一组记录，中英文都能问，只有中文输出附后续', async t => {
  const cfg = config(t)
  writeStore(cfg.mem, { exp: [
    rec('exp_class', '周老师在 lighthouse 开课'),
    rec('exp_move', '改到西楼上课', { min: 300, then: { refs: ['exp_class'], state: { at: iso(300) } } })
  ] })
  for (const lang of ['zh', 'en']) {
    const { call, tool } = client({ ...cfg, lang })
    for (const query of ['lighthouse', '周老师']) {
      const result = await call('memory_search', { query })
      assert.equal(result.status, 'ok')
      assert.match(result.text, /周老师在 lighthouse 开课/)
      assert.equal(result.text.includes('改到西楼上课'), lang === 'zh', lang + ' / ' + query)
    }
    assert.match(tool('memory_search').description, /Chinese output.*中文输出时/)
  }
})

test('compact 留着未完事项，工具表不列提醒参数，旧参数整笔拒写', async t => {
  const cfg = { ...config(t), profile: 'compact' }
  const { call, tool } = client(cfg)
  const write = buildTools(cfg).find(tool => tool.name === 'memory_write')
  const entry = { text: '看了风车的图纸', unfinished: '再量一次叶片', confirm: true }
  assert.equal(tool('memory_waking'), undefined)
  assert.equal(tool('memory_unfinished'), undefined)
  for (const field of [{ remindOn: '2099-06-01' }, { remindWhen: ['风车'] }, { remindOn: null }, { remindWhen: [] }]) {
    const args = { ...entry, ...field }
    const result = await call('memory_write', args)
    assert.equal(result.code, 'INVALID_ARGUMENTS')
    assert.throws(() => write.run(args), { code: 'INVALID_ARGUMENTS' })
  }
  assert.deepEqual((await call('memory_read', {})).items, [])
  const props = tool('memory_write').inputSchema.properties
  assert.equal('remindOn' in props || 'remindWhen' in props, false)
  const { id } = await call('memory_write', entry)
  assert.ok(id)
  assert.equal((await call('memory_read', { id })).items[0].unfinished, entry.unfinished)
})

test('full 和默认档能登记和结案，五件同日同词最多列三件、查到时最多附一件', async t => {
  for (const [profile, lang] of [['full', 'en'], [undefined, 'zh']]) {
    const cfg = { ...config(t), profile, lang }
    const { call, tool } = client(cfg)
    const on = dayOf(Date.now())
    const ids = []
    for (let i = 1; i <= 5; i++) {
      const { id } = await call('memory_write', { text: '风车草图' + i, unfinished: '量叶片' + i, remindOn: on, remindWhen: ['风车'], confirm: true })
      assert.ok(id)
      ids.push(id)
    }
    const read = await client({ ...cfg, profile: 'compact' }).call('memory_read', { id: ids[0] })
    assert.deepEqual([read.items[0].remindOn, read.items[0].remindWhen], [on, ['风车']])
    assert.equal((await call('memory_waking', { peek: true })).block.match(/量叶片\d/g)?.length, 3)
    for (const name of ['memory_recall', 'memory_search']) {
      const hit = await call(name, { query: '风车' })
      assert.equal(hit.reminder.id, ids.at(-1))
      assert.equal(hit.reminder.text.match(/量叶片\d/g)?.length, 1)
    }
    assert.equal((await call('memory_unfinished', { id: ids.at(-1), state: 'done' })).ok, true)
    assert.equal((await call('memory_recall', { query: '风车' })).reminder.id, ids.at(-2))
    const props = tool('memory_write').inputSchema.properties
    assert.match(props.remindOn.description, lang === 'en' ? /up to 3/ : /最多 3 件/)
    assert.match(props.remindWhen.description, lang === 'en' ? /at most one/ : /最多附一件/)
  }
})
