import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { addExperience, reviseExperience, loadAll } from '../packages/core/lib/self-experience.js'
import { surface } from '../packages/core/lib/injection.js'
import { refreshVectors } from '../packages/core/lib/refresh-vectors.js'
import { searchMemory } from '../packages/core/lib/memory-search.js'
import { SMALL_TALK_LINES } from '../packages/core/lib/small-talk.js'
import { PROBE } from '../packages/core/lib/vector-file.js'
import { quietLine } from '../packages/core/lib/quiet-line.js'
import { tmp } from './_memory-search-helpers.mjs'
import { answerQuiz, vectorsFile } from './_vectors-helpers.mjs'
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


test('门槛：不满 20 条取第 1 个，满 20 条取第 2 个；一段都没有就永远过不了', () => {
  const calm = Array.from({ length: 100 }, (_, i) => i === 0 ? [1, 0] : [0, 1])
  const passages = [{ key: 'a', vector: [1, 0] }, { key: 'b', vector: [-1, 0] }]
  assert.equal(quietLine(passages, calm, { identity: 'x', small: true }), 1)
  assert.equal(quietLine(passages, calm, { identity: 'x', small: false }), 0)
  assert.equal(quietLine([], calm, { identity: 'x', small: true }), Infinity)
  // 同一个名字底下换了模型，存着的那份不能接着用
  const other = [{ key: 'a', vector: [0, 1] }]
  assert.equal(quietLine(other, calm, { identity: 'y', small: true }), 1)
  assert.equal(quietLine(other, calm, { identity: 'y', small: false }), 1)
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
