// 夹具里的卡片按东八区写着时刻；别的机器（CI 是 UTC）上也得比得上
process.env.TZ = 'Asia/Shanghai'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { addExperience, loadAll, recall, renderTwoPart } from '../packages/core/lib/self-experience.js'
import { cuesOf } from '../packages/core/lib/recall-cues.js'
import { surface } from '../packages/core/lib/injection.js'
import { projectRecord } from '../packages/core/lib/search-core.js'
import { searchMemory } from '../packages/core/lib/memory-search.js'
import { buildTools } from '../packages/core/bin/mcp.mjs'
import { tmp, writeStore, rec } from './_memory-search-helpers.mjs'

const at = '2025-08-01T08:00:00.000Z'
const row = (id, text, recallCues) => ({ id, at, day: at.slice(0, 10), source: 'chat', kind: '其它', weight: 'normal',
  then: { text, scene: '', thought: '', feeling: [], quote: null, state: { at, ...(recallCues ? { recallCues } : {}) } }, later: [], status: 'kept' })

test('写入核线索：去空白、去重、按码点数；不用和 unfinished 一起写', (t) => {
  const dir = tmp(t)
  const row = addExperience(dir, { text: '对头孢过敏', recallCues: ['  嗓子疼，去打个针  ', '嗓子疼，去打个针', '医生开消炎药'] })
  assert.deepEqual(row.then.state.recallCues, ['嗓子疼，去打个针', '医生开消炎药'])
  assert.equal(row.then.unfinished, '')
  for (const value of [undefined, null, []]) {
    const other = addExperience(dir, { text: '普通一件', recallCues: value })
    assert.equal('recallCues' in other.then.state, false)
  }
  for (const value of ['不是数组', [null], [''], ['一'], ['x'.repeat(121)], ['有\n换行'], ['有\u0000控制'], Array(6).fill(0).map((_, i) => '第' + i + '句')]) {
    assert.throws(() => addExperience(dir, { text: '不写进去', recallCues: value }), /recallCues/)
  }
  const emoji = '😀'.repeat(120)
  assert.equal(addExperience(dir, { text: '码点上限', recallCues: [emoji] }).then.state.recallCues[0], emoji)
})

test('宿主塞坏形状时不抛，只认安全的前五条', () => {
  const row = { then: { state: { recallCues: [null, 3, '  可以用的  ', '', 'x'.repeat(121), '可以用的', '第二句', '第三句', '第四句', '第五句', '第六句'] } } }
  assert.deepEqual(cuesOf(row), ['可以用的', '第二句', '第三句', '第四句', '第五句'])
  for (const row of [null, {}, { then: null }, { then: { state: { recallCues: '一句话' } } }]) assert.deepEqual(cuesOf(row), [])
})

test('投影分开放；只有线索能对上，展示、回执和搜索正文都没有线索原文', (t) => {
  const dir = tmp(t)
  const row = addExperience(dir, { text: '对头孢过敏', recallCues: ['injection throat', '暗号紫隼'] })
  const projected = projectRecord(row)
  assert.equal(projected.hasContent, true)
  assert.deepEqual(projected.cues.map(x => [x.kind, x.text]), [['recallCue', 'injection throat'], ['recallCue', '暗号紫隼']])
  assert.ok(projected.fields.every(x => x.kind !== 'recallCue'))
  const query = 'injection throat today'
  const [hit] = recall(dir, query, { ranker: 'related' })
  assert.equal(hit.id, row.id)
  assert.equal(hit.foundBy, 'cue')
  assert.equal('via' in hit, false, 'via 留给图扩展补进来的那几条')
  assert.deepEqual(hit.matchedIn, ['cue'])
  const answer = surface(dir, { chatKey: 'local:owner', text: query, ranker: 'related' })
  assert.equal(answer.id, row.id)
  assert.equal(answer.via, 'cue')
  assert.ok(answer.block.includes('对头孢过敏'))
  for (const text of [answer.block, renderTwoPart(hit), searchMemory(dir, query, { allows: () => true }).text]) {
    assert.ok(!text.includes('injection throat') && !text.includes('暗号紫隼'))
  }
  for (const profile of ['full', 'compact']) {
    const tool = buildTools({ mem: dir, data: dir, lang: 'zh', profile, similarCheck: false }).find(x => x.name === 'memory_write')
    assert.ok(tool.inputSchema.properties.recallCues)
    const receipt = tool.run({ text: '另一件', recallCues: ['绝不回显暗号'] })
    assert.equal(receipt.ok, true)
    assert.ok(!JSON.stringify(receipt).includes('绝不回显暗号'))
  }
})

test('原文一个词、线索一个词不能凑成两个证据', (t) => {
  const dir = writeStore(tmp(t), { exp: [row('mixed', 'marble', ['otter'])] })
  assert.deepEqual(recall(dir, 'marble otter cedar', { ranker: 'related' }), [])
  assert.equal(surface(dir, { chatKey: 'local:owner', text: 'marble otter cedar', ranker: 'related' }).reason, 'no-hit')
})

test('没线索、没新参数：旧夹具逐字节一致', (t) => {
  const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/recall-cues-baseline.json', import.meta.url), 'utf8'))
  const dir = writeStore(tmp(t), { exp: fixture.rows })
  // 夹具是改之前存的；卡片末句后来从「我不记得」改成「这里没有」，跟这里要核的无关
  const stable = value => JSON.stringify(value).replace(/- 现在时间：[^\\"]+/g, '- 现在时间：<动态>').replaceAll('没写下的，这里没有。', '没写下的，我不记得。')
  for (const ranker of ['literal', 'hybrid', 'related']) {
    const now = Date.parse('2026-01-01T00:00:00Z')
    const results = fixture.queries.map(text => {
      const { confirm, ...answer } = surface(dir, { chatKey: 'local:owner', text, ranker, now })
      return answer
    })
    assert.equal(stable(results), stable(fixture.surface[ranker]), 'surface/' + ranker)
  }
  for (const ranker of ['literal', 'hybrid', 'verified', 'embed', 'related']) {
    const results = fixture.queries.map(query => recall(dir, query, { ranker }))
    assert.equal(JSON.stringify(results), JSON.stringify(fixture.recall[ranker]), 'recall/' + ranker)
  }
  const results = fixture.queries.flatMap(query => ['zh', 'en'].map(lang => searchMemory(dir, query, { allows: () => true, lang })))
  assert.equal(JSON.stringify(results), JSON.stringify(fixture.search))
})
