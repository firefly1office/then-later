// 同一件事，各个口子说的「哪天、谁说的、是不是全部」得一样。
process.env.TZ = 'Asia/Shanghai'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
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
    assert.match(text, /2027-01-01 01:27[^\d ]/)
    assert.doesNotMatch(text, /2026-12-31|UTC|\+08/)
  }
})

test('字数正好用满时，时间写法不能把「已经取消」挤出去', t => {
  const { mem } = store(t)
  const text = '远航计划照常出发' + '岸'.repeat(1846)
  const row = at(t, new Date('2026-12-31T17:27:00Z'), () => exp.addExperience(mem, { text }))
  at(t, new Date('2026-12-31T18:00:00Z'), () => exp.reviseExperience(mem, { id: row.id, thought: '已经取消' }))
  assert.match(searchMemory(mem, '远航计划', { allows, maxChars: 2000 }).text, /已经取消/)
})

test('换个时区读，刚写的不能当成补记的旧事；没有的日子不算数', t => {
  const { mem } = store(t)
  const now = new Date('2026-12-31T17:30:00Z')
  const card = () => exp.renderTwoPart(exp.loadAll(mem).at(-1))
  at(t, now, () => exp.addExperience(mem, { text: '半夜的风铃', state: { at: now.toISOString() } }))
  const before = process.env.TZ
  try {
    process.env.TZ = 'America/New_York'
    assert.doesNotMatch(card(), /记下的/)
    // 跨着半夜补记的：宿主写的是它那边的日子，换个地方读也不丢
    at(t, new Date('2026-12-31T16:01:00Z'), () => exp.addExperience(mem, { text: '跨年的钟声', state: { at: '2026-12-31T23:59:59.123456' } }))
  } finally { process.env.TZ = before }
  assert.doesNotMatch(card(), /记下的/, '在纽约写的，那边还是同一天')
  at(t, new Date('2026-12-31T16:01:00Z'), () => exp.addExperience(mem, { text: '零点前的钟声', state: { at: '2026-12-31T23:59:59.123456' } }))
  try {
    process.env.TZ = 'America/New_York'
    assert.match(card(), /2026-12-31（2027-01-01 [\d:]+ 记下的）/)
    assert.match(memory.renderBlock(memory.recall(mem, '零点前的钟声')), /2026-12-31（2027-01-01 记下的）/)
  } finally { process.env.TZ = before }
  const said = { '2026-02-30T09:00:00Z': null, '坏时间': null, '2026-11-18': '2026-11-18', '2026-11-18T22:00:00-05:00': '2026-11-18', '2026-11-18T22:00:00Z': '2026-11-19' }
  for (const [when, day] of Object.entries(said)) {
    at(t, now, () => exp.addExperience(mem, { text: '旧事 ' + when, state: { at: when } }))
    assert.match(card(), day ? new RegExp('- 时间：' + day + '（2027-01-01 01:30 记下的）') : /- 时间：2027-01-01 01:30\n/, when)
  }
})

test('机器跟用户不在一个时区：刚发生的不当成补记，真补记的照样说清是哪天', t => {
  const { mem } = store(t)
  const card = () => exp.renderTwoPart(exp.loadAll(mem).at(-1)).split('\n')[1]
  const write = (when, happened) => at(t, new Date(when), () => exp.addExperience(mem, { text: '看灯会 ' + happened, state: { at: happened } }))
  // 机器在世界时，宿主照用户那边写；机器在上海，宿主写的是世界时
  for (const [zone, happened, said] of [['UTC', '2027-01-01T00:29:00+08:00', '2026-12-31 16:30'], ['UTC', '2027-01-01T00:29:00+0800', '2026-12-31 16:30'],
    ['Asia/Shanghai', '2026-12-31T16:29:00+00:00', '2027-01-01 00:30'], ['Asia/Shanghai', '2026-12-31T16:29:00Z', '2027-01-01 00:30'], ['Asia/Shanghai', '2026-12-31T11:29:00-05:00', '2027-01-01 00:30']]) {
    const before = process.env.TZ
    try {
      process.env.TZ = zone
      write('2026-12-31T16:30:00Z', happened)
      assert.equal(card(), '- 时间：' + said, zone + ' ' + happened)
      assert.doesNotMatch(memory.renderBlock(memory.recall(mem, '看灯会', { limit: 20 })), /记下的/)
    } finally { process.env.TZ = before }
  }
  // 那边跨了半夜才记的，和 Z、+00:00 两种写法，说的是同一天
  for (const [happened, day] of [['2026-12-30T23:50:00-05:00', '2026-12-30'], ['2026-11-21T16:30:00.000Z', '2026-11-22'], ['2026-11-21T16:30:00+00:00', '2026-11-22']]) {
    write('2026-12-31T16:30:00Z', happened)
    assert.equal(card(), '- 时间：' + day + '（2027-01-01 00:30 记下的）', happened)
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

test('她自己那条底下提到对方那句，也说清是对方说的；给程序读的字段也标上', async t => {
  const { data, mem } = store(t)
  const theirs = at(t, new Date(2026, 11, 31, 20), () => exp.addExperience(mem, { text: '我把工作辞了', state: { speaker: 'user' } }))
  const mine = at(t, new Date(2026, 11, 31, 21), () => exp.addExperience(mem, { text: '替他高兴', refs: [theirs.id] }))
  const card = lang => exp.renderTwoPart(exp.currentView(mem, mine.id), { lang })
  assert.match(card('zh'), /是从这几件事想到的：2026-12-31 对方说的：「我把工作辞了」/)
  assert.match(card('en'), /What made me think of it: 2026-12-31 The user said: "我把工作辞了"/)
  assert.match(exp.renderTwoPart(exp.currentView(mem, theirs.id)), /回想提到它：2026-12-31「替他高兴」/, '她自己的那句照旧，一个字不加')
  assert.match(book.renderBook(mem), /是从这些事想到的：2026-12-31 对方说的：「我把工作辞了」/)
  const tool = name => buildTools({ data, mem, lang: 'zh', profile: 'full', owner: true }).find(x => x.name === name)
  assert.deepEqual((await tool('memory_read').run({})).items.map(x => [x.text, x.speaker]), [['我把工作辞了', 'user'], ['替他高兴', undefined]])
  assert.equal((await tool('memory_detail').run({ query: '工作辞了' })).candidates[0].speaker, 'user')
  assert.deepEqual(core.memoryLayers.readLayers(mem).map(x => x.speaker), ['user', undefined])
  const cli = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('../packages/core/bin/cli.mjs', import.meta.url)), 'read', '--data', data], { encoding: 'utf8' }))
  assert.deepEqual(cli.items.map(x => x.speaker), ['user', undefined])
})

test('细节追问的证据也给本地那天；世界时照原样留着', t => {
  const { mem } = store(t)
  const row = at(t, new Date('2026-12-31T17:27:00Z'), () => exp.addExperience(mem, { text: '屋檐下的风铃是铜的' }))
  at(t, new Date('2027-01-01T17:00:00Z'), () => exp.reviseExperience(mem, { id: row.id, thought: '其实是锡的' }))
  const [found] = core.recallDetail(mem, '屋檐下的风铃').candidates
  assert.equal(found.day, '2027-01-01')
  assert.deepEqual(found.evidence.map(x => x.day), ['2027-01-01', '2027-01-02'])
  assert.match(found.evidence[0].at, /^2026-12-31T17:27/)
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

test('补记的旧事，哪个口都先说事情是哪天的，再说哪天记下的', t => {
  const { data, mem } = store(t)
  const row = at(t, new Date(2026, 11, 31, 20), () => exp.addExperience(mem, { text: '跟阿澄去看海', state: { at: '2026-11-18T10:00:00+08:00' } }))
  assert.match(exp.renderTwoPart(exp.currentView(mem, row.id)), /- 时间：2026-11-18（2026-12-31 20:00 记下的）/)
  assert.match(exp.renderTwoPart(exp.currentView(mem, row.id), { lang: 'en' }), /- When: 2026-11-18 \(written down 2026-12-31 20:00\)/)
  // 别的口也不能当成记下那天的事
  const later = at(t, new Date(2026, 11, 31, 21), () => exp.addExperience(mem, { text: '又想起那片海', refs: [row.id] }))
  const now = new Date(2027, 0, 1, 9), both = /2026-11-18（2026-12-31 记下的）/
  assert.match(exp.renderTwoPart(exp.currentView(mem, later.id)), /想到的：2026-11-18（2026-12-31 记下的）「跟阿澄去看海」/)
  assert.match(waking.buildWakingBlock(data, 'private_1', { now }), /- 跟阿澄去看海（2026-11-18 的事）/)
  assert.match(waking.buildWakingBlock(data, 'private_1', { now, lang: 'en' }), /- 跟阿澄去看海 \(this was on 2026-11-18\)/)
  for (const text of [recap.renderRecap(recap.recap(mem, { now })), book.renderBook(mem)]) assert.match(text, both)
  // 这一段字数紧，同一年的只写月日
  assert.match(memory.renderBlock(memory.recall(mem, '看海')), /- 11-18（12-31 记下的） ?跟阿澄去看海/)
  assert.match(book.renderBook(mem), /### 2026-11-18（2026-12-31 记下的）/)
  assert.equal(buildTools({ data, mem, lang: 'zh' }).find(x => x.name === 'memory_read').run({}).items[0].happened, '2026-11-18')
  assert.equal(core.recallDetail(mem, '跟阿澄去看海').candidates[0].happened, '2026-11-18')
  assert.equal(core.memoryLayers.readLayers(mem)[0].happened, '2026-11-18')
})
