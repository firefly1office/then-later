import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { recallDual } from '../packages/core/lib/dual-recall.js'
import { addExperience, reviseExperience, setSealed } from '../packages/core/lib/self-experience.js'
import { fillVectors, refreshVectors } from '../packages/core/lib/refresh-vectors.js'
import { createMeaningSearch } from '../packages/core/lib/search-by-meaning.js'
import { searchMemory } from '../packages/core/lib/memory-search.js'
import { readVectors, PROBE } from '../packages/core/lib/vector-file.js'
import { isVectorLine } from '../packages/core/lib/withdrawal-plan.js'
import { readEmbedPrefixes } from '../packages/core/lib/embed-prefixes.js'
import { SMALL_TALK, SMALL_TALK_BATCH } from '../packages/core/lib/small-talk.js'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { tmp } from './_memory-search-helpers.mjs'
import { fakeEmbed, isQuiz, isSmallTalk, linesOf, vectorLines, vectorsFile } from './_vectors-helpers.mjs'

const KIND = 'prefix-test'
const prefixes = { query: 'query: ', text: 'passage: ' }
const calmIn = (dir) => vectorLines(dir, { calm: true }).filter(row => row?.type === 'calm').length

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

test('先补原文和后记，再补线索：线索没齐不耽误按意思找；跟原文一字不差的线索算原文', async (t) => {
  const dir = tmp(t), embed = fakeEmbed()
  const id = addExperience(dir, { text: '对头孢过敏', recallCues: ['嗓子疼去打针', '医生开消炎药'] }).id
  addExperience(dir, { text: '不吃花生', recallCues: ['不吃花生', '买点心的时候'] })
  reviseExperience(dir, { id, thought: '青霉素也不行' })
  const result = await refreshVectors(dir, { embed, embedKind: KIND, max: 3 })
  assert.deepEqual([result.added, result.missing], [3, 3])
  assert.deepEqual(embed.sent.filter(text => text !== PROBE), ['对头孢过敏', '青霉素也不行', '不吃花生'])
  const [vector] = await embed(['不吃花生'])
  assert.equal(searchMemory(dir, '不吃花生', { allows: () => true, vector, embedKind: KIND }).vectors.used, true)
  embed.sent = []
  await refreshVectors(dir, { embed, embedKind: KIND })
  assert.deepEqual(embed.sent.filter(text => text !== PROBE), ['嗓子疼去打针', '医生开消炎药', '买点心的时候'])
})

test('原文一补齐就存下，不等线索算完：这时候问，已经能按意思找', async (t) => {
  const dir = tmp(t), plain = fakeEmbed(), ready = []
  for (let n = 0; n < 12; n++) addExperience(dir, { text: '第' + n + '件事', recallCues: ['提起' + n + '的时候', '路过' + n + '的时候'] })
  const [vector] = await plain(['第3件事'])
  const embed = async (texts) => {
    if (texts.some(text => text.endsWith('的时候'))) ready.push(searchMemory(dir, '第3件事', { allows: () => true, vector, embedKind: KIND }).vectors.used)
    return plain(texts)
  }
  await refreshVectors(dir, { embed, embedKind: KIND })
  assert.deepEqual(ready, [false, true, true], '头一批线索跟最后三段原文挤在一起送')
})

test('闲话算一截存一截：手上没存的最多 45 句，半路被杀掉，下回接着来', async (t) => {
  const dir = tmp(t), plain = fakeEmbed(), stored = []
  addExperience(dir, { text: '对头孢过敏' })
  const embed = async (texts) => {
    if (texts.some(isSmallTalk)) stored.push(calmIn(dir))
    return plain(texts)
  }
  await refreshVectors(dir, { embed, embedKind: KIND })
  assert.equal(stored.length, 23)
  assert.ok(stored.every((count, n) => n * 9 - count <= 45), stored.join(' '))
  assert.equal(calmIn(dir), 200)
})

test('后台补闲话：按段数变慢的服务一批少送几句，有人问话插得进来；来回一趟固定要花工夫的、快的，照旧一批九句', async (t) => {
  for (const [fixed, each, most] of [[0, 300, 2], [0, 500, 1], [0, 10, 9], [750, 0, 9], [1200, 0, 9], [600, 50, 7]]) {
    const dir = tmp(t), plain = fakeEmbed(), sizes = []
    addExperience(dir, { text: '窗边台灯需要修理' })
    let clock = 0
    const embed = async (texts) => {
      clock += fixed + each * texts.length
      if (texts.some(isSmallTalk)) sizes.push(texts.filter(isSmallTalk).length)
      return plain(texts)
    }
    await createMeaningSearch(dir, { embed, embedKind: KIND, now: () => clock })('窗边台灯', { allows: () => true })
    for (let n = 0; calmIn(dir) < 200 && n < 500; n++) await new Promise(resolve => setTimeout(resolve, 10))
    assert.deepEqual([calmIn(dir), Math.max(...sizes)], [200, most], fixed + ' 毫秒一趟，另加 ' + each + ' 毫秒一段')
    assert.ok(sizes.length <= 200 / most + 5, '几批就到这个数：' + sizes.join(' '))
  }
})

test('头一趟碰上服务刚起来、特别慢：往后照实际快慢送，不会一直卡在一句，也不会一下送太多；钟停着也补得完', async (t) => {
  for (const [first, each, pace, most] of [[5000, 300, 1000, 2], [5000, 10, 1000, 9], [0, 0, 0, 1]]) {
    const dir = tmp(t), plain = fakeEmbed(), sizes = [], stop = new AbortController()
    addExperience(dir, { text: '窗边台灯需要修理' })
    let clock = 0, calls = 0
    const embed = async (texts) => {
      clock += calls++ ? each * texts.length : first
      if (calls > 300) stop.abort()
      if (texts.some(isSmallTalk)) sizes.push(texts.filter(isSmallTalk).length)
      return plain(texts)
    }
    await fillVectors(dir, { embed, embedKind: KIND, calmPace: pace, clock: () => clock, signal: stop.signal })
    assert.deepEqual([calmIn(dir), Math.max(...sizes)], [200, most], [first, each, pace].join(' '))
  }
})

test('慢的服务攒不够数，过几秒也存一回：开一会儿就被杀掉的，下回接着来', async (t) => {
  const dir = tmp(t), plain = fakeEmbed(), behind = []
  for (let n = 0; n < 40; n++) addExperience(dir, { text: '第' + n + '件事' })
  let clock = 0, sent = 0
  const embed = async (texts) => {
    const real = texts.filter(text => text !== PROBE && !isQuiz(text)).length
    if (real) behind.push(sent - vectorLines(dir, { calm: true }).filter(row => row?.type !== 'probe').length)
    sent += real
    clock += 3000
    return plain(texts)
  }
  const done = await fillVectors(dir, { embed, embedKind: KIND, calmPace: 1000, clock: () => clock })
  assert.ok(Math.max(...behind) <= 18, '手上没存的最多两批：' + behind.join(' '))
  assert.deepEqual([done.missing, done.calm, done.left], [0, 0, 0])
})

test('带前缀的，头一行写成 v 2：只认 v 1 的旧版不会往里掺没带前缀的；清掉头一行的，回来全部重算', async (t) => {
  const dir = tmp(t), embed = fakeEmbed()
  addExperience(dir, { text: '窗边台灯' })
  await refreshVectors(dir, { embed, embedKind: KIND })
  assert.equal(vectorLines(dir)[0].v, 1)
  await refreshVectors(dir, { embed, embedKind: KIND, prefixes })
  const [first] = vectorLines(dir)
  assert.deepEqual([first.type, first.v, isVectorLine(first)], ['probe', 2, true])
  assert.equal(isVectorLine({ ...vectorLines(dir)[1], v: 2 }), false)
  // 旧版撤回一条时，认不得的行都清掉
  fs.writeFileSync(vectorsFile(dir), fs.readFileSync(vectorsFile(dir), 'utf8').split('\n').filter(line => line && JSON.parse(line).v === 1).join('\n') + '\n')
  assert.equal((await refreshVectors(dir, { embed, embedKind: KIND, prefixes })).added, 1)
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
