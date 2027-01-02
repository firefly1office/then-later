import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { addExperience, reviseExperience, loadAll, setSealed } from '../packages/core/lib/self-experience.js'
import { surface } from '../packages/core/lib/injection.js'
import { refreshVectors } from '../packages/core/lib/refresh-vectors.js'
import { searchMemory } from '../packages/core/lib/memory-search.js'
import { SMALL_TALK_LINES } from '../packages/core/lib/small-talk.js'
import { PROBE } from '../packages/core/lib/vector-file.js'
import { quietLines } from '../packages/core/lib/quiet-line.js'
import { tmp } from './_memory-search-helpers.mjs'
import { nextMs } from './_backup.mjs'
import { answerQuiz, vectorsFile } from './_vectors-helpers.mjs'
import { buildCueTable } from '../packages/core/lib/cue-table.js'
import { cuesOf } from '../packages/core/lib/recall-cues.js'
import { eraseExperience } from '../packages/core/lib/erase.js'

const KIND = 'quiet-test'
const all = { allows: () => true }

function embedFor(directions) {
  return async texts => texts.map(text => {
    const quiz = answerQuiz(text, { dim: 2 })
    if (quiz) return quiz
    if (text === PROBE) return [1, 0]
    if (SMALL_TALK_LINES.includes(text)) return [0, 1]
    return directions[text] || [-1, 0]
  })
}

test('一个词都没对上：过门槛才交出，带说明；只有线索过门槛标 via cue', async (t) => {
  const dir = tmp(t)
  addExperience(dir, { text: '完全无关的甲' })
  const id = addExperience(dir, { text: '对头孢过敏', recallCues: ['嗓子疼去打针'] }).id
  const embed = embedFor({ '对头孢过敏': [-1, 0], '嗓子疼去打针': [1, 0], 问句没有词: [1, 0] })
  await refreshVectors(dir, { embed, embedKind: KIND })
  const result = searchMemory(dir, '问句没有词', { ...all, vector: [1, 0], embedKind: KIND })
  assert.deepEqual(result.vectors, { used: true, wording: false })
  assert.deepEqual(result.items.map(item => [item.records[0].id, item.via]), [[id, 'cue']])
  assert.ok(result.text.startsWith('（下面几件一个词都没对上，是按意思找的，可能不是要问的那件。）\n'))
  assert.ok(!result.text.includes('嗓子疼去打针'))
  const emptyDir = tmp(t)
  addExperience(emptyDir, { text: '对头孢过敏', recallCues: ['嗓子疼去打针'] })
  const emptyEmbed = embedFor({ '对头孢过敏': [0, 1], '嗓子疼去打针': [0, 1] })
  await refreshVectors(emptyDir, { embed: emptyEmbed, embedKind: KIND })
  const empty = searchMemory(emptyDir, '问句没有词', { ...all, vector: [1, 0], embedKind: KIND })
  assert.equal(empty.status, 'none')
  assert.deepEqual(empty.items, [])
})

test('原文过门槛时按意思给，不加 cue；闲话没齐报 line 并退回字面', async (t) => {
  const dir = tmp(t)
  const id = addExperience(dir, { text: '对头孢过敏' }).id
  const embed = embedFor({ '对头孢过敏': [1, 0] })
  await refreshVectors(dir, { embed, embedKind: KIND })
  const found = searchMemory(dir, '毫无字面关系', { ...all, vector: [1, 0], embedKind: KIND })
  assert.equal(found.items[0].records[0].id, id)
  assert.equal('via' in found.items[0], false)
  const { readVectors, VECTORS_FILE } = await import('../packages/core/lib/vector-file.js')
  const fs = await import('node:fs')
  const path = await import('node:path')
  const lines = fs.readFileSync(path.join(dir, VECTORS_FILE), 'utf8').split('\n').filter(Boolean)
  fs.writeFileSync(path.join(dir, VECTORS_FILE), lines.filter(line => JSON.parse(line).type !== 'calm' || JSON.parse(line).index !== 0).join('\n') + '\n')
  const fallback = searchMemory(dir, '毫无字面关系', { ...all, vector: [1, 0], embedKind: KIND })
  assert.deepEqual(fallback.vectors, { used: false, reason: 'line' })
  assert.deepEqual(fallback.items, [])
})


test('surface 只递意思头名且过门槛的记录；不过门槛不退回字面', async (t) => {
  const dir = tmp(t)
  const id = addExperience(dir, { text: '对头孢过敏' }).id
  const embed = embedFor({ '对头孢过敏': [1, 0] })
  await refreshVectors(dir, { embed, embedKind: KIND })
  const found = surface(dir, { chatKey: 'local:owner', text: '完全换了说法', ranker: 'related', vector: [1, 0], embedKind: KIND })
  assert.equal(found.id, id)
  assert.equal(found.via, 'meaning')
  assert.deepEqual(found.vectors, { used: true })
  assert.ok(!found.block.includes('完全换了说法'))

  const literalDir = tmp(t)
  addExperience(literalDir, { text: 'marble otter' })
  await refreshVectors(literalDir, { embed, embedKind: KIND })
  const options = { chatKey: 'local:owner', text: 'marble otter', ranker: 'related' }
  assert.equal(surface(literalDir, options).reason, 'ok')
  const stopped = surface(literalDir, { ...options, vector: [1, 0], embedKind: KIND })
  assert.equal(stopped.reason, 'no-hit')
  assert.deepEqual(stopped.vectors, { used: true })
  for (const bad of [{ ranker: 'literal', vector: [1, 0], embedKind: KIND }, { ranker: 'related', vector: [1, 0] }, { ranker: 'related', embedKind: KIND }]) {
    assert.throws(() => surface(dir, { chatKey: 'local:owner', text: '问', ...bad }), { code: 'SEARCH_ARG_INVALID' })
  }
})


test('接了向量、没有一件过门槛：线索整句听见了照样给，只沾到词的仍不给', async (t) => {
  const dir = tmp(t)
  const id = addExperience(dir, { text: '花盆底下还有一把', recallCues: ['钥匙呢'] }).id
  addExperience(dir, { text: '钥匙扣是蓝色的' })
  await refreshVectors(dir, { embed: embedFor({}), embedKind: KIND })
  const ask = text => surface(dir, { chatKey: 'local:owner', text, ranker: 'related', vector: [1, 0], embedKind: KIND })
  const heard = ask('我的钥匙呢')
  assert.deepEqual([heard.id, heard.via, heard.vectors], [id, 'cue', { used: true }])
  assert.equal(ask('蓝色的钥匙').reason, 'no-hit')
})

test('门槛：不满 20 条取第 1 个，满 20 条取第 2 个；一段都没有就永远过不了', () => {
  const calm = Array.from({ length: 100 }, (_, i) => i === 0 ? [1, 0] : [0, 1])
  const passages = [{ key: 'a', vector: [1, 0] }, { key: 'b', vector: [-1, 0] }]
  assert.equal(quietLines([passages], calm, { identity: 'x', small: true })[0], 1)
  assert.equal(quietLines([passages], calm, { identity: 'x', small: false })[0], 0)
  assert.equal(quietLines([[]], calm, { identity: 'x', small: true })[0], Infinity)
  // 同一个名字底下换了模型，存着的那份不能接着用
  const other = [{ key: 'a', vector: [0, 1] }]
  assert.equal(quietLines([other], calm, { identity: 'y', small: true })[0], 1)
  assert.equal(quietLines([other], calm, { identity: 'y', small: false })[0], 1)
})

test('满不满 20 条数的是看得见的记忆，不是段数', async (t) => {
  // 两句闲话各撞上一件：取第 1 个时门槛是 1，取第 2 个时是 0.8
  const near = [0.9, Math.sqrt(1 - 0.81)]
  const build = async count => {
    const dir = tmp(t)
    addExperience(dir, { text: '要找的那件', recallCues: ['线索甲', '线索乙', '线索丙', '线索丁', '线索戊'] })
    for (let i = 1; i < count; i++) addExperience(dir, { text: '别的' + i })
    const embed = async texts => texts.map(text => answerQuiz(text, { dim: 2 }) || (text === PROBE || text === '要找的那件' || text === SMALL_TALK_LINES[0] ? [1, 0]
      : text === SMALL_TALK_LINES[1] ? [0.8, 0.6] : SMALL_TALK_LINES.includes(text) ? [0, 1] : [-1, 0]))
    await refreshVectors(dir, { embed, embedKind: KIND })
    return surface(dir, { chatKey: 'local:owner', text: '换个说法问', ranker: 'related', vector: near, embedKind: KIND })
  }
  assert.equal((await build(19)).reason, 'no-hit')
  assert.equal((await build(20)).via, 'meaning')
})

const ask = (dir, text, more = {}) => surface(dir, { chatKey: 'local:owner', text, ranker: 'related', vector: [1, 0], embedKind: KIND, ...more })

test('自动想起：刚写下的还没算向量，别的照样按意思想起；主动查差一段仍照字面', async (t) => {
  const dir = tmp(t)
  const id = addExperience(dir, { text: '对头孢过敏' }).id
  await refreshVectors(dir, { embed: embedFor({ 对头孢过敏: [1, 0] }), embedKind: KIND })
  addExperience(dir, { text: '刚刚写下的新事' })
  const found = ask(dir, '完全换了说法')
  assert.equal(found.id, id)
  assert.deepEqual(found.vectors, { used: true, missing: 1 })
  assert.deepEqual(searchMemory(dir, '头孢', { ...all, vector: [1, 0], embedKind: KIND }).vectors, { used: false, reason: 'missing', missing: 1 })
  const none = tmp(t)
  addExperience(none, { text: '芦湾码头夜航班次' })
  const literal = ask(none, '芦湾码头夜航班次')
  assert.deepEqual([literal.reason, literal.vectors], ['ok', { used: false, reason: 'missing', missing: 1 }], '一段都没算过，照字面')
})

test('闲话没齐：有词对上的搜索照旧按意思排；自动想起照字面', async (t) => {
  const dir = tmp(t)
  addExperience(dir, { text: '芦湾码头夜航班次' })
  await refreshVectors(dir, { embed: embedFor({ 芦湾码头夜航班次: [1, 0] }), embedKind: KIND })
  const kept = fs.readFileSync(vectorsFile(dir), 'utf8').split('\n').filter(line => !line.includes('"calm"'))
  fs.writeFileSync(vectorsFile(dir), kept.join('\n'))
  assert.deepEqual(searchMemory(dir, '夜航', { ...all, vector: [1, 0], embedKind: KIND }).vectors, { used: true })
  const found = ask(dir, '芦湾码头夜航班次')
  assert.deepEqual([found.reason, found.vectors], ['ok', { used: false, reason: 'line' }])
})

test('unsure：意思没过门槛、又沾了一个词的，标明拿不准递一件；一个词没沾就不递', async (t) => {
  const dir = tmp(t)
  const id = addExperience(dir, { text: '芦湾码头夜航班次原定八点' }).id
  await refreshVectors(dir, { embed: embedFor({}), embedKind: KIND })
  assert.equal(ask(dir, '码头那边的猫').reason, 'no-hit')
  const loose = ask(dir, '码头那边的猫', { unsure: true })
  assert.deepEqual([loose.id, loose.unsure, 'via' in loose], [id, true, false])
  assert.equal(ask(dir, '完全换了说法', { unsure: true }).reason, 'no-hit')
})

test('最像的是后来写的那句：卡片照样说是哪句让它被想起', async (t) => {
  const dir = tmp(t)
  const id = addExperience(dir, { text: '买了一盆花' }).id
  for (const thought of ['它怕冷，夜里要搬进屋', '换了个大盆', '又长了新叶']) assert.equal(reviseExperience(dir, { id, thought }).ok, true)
  await refreshVectors(dir, { embed: embedFor({ '它怕冷，夜里要搬进屋': [1, 0] }), embedKind: KIND })
  const found = ask(dir, '今晚降温')
  assert.equal(found.via, 'meaning')
  assert.match(found.block, /这次想起它，是因为后来写过：它怕冷，夜里要搬进屋/)
})

test('搜索：只有线索里有问的那个词，标 via cue；一个汉字也一样；原文里也有的不标', (t) => {
  const dir = tmp(t)
  addExperience(dir, { text: '对头孢过敏', recallCues: ['嗓子疼去打针'] })
  const via = query => searchMemory(dir, query, all).items.map(item => item.via)
  assert.deepEqual(via('嗓子疼'), ['cue'])
  assert.deepEqual(via('针'), ['cue'])
  assert.deepEqual(via('头孢'), [undefined])
  assert.deepEqual(via('敏'), [undefined])
})

test('库里添一条：向量只接在文件末尾，前头的字节不动；撤回后没有它的行', async (t) => {
  const dir = tmp(t)
  addExperience(dir, { text: '第一件' })
  const embed = embedFor({})
  await refreshVectors(dir, { embed, embedKind: KIND })
  const before = fs.readFileSync(vectorsFile(dir))
  const { id } = addExperience(dir, { text: '第二件', recallCues: ['第二件的线索'] })
  assert.equal((await refreshVectors(dir, { embed, embedKind: KIND })).added, 2)
  assert.ok(fs.readFileSync(vectorsFile(dir)).subarray(0, before.length).equals(before))
  eraseExperience(dir, { id, actor: 'self', reason: '测试' })
  assert.ok(!fs.readFileSync(vectorsFile(dir), 'utf8').includes(id))
})

test('宿主自己写在 state 里的 recallCues 原样留着；读的时候只认能用的', (t) => {
  const dir = tmp(t)
  const given = ['能用的线索', 7, '']
  const { id } = addExperience(dir, { text: '一件事', state: { recallCues: given } })
  const row = loadAll(dir).find(one => one.id === id)
  assert.deepEqual(row.then.state.recallCues, given)
  assert.deepEqual(cuesOf(row), ['能用的线索'])
})

test('给向量时，约好了又取消的一对仍按字面证据配上', async (t) => {
  const dir = tmp(t)
  const early = addExperience(dir, { text: '芦湾码头夜航班次原定八点' })
  nextMs()
  const later = addExperience(dir, { text: '芦湾码头夜航改到九点，八点的取消了' })
  const directions = {
    [early.then.text]: [1, 0], [later.then.text]: [-1, 0], 芦湾码头夜航班次: [1, 0]
  }
  const embed = embedFor(directions)
  await refreshVectors(dir, { embed, embedKind: KIND })
  const result = surface(dir, { chatKey: 'local:owner', text: '芦湾码头夜航班次', ranker: 'related', vector: [1, 0], embedKind: KIND })
  assert.equal(result.reason, 'ok')
  assert.deepEqual(result.also, [later.id])
  assert.equal(result.via, 'meaning')
})

// 下面几条用三维：跟问句 ASK 像几分就给几分；闲话只跟「天天都说的话」有 0.5 分像，所以线就是 0.5
const ASK = [1, 0, 0], FAR = [0, -1, 0]
const like = x => [x, Math.sqrt(1 - x * x), 0]
const ask3 = (dir, text, more = {}) => ask(dir, text, { vector: ASK, ...more })
const build = async (t, rows) => {
  const dir = tmp(t)
  const directions = { 天天都说的话: [0, Math.sqrt(0.75), 0.5] }
  const ids = []
  const write = async row => {
    const { like: own, cues = {}, later = {}, ...given } = typeof row === 'function' ? row(ids) : row
    directions[given.text] = like(own)
    for (const [cue, x] of Object.entries(cues)) directions[cue] = Array.isArray(x) ? x : like(x)
    const { id } = addExperience(dir, { ...given, ...(Object.keys(cues).length ? { recallCues: Object.keys(cues) } : {}) })
    for (const [thought, x] of Object.entries(later)) { directions[thought] = like(x); reviseExperience(dir, { id, thought }) }
    nextMs()   // 快的机器上几件会落在同一毫秒，分不出哪件在后
    ids.push(id)
  }
  for (const row of rows) await write(row)
  for (const one of '甲乙丙') await write({ text: '不相干' + one, like: -0.5 })
  addExperience(dir, { text: '天天都说的话' })
  const embed = async texts => texts.map(text => answerQuiz(text, { dim: 3 }) || (text === PROBE ? [1, 0, 0] : SMALL_TALK_LINES.includes(text) ? [0, 0, 1] : directions[text] || [-1, 0, 0]))
  const fill = () => refreshVectors(dir, { embed, embedKind: KIND })
  await fill()
  return { dir, ids, fill }
}

test('没算向量的那件只沾到一个词，不挡真正够像的；补算以后也一样', async (t) => {
  const { dir, ids, fill } = await build(t, [{ text: '对头孢过敏', like: 0.9 }])
  addExperience(dir, { text: '诊所楼下新开了面馆' })
  for (const missing of [1, 0]) {
    const found = ask3(dir, '明天去诊所')
    assert.deepEqual([found.id, found.via, found.vectors], [ids[0], 'meaning', { used: true, ...(missing ? { missing } : {}) }])
    await fill()
  }
})

test('没算向量的排在文件最前、一个词没沾，也不挡', async (t) => {
  const dir = tmp(t)
  addExperience(dir, { text: '还没算的那件' })
  const { id } = addExperience(dir, { text: '对头孢过敏' })
  await refreshVectors(dir, { embed: embedFor({ 对头孢过敏: [1, 0] }), embedKind: KIND })
  fs.writeFileSync(vectorsFile(dir), fs.readFileSync(vectorsFile(dir), 'utf8').split('\n').filter(line => !line || JSON.parse(line).type !== 'text' || JSON.parse(line).id === id).join('\n'))
  const found = ask(dir, '完全换了说法')
  assert.deepEqual([found.id, found.vectors], [id, { used: true, missing: 1 }])
})

test('永远算不了向量的（依据封存了）：别的照样按意思想起；照抄它的原话，仍按字面递它', async (t) => {
  const { dir, ids, fill } = await build(t, [{ text: '对头孢过敏', like: 0.9 }, { text: '外婆织了一副手套', like: -0.6 },
    made => ({ text: '翻到蓝色毛线手套，放进抽屉', like: -0.6, refs: [made[1]] })])
  setSealed(dir, { id: ids[1], sealed: true })
  await fill()
  assert.equal(ask3(dir, '打针前要说什么').id, ids[0])
  const exact = ask3(dir, '翻到蓝色毛线手套，放进抽屉', { vector: FAR })
  assert.deepEqual([exact.id, exact.vectors], [ids[2], { used: true, missing: 1 }])
  assert.equal(ask3(dir, '毛线', { vector: FAR }).reason, 'no-hit', '只沾一个词，照字面那道关也不够')
})

test('没过线的只沾到一个词、碰巧排在前头，不挡过了线的', async (t) => {
  const { dir, ids } = await build(t, [{ text: '对头孢过敏', like: 0.9 }, { text: '诊所楼下新开了面馆', like: 0.3 }])
  const found = ask3(dir, '明天去诊所')
  assert.deepEqual([found.id, found.via], [ids[0], 'meaning'])
})

test('约好了又取消，写在同一段对话里：给了向量也一起递', async (t) => {
  const { dir, ids } = await build(t, [
    { text: '跟小林约好周六下午三点去看牙', like: 0.9, state: { episode: '看牙' } },
    { text: '小林说周六下午看牙取消了，改天再约', like: 0.7, state: { episode: '看牙' } }])
  const found = ask3(dir, '周六下午看牙那件事几点')
  assert.deepEqual([found.id, found.also, found.via], [ids[0], [ids[1]], 'meaning'])
  assert.match(found.block, /取消了/)
})

test('约好了又取消，写在同一段对话里：没有一件过线、只听见了线索，也一起递', async (t) => {
  const { dir, ids } = await build(t, [
    { text: '跟小林约好周六一起去西山爬山', like: -0.5, cues: { 周六去西山吗: -0.5 }, state: { episode: '爬山' } },
    { text: '小林扭伤了脚，周六去西山爬山取消了', like: -0.5, state: { episode: '爬山' } }])
  const found = ask3(dir, '对了，周六去西山吗？我看看要不要带水')
  assert.deepEqual([found.id, found.also, found.via], [ids[0], [ids[1]], 'cue'])
  assert.equal(ask3(dir, '周六要不要带水').reason, 'no-hit')
})

test('约好了又取消，问句里一个原话的词都没有：按意思想起来的、线索过了线的，也一起递', async (t) => {
  const plan = '约好周六和小林去西山爬山', off = { text: '小林扭伤了脚，周六去西山爬山取消了', like: -0.5 }, aside = { text: '楼下的猫生了三只小猫', like: 0.3 }
  for (const [via, first] of [['meaning', { text: plan, like: 0.9 }], ['cue', { text: plan, like: -0.5, cues: { 周末有什么安排: 0.9 } }]]) {
    const { dir, ids } = await build(t, [{ text: '想去西山爬山', like: -0.5 }, first, aside, off])
    const found = ask3(dir, '礼拜天干点什么')
    assert.deepEqual([found.id, found.also, found.via], [ids[1], [ids[3]], via])
    assert.match(found.block, /取消了/)
    // 只写短短一句的也认；取消以后又约回来的，给最新那条
    const short = await build(t, [first, { text: '爬山取消了', like: -0.5 }, aside])
    assert.deepEqual(ask3(short.dir, '礼拜天干点什么').also, [short.ids[1]])
    const again = await build(t, [first, off, { text: '小林脚好了，周六照常去西山爬山', like: -0.5 }, aside])
    assert.deepEqual(ask3(again.dir, '礼拜天干点什么').also, [again.ids[2]])
  }
  // 后来没再说起它的，照旧只递一件
  const { dir, ids } = await build(t, [{ text: plan, like: 0.9 }, aside, { text: '在西山脚下吃了碗面', like: 0.4 }])
  const alone = ask3(dir, '礼拜天干点什么')
  assert.deepEqual([alone.id, alone.also], [ids[0], undefined])
})

test('unsure：头名那组里别的句子沾了词，递沾词的那句；沾到的是后来写的，卡片说出是哪句', async (t) => {
  const talk = await build(t, [
    { text: '芦湾码头夜航班次原定八点', like: 0.1, state: { episode: '夜航' } },
    { text: '后来下了一夜雨', like: 0.3, state: { episode: '夜航' } }])
  const loose = ask3(talk.dir, '码头那边的猫', { unsure: true })
  assert.deepEqual([loose.id, loose.unsure], [talk.ids[0], true])
  const flower = await build(t, [{ text: '买了一盆花', like: 0.3, later: { '它怕冷，码头那盆也是': 0.1, 换了个大盆: 0.1, 又长了新叶: 0.1 } }])
  const card = ask3(flower.dir, '码头边的猫', { unsure: true })
  assert.equal(card.unsure, true)
  assert.match(card.block, /这次想起它，是因为后来写过：它怕冷，码头那盆也是/)
})

test('只对上单独写的一个字：照样要过门槛，不相干的不跟着交；过了线的排前头，真有那个字的也留着', async (t) => {
  const { dir, ids } = await build(t, [
    { text: '毛球又把早饭吐在垫子上了', like: 0.9 }, { text: '手账里夹着一张猫头鹰书签', like: 0.3 },
    ...['钥匙换了新挂绳', '灯塔的纪录片看完了', '洗衣机修好了'].map(text => ({ text, like: 0.1 }))])
  const ask = (query, options) => searchMemory(dir, query, { ...all, vector: ASK, embedKind: KIND, ...options })
  const ranked = found => found.items.toSorted((a, b) => a.rank - b.rank).map(item => item.records[0].id)
  assert.deepEqual(ranked(ask('喂食 猫粮')), [ids[0]])
  const found = ask('猫 喂食 猫粮')
  assert.deepEqual(ranked(found), [ids[0], ids[1]])
  assert.deepEqual(found.vectors, { used: true, wording: false })
  assert.match(found.text, /^（别的词都没对上，下面有的只对上单独写的一个字/)
  assert.match(found.text, /这些是按字面和意思找到的原文/)
  // 库里没有要问的那件：只剩真有那个字的，不相干的照旧不交
  const without = ask('猫 喂食 猫粮', { allows: ({ id }) => id !== ids[0] })
  assert.deepEqual(ranked(without), [ids[1]])
  // 问的就是这一个字，跟有词对上一样，按字面和意思排
  assert.deepEqual(ask('猫').vectors, { used: true })
  // 门槛还没算齐：真有那个字的照给，也说出来一个词都没对上
  const file = vectorsFile(dir)
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split('\n').filter(line => !line.includes('"type":"calm"')).join('\n'))
  const early = ask('猫 喂食 猫粮')
  assert.deepEqual([early.vectors, ranked(early)], [{ used: false, reason: 'line', wording: false }, [ids[1]]])
})

test('单独写的那个字只在线索里有：标 via cue', async (t) => {
  const { dir, ids } = await build(t, [{ text: '对头孢过敏', like: 0.1, cues: { 去打一针: 0.1 } }, { text: '洗衣机修好了', like: 0.1 }])
  for (const options of [{}, { vector: ASK, embedKind: KIND }]) {
    const found = searchMemory(dir, '针 疫苗本', { ...all, ...options })
    assert.deepEqual(found.items.map(item => [item.records[0].id, item.via]), [[ids[0], 'cue']])
    assert.ok(!found.text.includes('去打一针'))
  }
})

test('搜索：靠线索里的单字、靠线索的意思排上来的，也标 via cue', async (t) => {
  const chars = tmp(t)
  addExperience(chars, { text: '对头孢过敏', recallCues: ['打一针，嗓子还疼'] })
  addExperience(chars, { text: '那一天下雨' })
  const byChars = searchMemory(chars, '疼了一天要打什么针', all).items.find(item => item.records[0].fields[0].text === '对头孢过敏')
  assert.equal(byChars.via, 'cue')
  const { dir, ids } = await build(t, [{ text: '对头孢过敏', like: -0.5, cues: { 嗓子疼去打针: 0.95 } }, { text: '诊所楼下新开了面馆', like: 0.1 }])
  const found = searchMemory(dir, '咽喉难受想去诊所', { ...all, vector: ASK, embedKind: KIND })
  assert.deepEqual(found.vectors, { used: true })
  const via = id => found.items.find(item => item.records[0].id === id).via
  assert.deepEqual([via(ids[0]), via(ids[1])], ['cue', undefined])
})

test('搜索交给模型的字：只对上线索的说一声，不带线索原文；按意思找的结尾不说按字面；字数照数', async (t) => {
  const { dir } = await build(t, [{ text: '对头孢过敏', like: 0.9, cues: { 嗓子疼去打针: 0.9 } }])
  const zh = searchMemory(dir, '嗓子疼', all)
  assert.ok(zh.text.endsWith('这些是按字面找到的原文，按时间排。有的只对上了当时留的线索，原文里没有问的词，不一定是要问的那件。'), zh.text)
  const en = searchMemory(dir, '嗓子疼', { ...all, lang: 'en' })
  assert.match(en.text, /Some match only a cue left at the time, not the original words, and may not be what you asked about\.$/)
  assert.doesNotMatch(searchMemory(dir, '头孢', all).text, /线索/)
  for (const [lang, end, not] of [['zh', /这些是按意思找到的原文/, /按字面|线索/], ['en', /found by meaning and are listed/, /found by wording|cue/]]) {
    const { text } = searchMemory(dir, '完全换了说法', { ...all, lang, vector: ASK, embedKind: KIND })
    assert.match(text, end)
    assert.doesNotMatch(text, not)
    assert.ok(!text.includes('嗓子疼'))
  }
})

test('门槛的缓存：过了两万段，库没变时下一问也不重算；攒多了只留用得着的', () => {
  let read = 0
  const list = (name, count) => Array.from({ length: count }, (_, i) => ({ key: name + i, vector: { length: 1, get 0() { read++; return 1 } } }))
  const calm = [[1], [0.5], ...Array(8).fill([0])], options = { identity: 'keep', small: false }
  const own = list('a', 9000), cue = list('b', 12000)
  // 每段认一认头尾两个数是 2 次，重算一遍是再加 10 次
  const reads = lists => { read = 0; assert.ok(quietLines(lists, calm, options).every(line => line === 0.5)); return read }
  assert.equal(reads([own, cue]), 21000 * 12)
  assert.equal(reads([own, cue]), 21000 * 2)
  const few = list('c', 10)
  assert.equal(reads([few]), 10 * 12)
  assert.equal(reads([few]), 10 * 2)
  assert.equal(reads([own.slice(0, 5)]), 5 * 12, '用不着的已经清掉')
})

test('门槛的缓存：同一段字重新算了向量，不拿旧的定线', () => {
  const calm = [[1, 0], [0.6, 0.8]], options = { identity: 'again', small: true }
  assert.equal(Math.round(quietLines([[{ key: 'k', vector: [1, 0] }]], calm, options)[0] * 100), 100)
  assert.equal(Math.round(quietLines([[{ key: 'k', vector: [0, 1] }]], calm, options)[0] * 100), 80)
})

test('同一段对话里，线索没过自己的线，不挡别条过了线的原文；原文过线的不标 cue', async (t) => {
  // 原文那条线 0.5；线索里有一句也像闲话，线索那条线 0.7
  const talk = (flower, allergy) => [
    { text: '窗边那盆花换了土', like: -0.5, cues: { 随口问问花怎么样了: flower }, state: { episode: '闲聊' } },
    { text: '对头孢过敏', like: allergy, state: { episode: '闲聊' } },
    { text: '路口的红绿灯', like: -0.5, cues: { 像闲话的线索: [0, Math.sqrt(0.51), 0.7] } }]
  const first = await build(t, talk(0.6, 0.55))
  const found = ask3(first.dir, '打针前要说啥')
  assert.deepEqual([found.id, found.via], [first.ids[1], 'meaning'])
  const listed = searchMemory(first.dir, '打针前要说啥', { ...all, vector: ASK, embedKind: KIND })
  assert.deepEqual([listed.items.length, listed.items[0].via], [1, undefined])
  const both = await build(t, talk(0.8, 0.75))
  assert.deepEqual([ask3(both.dir, '打针前要说啥').id, ask3(both.dir, '打针前要说啥').via], [both.ids[1], 'meaning'])
})

test('只有一条算过向量、没过线：没算的那条沾了词，也不抢头名', async (t) => {
  const dir = tmp(t)
  const { id } = addExperience(dir, { text: '芦湾码头夜航班次原定八点' })
  await refreshVectors(dir, { embed: embedFor({}), embedKind: KIND })
  addExperience(dir, { text: '码头风大' })
  assert.equal(ask(dir, '码头那边的猫', { unsure: true }).id, id)
})

test('线索表的迟疑那句只贴给按词对上的；按意思想起的不贴', async (t) => {
  const { dir, ids } = await build(t, [{ text: '对头孢过敏', like: 0.9 }, { text: '诊所楼下新开了面馆', like: 0.3 }])
  const table = buildCueTable(loadAll(dir))
  const byMeaning = ask3(dir, '诊所楼下', { cueTable: table })
  assert.deepEqual([byMeaning.id, byMeaning.via, byMeaning.cue.hint], [ids[0], 'meaning', false])
  assert.doesNotMatch(byMeaning.block, /按几个词对上/)
  assert.match(surface(dir, { chatKey: 'local:owner', text: '诊所楼下新开了面馆', ranker: 'related', cueTable: table }).block, /按几个词对上/)
})
