// 同一件事，各个口子说的「哪天、谁说的、是不是全部」得一样。
process.env.TZ = 'Asia/Shanghai'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as core from '../packages/core/index.js'
import { buildTools } from '../packages/core/bin/mcp.mjs'

const { selfExperience: exp, selfMemory: memory, waking, recap, book, searchMemory } = core
function store(t) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'same-story-'))
  t.after(() => fs.rmSync(data, { recursive: true, force: true }))
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  fs.mkdirSync(mem, { recursive: true })
  return { data, mem }
}
const allows = () => true
// 写入的时刻只认系统的钟，拨钟只包住写的那一下
function at(t, when, write) {
  t.mock.timers.enable({ apis: ['Date'], now: when })
  try { return write() } finally { t.mock.timers.reset() }
}

test('夜里零点到八点写的，搜索说的日子跟别的口一样，是本地那天', t => {
  const { mem } = store(t)
  const row = at(t, new Date('2026-12-31T17:27:00Z'), () => exp.addExperience(mem, { text: '半夜听见屋檐下的风铃' }))
  at(t, new Date('2026-12-31T18:00:00Z'), () => exp.reviseExperience(mem, { id: row.id, thought: '是邻居家的风铃' }))
  assert.equal(exp.currentView(mem, row.id).day, '2027-01-01')
  for (const lang of ['zh', 'en']) {
    const { text } = searchMemory(mem, '风铃', { allows, lang })
    assert.match(text, /2027-01-01 01:27 \+08:00/)
    assert.doesNotMatch(text, /2026-12-31|UTC/)
  }
})

test('宿主自己写了时区的照原样；机器就在世界时的，还写 UTC', t => {
  const { mem } = store(t)
  fs.writeFileSync(path.join(mem, 'self-experience.jsonl'), JSON.stringify({ id: 'exp_a', at: '2026-12-31T17:27:00-05:00', day: '2026-12-31', then: { text: '东岸的灯塔' }, later: [] }) + '\n')
  assert.match(searchMemory(mem, '灯塔', { allows }).text, /2026-12-31 17:27 -05:00/)
  const before = process.env.TZ
  try {
    process.env.TZ = 'UTC'
    fs.writeFileSync(path.join(mem, 'self-experience.jsonl'), JSON.stringify({ id: 'exp_a', at: '2026-12-31T17:27:00Z', day: '2026-12-31', then: { text: '东岸的灯塔' }, later: [] }) + '\n')
    assert.match(searchMemory(mem, '灯塔', { allows }).text, /2026-12-31 17:27 UTC/)
  } finally { process.env.TZ = before }
})

test('对方说的话，哪个口都不当成她自己说的；没标是谁说的，一个字不变', async t => {
  const { data, mem } = store(t)
  const now = new Date(2027, 0, 1, 9)
  const theirs = at(t, new Date(2026, 11, 31, 20), () => exp.addExperience(mem, { text: '我把工作辞了，过完年去开花店', state: { speaker: 'user' } }))
  const tools = buildTools({ data, mem, lang: 'zh', profile: 'full', owner: true })
  const recalled = await tools.find(x => x.name === 'memory_recall').run({ query: '工作 花店' })
  const zh = {
    搜索: searchMemory(mem, '花店', { allows, lang: 'zh' }).text, 想起: recalled.items[0].text,
    点开: exp.renderTwoPart(exp.currentView(mem, theirs.id)), 自述: memory.renderBlock(memory.recall(mem, '花店')),
    醒来: waking.buildWakingBlock(data, 'private_1', { now }), 回顾: recap.renderRecap(recap.recap(mem, { now })), 书: book.renderBook(mem)
  }
  for (const [name, text] of Object.entries(zh)) {
    assert.match(text, /对方说的[^\n]{0,4}我把工作辞了/, name)
    assert.doesNotMatch(text, /我写下的话：我把工作|不是别人告诉你的|不是谁告诉我的/, name)
  }
  const en = [exp.renderTwoPart(exp.currentView(mem, theirs.id), { lang: 'en' }), memory.renderBlock(memory.recall(mem, '花店'), { lang: 'en' }), waking.buildWakingBlock(data, 'private_1', { now, lang: 'en' }), recap.renderRecap(recap.recap(mem, { now }), { lang: 'en' })]
  for (const text of en) {
    assert.match(text, /The user said:? "?我把工作辞了/)
    assert.doesNotMatch(text, /not something (?:someone|someone) told you/)
  }
  const own = store(t)
  at(t, new Date(2026, 11, 31, 20), () => exp.addExperience(own.mem, { text: '今天练了琴' }))
  assert.match(memory.renderBlock(memory.recall(own.mem, '')), /^【我的记忆（我自己的，不是谁告诉我的）】\n- 12-31 今天练了琴$/)
  assert.match(waking.buildWakingBlock(own.data, 'private_1', { now }), /（这些是记录，不是别人告诉你的。要不要接着想，你自己定。）$/)
})

test('一天记了两件，想起一件时不说「那天就这些」', t => {
  const { mem } = store(t)
  const one = exp.addExperience(mem, { text: '林舟摔伤了膝盖' })
  exp.addExperience(mem, { text: '买了新的琴弦' })
  assert.match(exp.renderTwoPart(exp.currentView(mem, one.id)), /以上是这条写下的全部；没写下的，我不记得。/)
  assert.match(exp.renderTwoPart(exp.currentView(mem, one.id), { lang: 'en' }), /That is everything in this entry; what was not written down, I do not remember\./)
})

test('昨天只补了想法、结了件事：醒来不说「昨天你没有留下记录」', t => {
  const { data, mem } = store(t)
  const row = at(t, new Date(2026, 11, 20), () => exp.addExperience(mem, { text: '学做灯笼', unfinished: '糊纸' }))
  at(t, new Date(2026, 11, 31, 20), () => exp.reviseExperience(mem, { id: row.id, thought: '骨架用竹篾' }))
  for (const lang of ['zh', 'en']) {
    const text = waking.buildWakingBlock(data, 'private_1', { now: new Date(2027, 0, 1, 9), lang })
    assert.doesNotMatch(text, /没有留下|left no record/)
    assert.match(text, /骨架用竹篾/)
  }
})

test('补记的旧事，点开时先说事情是哪天的，再说哪天记下的', t => {
  const { mem } = store(t)
  const row = at(t, new Date(2026, 11, 31, 20), () => exp.addExperience(mem, { text: '跟阿澄去看海', state: { at: '2026-11-18T10:00:00+08:00' } }))
  assert.match(exp.renderTwoPart(exp.currentView(mem, row.id)), /- 时间：2026-11-18（2026-12-31 20:00 记下的）/)
  assert.match(exp.renderTwoPart(exp.currentView(mem, row.id), { lang: 'en' }), /- When: 2026-11-18 \(written down 2026-12-31 20:00\)/)
})
