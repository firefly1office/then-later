import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { recallDual } from '../packages/core/lib/dual-recall.js'
import { addExperience, setSealed } from '../packages/core/lib/self-experience.js'
import { refreshVectors } from '../packages/core/lib/refresh-vectors.js'
import { createMeaningSearch } from '../packages/core/lib/search-by-meaning.js'
import { readVectors, PROBE } from '../packages/core/lib/vector-file.js'
import { isVectorLine } from '../packages/core/lib/withdrawal-plan.js'
import { readEmbedPrefixes } from '../packages/core/lib/embed-prefixes.js'
import { SMALL_TALK, SMALL_TALK_BATCH } from '../packages/core/lib/small-talk.js'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { tmp } from './_memory-search-helpers.mjs'
import { fakeEmbed, isQuiz, linesOf, vectorLines, vectorsFile } from './_vectors-helpers.mjs'

const KIND = 'prefix-test'
const prefixes = { query: 'query: ', text: 'passage: ' }

test('原文、线索、认模型和 200 句闲话分别接对前缀；闲话不占 added / missing / max', async (t) => {
  const dir = tmp(t), embed = fakeEmbed()
  const id = addExperience(dir, { text: '对头孢过敏', recallCues: ['嗓子疼去打针'] }).id
  const result = await refreshVectors(dir, { embed, embedKind: KIND, prefixes, max: 1 })
  assert.deepEqual([result.added, result.missing, result.calm], [1, 1, 0])
  const ordinary = embed.sent.filter(text => !isQuiz(text))
  assert.ok(ordinary.includes('passage: 对头孢过敏'))
  assert.ok(ordinary.includes('passage: ' + PROBE))
  assert.ok(embed.calmSent.includes('query: 早啊') && embed.calmSent.includes('query: I am going to sleep now.'))
  assert.ok(!ordinary.includes(PROBE) && !ordinary.includes('早啊'))
  assert.ok(!embed.sent.includes('passage: 嗓子疼去打针'), 'max 只限制原文和线索段')
  const lines = vectorLines(dir, { calm: true })
  assert.equal(lines.filter(x => x.type === 'text').length, 1)
  assert.equal(lines.filter(x => x.type === 'calm').length, 200)
  assert.ok(lines.findIndex(x => x.type === 'calm') > lines.findLastIndex(x => x.type === 'text'))
  assert.ok(lines.filter(x => x.type === 'calm').every((x, i) => x.batch === SMALL_TALK_BATCH && isVectorLine(x)))
  assert.deepEqual([...readVectors(dir, KIND).calm.keys()].length, 200)
  assert.deepEqual(vectorLines(dir)[0].prefixes, prefixes)

  const rest = await refreshVectors(dir, { embed, embedKind: KIND, prefixes })
  assert.deepEqual([rest.added, rest.missing, rest.calm], [1, 0, 0])
  assert.ok(embed.sent.includes('passage: 嗓子疼去打针'))
  assert.equal(linesOf(dir, id).length, 2)
  embed.sent = []
  const before = fs.statSync(vectorsFile(dir)).mtimeMs
  assert.deepEqual((await refreshVectors(dir, { embed, embedKind: KIND, prefixes })).calm, 0)
  assert.deepEqual(embed.sent, ['passage: ' + PROBE])
  assert.equal(fs.statSync(vectorsFile(dir)).mtimeMs, before)
})

test('换前缀全部重算；旧文件没有 prefixes 就等于空前缀', async (t) => {
  const dir = tmp(t)
  addExperience(dir, { text: '窗边台灯', recallCues: ['灯不亮了'] })
  const first = fakeEmbed(), second = fakeEmbed({ salt: 'second' })
  await refreshVectors(dir, { embed: first, embedKind: KIND })
  assert.equal('prefixes' in vectorLines(dir)[0], false)
  first.sent = []
  await refreshVectors(dir, { embed: first, embedKind: KIND })
  assert.deepEqual(first.sent, [PROBE])
  const changed = await refreshVectors(dir, { embed: second, embedKind: KIND, prefixes })
  assert.deepEqual([changed.added, changed.removed, changed.calm], [2, 2, 0])
  assert.deepEqual(vectorLines(dir)[0].prefixes, prefixes)
  assert.ok(second.calmSent.includes('query: 早啊') && second.sent.includes('passage: 窗边台灯') && second.sent.includes('passage: 灯不亮了'))
})

test('撤回删除同 id 的原文和线索向量，200 句闲话仍保留；封存后不送线索', async (t) => {
  const dir = tmp(t), embed = fakeEmbed()
  const gone = addExperience(dir, { text: '对头孢过敏', recallCues: ['嗓子疼去打针'] }).id
  addExperience(dir, { text: '留着的一件', recallCues: ['另一句线索'] })
  await refreshVectors(dir, { embed, embedKind: KIND })
  assert.equal(linesOf(dir, gone).length, 2)
  assert.equal(eraseExperience(dir, { id: gone, actor: 'self', reason: '测试' }).removed.vectors, 2)
  assert.equal(linesOf(dir, gone).length, 0)
  assert.equal(vectorLines(dir, { calm: true }).filter(x => x.type === 'calm').length, 200)
  const sealed = addExperience(dir, { text: '要封存', recallCues: ['不能送这句'] }).id
  setSealed(dir, { id: sealed })
  embed.sent = []
  await refreshVectors(dir, { embed, embedKind: KIND })
  assert.ok(!embed.sent.includes('要封存') && !embed.sent.includes('不能送这句'))
})

test('环境变量末尾冒号补空格；createMeaningSearch 的问句也接 query 前缀', async (t) => {
  assert.deepEqual(readEmbedPrefixes({ THEN_LATER_EMBED_QUERY_PREFIX: 'query:', THEN_LATER_EMBED_TEXT_PREFIX: 'passage:' }), prefixes)
  const dir = tmp(t), embed = fakeEmbed()
  addExperience(dir, { text: '窗边台灯需要修理' })
  const search = createMeaningSearch(dir, { embed, embedKind: KIND, prefixes, wait: 10000 })
  const result = await search('窗边台灯', { allows: () => true })
  assert.equal(result.vectors.used, true)
  assert.ok(embed.sent.includes('query: 窗边台灯'))
  assert.ok(embed.sent.includes('passage: 窗边台灯需要修理'))
})

test('中英文闲话各 100 句，没有重复；不带数字和人名，免得跟谁的记忆撞上', () => {
  for (const list of [SMALL_TALK.zh, SMALL_TALK.en]) assert.deepEqual([list.length, new Set(list).size], [100, 100])
  for (const line of [...SMALL_TALK.zh, ...SMALL_TALK.en]) assert.doesNotMatch(line, /\d/)
  // 英文句中大写开头的词只许是 I
  for (const line of SMALL_TALK.en) assert.deepEqual(line.split(/[.!?]\s+/).flatMap(part => part.split(/\s+/).slice(1)).filter(word => /^[A-Z]/.test(word) && !/^I\b/.test(word)), [], line)
  assert.match(SMALL_TALK_BATCH, /^[0-9a-f]{16}$/)
})

test('双路召回的前缀只给一个，另一个当空的；形状不对就报错', async (t) => {
  const dir = tmp(t), sent = []
  addExperience(dir, { text: '灯塔的窗坏了' })
  const embed = async texts => { sent.push(...texts); return texts.map((_, i) => [1, i + 1]) }
  const ask = prefixes => recallDual(dir, '灯塔', { port: 1, allows: () => true, embed, layer: 'episodic', deep: false, prefixes }).catch(error => { assert.match(error.message, /fetch failed|prefixes/); return error.message })
  await ask({ query: 'query: ' })
  assert.deepEqual(sent, ['query: 灯塔', '灯塔的窗坏了'])
  assert.match(await ask({ query: 1 }), /prefixes/)
})
