import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { tmpDir, safeRemove } from './_safety.mjs'
import { createServer } from '../packages/core/bin/mcp.mjs'
import { addExperience, currentView, loadAll } from '../packages/core/lib/self-experience.js'
import { searchMemory } from '../packages/core/lib/memory-search.js'

// 这里仅查字面，不连运行测试的机器可能配置的向量服务。
for (const key of ['THEN_LATER_EMBED_PORT', 'WHALE_EMBED_PORT']) delete process.env[key]

function fixture(t) {
  const data = tmpDir()
  t.after(() => safeRemove(data))
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  function client(options) {
    const handle = createServer({ data, mem, ...options })
    let id = 0
    const rpc = (method, params) => handle({ jsonrpc: '2.0', id: ++id, method, params }).result
    const schema = rpc('tools/list').tools.find(tool => tool.name === 'memory_write')?.inputSchema
    const call = (name, args) => rpc('tools/call', { name, arguments: args }).structuredContent
    return { schema, call, write: args => call('memory_write', args) }
  }
  return { mem, client }
}

test('49.3 两档写同一段，重开后搜其中一句也能看到前文，who 仍独立可查', t => {
  const { mem, client } = fixture(t)
  const first = client({ lang: 'zh', profile: 'compact' }).write({ text: '值班人换成了阿澄', who: ['小青', '阿澄'], episode: '  灯塔轮班  ' })
  assert.equal(first.ok, true, first.error)
  const next = client({ lang: 'en', profile: 'full' })
  const second = next.write({ text: '黄铜钥匙放在窗台', who: ['小青'], episode: '灯塔轮班' })
  assert.equal(second.ok, true, second.error)
  const row = currentView(mem, first.id)
  assert.equal(row.then.state.episode, '灯塔轮班')
  assert.deepEqual(row.then.state.personId, ['小青', '阿澄'])
  assert.equal('chatKey' in row, false)
  assert.deepEqual(next.call('memory_read', { who: ['阿澄'] }).items.map(x => x.id), [first.id])
  const found = next.call('memory_search', { query: '黄铜钥匙' })
  assert.match(found.text, /值班人换成了阿澄/)
  assert.match(found.text, /黄铜钥匙放在窗台/)
})

test('49.3 同名同人不同会话分组，只有宿主能给行上的 chatKey', t => {
  const { mem, client } = fixture(t)
  const text = '薄荷书签夹在第一页'
  const episode = '书签'
  const a = client({ chatKey: 'local:owner', owner: true })
  const b = client({ chatKey: 'group:shelf' })
  const own = a.write({ text, episode, who: ['阿澄'] })
  assert.ok(own.id, own.error)
  const other = b.write({ text, episode, who: ['阿澄'] })
  assert.ok(other.id, '另一会话的相近原文不进确认回执')
  assert.equal(b.write({ text, episode, who: ['阿澄'] }).similar.id, other.id)
  const js = addExperience(mem, { text: '薄荷书签换成了丁香', chatKey: 'group:shelf', state: { episode, personId: '阿澄' } })
  const found = searchMemory(mem, '薄荷书签', { allows: () => true })
  assert.deepEqual(found.items.map(item => item.records.map(record => record.id).sort()).sort(),
    [[own.id], [other.id, js.id].sort()].sort())
  const shown = a.call('memory_search', { query: '薄荷书签' })
  assert.ok(shown.text.includes(own.id))
  assert.doesNotMatch(shown.text, /丁香/)
  for (const extra of [{ chatKey: 'local:owner' }, { state: { chatKey: 'local:owner' } }, { state: { episode } }]) {
    const result = b.write({ text, episode, ...extra })
    assert.equal(result.code, 'INVALID_ARGUMENTS')
    assert.match(result.error, /Unknown field arguments\.(chatKey|state)/)
  }
  assert.throws(() => addExperience(mem, { text, chatKey: ['local:owner'] }), /chatKey/)
  assert.equal(loadAll(mem).length, 3)
})

test('49.3 两档和两种语言都按去掉首尾空白后的码点数检查，非法名字不落盘', t => {
  for (const profile of ['full', 'compact']) for (const lang of ['zh', 'en']) {
    const { mem, client } = fixture(t)
    const { schema, write } = client({ profile, lang })
    assert.equal(schema.properties.episode?.type, 'string')
    assert.match(schema.properties.episode.description, lang === 'zh' ? /分组/ : /group/i)
    assert.ok(!schema.properties.chatKey && !schema.properties.state)
    assert.equal(client({ profile, lang, readonly: true }).schema, undefined)
    const name = '🌊'.repeat(200)
    for (const episode of ['', '  ', name + '潮', 1, ['潮']]) {
      const failure = write({ text: '不该落盘', episode })
      assert.equal(failure.ok, false)
      assert.match(failure.error, /episode/)
    }
    for (const episode of ['潮', name]) {
      const row = write({ text: '出海', episode: '  ' + episode + '  ', confirm: true })
      assert.equal(currentView(mem, row.id).then.state.episode, episode)
    }
    const legacy = write({ text: '旧格式照写', episode: null })
    assert.equal('episode' in currentView(mem, legacy.id).then.state, false)
    assert.equal(loadAll(mem).length, 3)
  }
})
