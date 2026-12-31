// then-later-learning：从真的发生过的事里学先拿哪一条。全是编的，不联网，不调模型。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { safeRemove, tmpDir } from './_safety.mjs'
import { eraseExperience, sealEvents, searchMemory, selfExperience, unfinishedEvents } from '../packages/core/index.js'
import { AXES, createLearner, GOALS, memoryStore } from '../packages/learning/index.js'
import { learn } from '../packages/learning/lib/policy.js'
import { words } from '../packages/learning/lib/words.js'

const owner = { account: 'lamp-bot', chatKey: 'group:studio', person: 'violet', role: 'mio', domain: 'craft' }
const works = [
  ['纸灯', '纸灯的轮廓已经描完', '纸灯的侧面画着一朵云', '给云朵添一点灰蓝'],
  ['木刻', '木刻的图稿已经收好', '木刻的底稿留在窗边', '刻完松针旁边的细线'],
  ['布旗', '布旗的边角已经缝好', '布旗的正面绣着海浪', '给浪尖绣上白色的线'],
  ['陶杯', '陶杯的杯底已经落款', '陶杯的侧边有一片叶子', '试试更淡一点的釉色']
]
const pause = () => new Promise((done) => setTimeout(done, 3))
const zero = { open: 0, recent: 0, quoted: 0 }

// 真的记忆库里，四件东西各两条：一条收好了，一条还差点什么。先写哪条换着来，好让「写得晚」跟「没弄完」分得开
async function studio(t) {
  const dir = tmpDir('learning-')
  t.after(() => safeRemove(dir))
  const open = {}
  const done = {}
  for (const [i, [name, a, b, unfinished]] of works.entries()) {
    const later = () => { open[name] = selfExperience.addExperience(dir, { text: b, unfinished }).id }
    const plain = () => { done[name] = selfExperience.addExperience(dir, { text: a }).id }
    for (const write of i % 2 ? [plain, later] : [later, plain]) { write(); await pause() }
  }
  // 搜索先给收好的那条；这几条的分数几乎一样，谁在前只差一点
  const items = (name) => [{ id: done[name], score: 1 }, { id: open[name], score: 0.97 }]
  return { dir, open, done, items, read: () => selfExperience.loadAll(dir) }
}

async function taught(t, options = {}) {
  const s = await studio(t)
  const learner = createLearner({ owner, read: s.read, mode: 'recommend', ...options })
  const receipts = []
  for (const name of ['纸灯', '木刻', '布旗']) {
    const asked = learner.ask({ question: '接着做' + name, goal: 'resume', items: s.items(name) })
    assert.deepEqual([asked.changed, asked.reason], [false, 'nothing-learned'])
    receipts.push(learner.result({ forId: asked.id, target: s.open[name] }).id)
  }
  const next = () => learner.ask({ question: '接着做陶杯', goal: 'resume', items: s.items('陶杯') })
  return { ...s, learner, receipts, next }
}

// 不经过真库，直接造经历：要多少条、写于什么时候，都由用例定
const START = Date.UTC(2026, 0, 1)
const memory = (id, text, { minute = 0, unfinished, quote, refs, ...rest } = {}) =>
  ({ id, at: new Date(START + minute * 60_000).toISOString(), then: { text, unfinished, quote: quote ? { text: quote } : null, refs }, ...rest })
const things = [...'甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥天地元黄宇宙洪荒']
const reasonOf = (x) => [x.status, x.reason]

test('三次都接着做没弄完的那条，第四件先给没弄完的；撤回一次就变回去', async (t) => {
  const { learner, receipts, next, open, done } = await taught(t)
  const fourth = next()
  assert.deepEqual([fourth.changed, fourth.reason], [true, 'learned'])
  assert.deepEqual(fourth.items.map((x) => x.id), [open.陶杯, done.陶杯])
  assert.deepEqual(fourth.basis, receipts)
  const before = learner.report().goals
  assert.ok(before.resume.weights.open > 0.5)
  assert.equal(before.resume.weights.recent, 0, '写得早晚换着来，就不该学成「偏新」')
  assert.deepEqual(before.select.weights, zero, '接着做哪件学到的，不串到别的问法上')

  assert.equal(learner.takeBack(receipts[1]).status, 'withdrawn')
  const after = next()
  assert.deepEqual([after.changed, after.reason], [false, 'nothing-learned'])
  assert.deepEqual(after.items.map((x) => x.id), [done.陶杯, open.陶杯])
  const report = learner.report()
  assert.equal(report.goals.resume.results, 2)
  const past = report.asks.find((x) => x.id === fourth.id)
  assert.deepEqual([past.basisGone, past.lead], [true, null], '当时那次靠的依据已经不在了，要看得出来')
})

test('默认只旁观：先后一点不动，只说学到的会怎么选', async (t) => {
  const { next, open, done } = await taught(t, { mode: undefined })
  const fourth = next()
  assert.deepEqual([fourth.changed, fourth.reason, fourth.would], [false, 'shadow', open.陶杯])
  assert.deepEqual(fourth.items.map((x) => x.id), [done.陶杯, open.陶杯])
})

test('字面上不沾边的，学得再多也顶不上来', async (t) => {
  const { learner, open, done } = await taught(t)
  const items = [{ id: done.陶杯, score: 1 }, { id: open.陶杯, score: 0.06 }]
  const asked = learner.ask({ question: '陶杯的杯底是谁落的款', goal: 'resume', items })
  assert.deepEqual([asked.changed, asked.reason, asked.items[0].id], [false, 'no-change', done.陶杯])
})

test('学过的那条封存或擦掉，靠它学到的跟着停；解封就回来', async (t) => {
  const { dir, learner, next, open } = await taught(t)
  assert.equal(next().changed, true)
  sealEvents.decide(dir, { id: open.木刻, action: 'seal' })
  assert.equal(next().reason, 'nothing-learned')
  const paused = learner.report()
  assert.equal(paused.goals.resume.results, 2)
  assert.ok(!JSON.stringify(paused).includes(open.木刻) && !('hidden' in paused), '封存着的编号不再露面，也不说藏了几问')
  sealEvents.decide(dir, { id: open.木刻, action: 'unseal' })
  assert.equal(next().changed, true)
  eraseExperience(dir, { id: open.纸灯, reason: '写错了', actor: 'owner' })
  assert.equal(next().changed, false)
})

test('搜完才封存或撤回，ask 只交回仍看得见的原文，先后不变', async (t) => {
  const { dir, read, open, items } = await studio(t)
  const learner = createLearner({ owner, read })
  const text = new Map(read().map(e => [e.id, e.then.text]))
  const [a, b, c, d] = [...items('纸灯'), ...items('木刻')].map(x => ({ ...x, text: text.get(x.id) }))
  const ask = (...items) => learner.ask({ question: '接着做纸灯', items })
  sealEvents.decide(dir, { id: open.纸灯, action: 'seal' })
  assert.deepEqual(ask(a, b), { id: null, items: [a], changed: false, reason: 'not-visible', basis: [] })
  eraseExperience(dir, { id: open.木刻, reason: '写错了', actor: 'owner' })
  assert.deepEqual(ask(c, b, a, d).items, [c, a])
  assert.deepEqual(ask(b, d).items, [])
})

test('问完、报之前封存了一条：这一问先不收，解封以后照样能报', async (t) => {
  const { dir, learner, open, done, items } = await taught(t)
  const asked = learner.ask({ question: '陶杯做到哪了', goal: 'resume', items: items('陶杯') })
  sealEvents.decide(dir, { id: done.陶杯, action: 'seal' })
  assert.deepEqual(reasonOf(learner.result({ forId: asked.id, target: open.陶杯 })), ['unknown', 'not-visible'])
  sealEvents.decide(dir, { id: done.陶杯, action: 'unseal' })
  assert.equal(learner.result({ forId: asked.id, target: open.陶杯 }).status, 'observed')
})

test('一条经历是想着另外几条写的（refs），照样学；它引用的那条封存、擦掉都不碍事', async (t) => {
  const { dir, learner, open, items } = await studio(t).then((s) => ({ ...s, learner: createLearner({ owner, read: s.read, mode: 'recommend' }) }))
  const root = selfExperience.addExperience(dir, { text: '那天在工作室坐了一下午' }).id
  await pause()
  const linked = selfExperience.addExperience(dir, { text: '纸灯又添了一笔灰蓝', unfinished: '晾干再看', refs: [root] }).id
  const asked = learner.ask({ question: '接着做纸灯', goal: 'resume', items: [...items('纸灯'), { id: linked, score: 0.95 }] })
  assert.equal(asked.reason, 'nothing-learned')
  assert.equal(learner.result({ forId: asked.id, target: linked }).status, 'observed')
  for (const change of [() => sealEvents.decide(dir, { id: root, action: 'seal' }), () => sealEvents.decide(dir, { id: root, action: 'unseal' }),
    () => eraseExperience(dir, { id: root, reason: '写错了', actor: 'owner' })]) {
    change()
    assert.equal(learner.report().goals.resume.results, 1)
  }
  assert.ok(open.纸灯)
})

test('ask 不抛错：读不到、算不了、乱传，都原样交回，后来照样能用', async (t) => {
  const s = await studio(t)
  let broken = false
  const read = () => { if (broken) throw new Error('坏了'); return s.read() }
  const learner = createLearner({ owner, mode: 'recommend', read })
  const items = s.items('纸灯')
  const ask = (more) => learner.ask({ question: '接着做纸灯', goal: 'resume', items, ...more })
  broken = true
  assert.deepEqual([ask().changed, ask().reason, ask().code, ask().items], [false, 'unavailable', 'READ_FAILED', items])
  assert.equal(createLearner({ owner, read: async () => s.read() }).ask({ question: '接着做纸灯', items }).code, 'READ_FAILED', 'read 写成了 async，也说得出来')
  broken = false
  for (const bad of [undefined, null, 1, 'x', {}, { question: '纸灯' }]) assert.deepEqual([learner.ask(bad).changed, learner.ask(bad).items], [false, []])
  for (const bad of [[], [items[0]], [items[0], items[0]], [null, items[0]], '纸灯', [{}, {}]]) {
    assert.deepEqual([ask({ items: bad }).reason, ask({ items: bad }).items], ['no-choice', bad])
  }
  const trap = { get question() { throw new Error('读不得') }, items, goal: 'resume' }
  assert.deepEqual([learner.ask(trap).reason, learner.ask(trap).items], ['unavailable', items])
  const cases = { NO_QUESTION: { question: '？！' }, BAD_GOAL: { goal: '没有这种问法' }, BAD_WINDOW: { within: -1 }, NEEDS_MESSAGE_ID: { goal: 'quote' } }
  for (const [code, more] of Object.entries(cases)) assert.deepEqual([ask(more).reason, ask(more).code], ['unavailable', code])
  assert.equal(ask({ items: [{ id: '没有这条', score: 1 }, items[0]] }).reason, 'not-visible')
  assert.equal(ask({ question: '明天会不会下雨' }).reason, 'not-comparable')
  assert.equal(ask().reason, 'nothing-learned', '出过错以后还能接着用')
  const full = createLearner({ owner, read: s.read, store: { read: () => null, save() { throw new Error('盘满了') } } })
  assert.deepEqual([full.ask({ question: '接着做纸灯', items }).reason, full.ask({ question: '接着做纸灯', items }).items], ['unavailable', items])
})

test('时间不对也弄不坏账：旧事写着明年、钟倒着走、给的是小数', async (t) => {
  const { read, open, done, items } = await studio(t)
  const rows = [...read(), memory('future', '纸灯在明年点亮了', { minute: 60 * 24 * 900 }), { ...memory('odd', '纸灯是哪天的事'), at: '说不清' }]
  let clock = Date.now()
  const learner = createLearner({ owner, read: () => rows, now: () => clock })
  const ask = (list) => learner.ask({ question: '接着做纸灯', goal: 'resume', items: list })
  const asked = ask([...items('纸灯'), { id: 'future', score: 0.9 }, { id: 'odd', score: 0.8 }])
  assert.deepEqual(learner.report().asks[0].items.map((x) => x.id), [done.纸灯, open.纸灯, 'future'], '日子都读不出来的，不参加比较')
  clock -= 3_600_000.5
  assert.equal(learner.result({ forId: asked.id, target: open.纸灯 }).status, 'observed')
  assert.equal(ask(items('纸灯')).reason, 'nothing-learned')
  clock = NaN
  assert.deepEqual([ask(items('纸灯')).reason, ask(items('纸灯')).code], ['unavailable', 'BAD_TIME'])
  clock = Date.now()
  const late = ask(items('纸灯'))
  clock += 86_400_001
  assert.deepEqual(reasonOf(learner.result({ forId: late.id, target: open.纸灯 })), ['unknown', 'too-late'])
})

test('弄完了的，不再当没弄完', async (t) => {
  const { dir, learner, open, items } = await taught(t)
  unfinishedEvents.decide(dir, { id: open.陶杯, choice: 'done' })
  assert.equal(learner.ask({ question: '接着做陶杯', goal: 'resume', items: items('陶杯') }).changed, false)
})

test('看过再选的、同一句问话的、同一条旧事的，都不多算一次', async (t) => {
  const s = await studio(t)
  const learner = createLearner({ owner, read: s.read, mode: 'recommend' })
  const asked = learner.ask({ question: '接着做纸灯', goal: 'resume', items: s.items('纸灯') })
  assert.equal(learner.showed({ forId: asked.id }).status, 'noted')
  assert.deepEqual(reasonOf(learner.result({ forId: asked.id, target: s.open.纸灯 })), ['unknown', 'shown'])
  let last
  for (const question of ['接着做木刻', '接着做木刻呢', '木刻接着做到哪了']) {
    last = learner.ask({ question, goal: 'resume', items: s.items('木刻') })
    assert.equal(learner.result({ forId: last.id, target: s.open.木刻 }).status, 'observed')
  }
  const { results, weights } = learner.report().goals.resume
  assert.deepEqual([results, weights], [1, zero], '同一条旧事报了三次，只算一次')
  assert.deepEqual(reasonOf(learner.result({ forId: last.id, target: s.done.木刻 })), ['unknown', 'closed'], '一问只收一次结果')
  for (const id of [null, undefined, '没有这一问']) assert.deepEqual(reasonOf(learner.result({ forId: id, target: s.open.木刻 })), ['unknown', 'no-such-question'])
})

test('报错了，撤回来重报；报到候选以外的，这一问不算数', async (t) => {
  const { learner, receipts, open, done } = await taught(t)
  const first = learner.report().asks.find((x) => x.receipt === receipts[0])
  learner.takeBack(receipts[0])
  assert.equal(learner.report().goals.resume.results, 2)
  const fixed = learner.result({ forId: first.id, target: done.纸灯 })
  assert.equal(fixed.status, 'observed')
  assert.equal(learner.report().asks.find((x) => x.id === first.id).target, done.纸灯)
  assert.deepEqual(reasonOf(learner.takeBack(receipts[0])), ['unknown', 'no-such-result'], '撤过的那张不能再撤一次')
  learner.takeBack(fixed.id)
  assert.deepEqual(reasonOf(learner.result({ forId: first.id, target: open.布旗 })), ['unknown', 'no-match'])
  assert.equal(learner.report().goals.resume.results, 2)
})

test('忘掉一条：连着它的问句、结果、靠它学出来的一起没了，别的还在，以后也不再学它', async (t) => {
  const store = memoryStore()
  let saved
  const spy = { read: store.read, save: (scope, previous, state) => { saved = JSON.stringify(state); store.save(scope, previous, state) } }
  const { learner, open, done, receipts, next, items } = await taught(t, { store: spy })
  assert.equal(next().changed, true)
  assert.ok(saved.includes(open.布旗) && saved.split(receipts[2]).length === 3, '结果自己一处，靠它学出来的那问一处')
  assert.deepEqual(learner.forget(open.布旗), { status: 'forgotten', count: 1 })
  for (const trace of [open.布旗, done.布旗, receipts[2]]) assert.ok(!saved.includes(trace))
  assert.ok(saved.includes(open.木刻))
  assert.equal(learner.report().goals.resume.results, 2)
  assert.equal(next().changed, false)
  assert.equal(learner.ask({ question: '布旗呢', goal: 'resume', items: items('布旗') }).reason, 'not-visible')
  assert.deepEqual(learner.forget(open.陶杯).count, 2, '问过两回，还没有结果的也一起忘')
  assert.deepEqual(learner.forget('从来没问过的'), { status: 'forgotten', count: 0 })
  assert.ok(!saved.includes('从来没问过的'))
})

test('账里没有原话，也没有账号', async (t) => {
  let saved
  const store = memoryStore()
  const spy = { read: store.read, save: (scope, previous, state) => { saved = JSON.stringify([scope, state]); store.save(scope, previous, state) } }
  const { next } = await taught(t, { store: spy })
  next()
  for (const word of [...works.flat(), '接着做', ...Object.values(owner)]) assert.ok(!saved.includes(word), word)
})

test('候选有三条、四条、五条，也学得到没弄完的、带原话的', () => {
  for (const [size, field] of [3, 4, 5].flatMap((n) => [[n, 'unfinished'], [n, 'quote']])) {
    // 每件东西 size 条，只有一条带着那一样；它排第几、写得早晚，都换着来
    const rows = things.slice(0, 24).flatMap((name, i) => Array.from({ length: size }, (_, j) =>
      memory(name + j, `${name}字灯的第${j}面`, { minute: i * 10 + ((j * 7 + i * 3) % size), [field]: j === i % size ? '还差一笔' : undefined })))
    const learner = createLearner({ owner, read: () => rows, mode: 'recommend' })
    let right = 0
    for (const [i, name] of things.slice(0, 24).entries()) {
      const asked = learner.ask({ question: `接着做${name}字灯`, goal: 'resume', items: Array.from({ length: size }, (_, j) => ({ id: name + j, score: 1 - j / 50 })) })
      if (asked.items[0].id === name + (i % size)) right++
      learner.result({ forId: asked.id, target: name + (i % size) })
    }
    assert.ok(right >= 18, `${size} 条、${field}：24 次里第一条对了 ${right} 次`)
  }
})

test('写得晚和没弄完总是绑在一起时，两样都不学', () => {
  const rows = things.flatMap((name, i) => [memory(name + 0, name + '字灯收好了', { minute: i * 2 }), memory(name + 1, name + '字灯画了一半', { minute: i * 2 + 1, unfinished: '还差一笔' })])
  const learner = createLearner({ owner, read: () => rows, mode: 'recommend' })
  for (const name of things) {
    const asked = learner.ask({ question: name + '字灯', goal: 'resume', items: [{ id: name + 0, score: 1 }, { id: name + 1, score: 0.98 }] })
    learner.result({ forId: asked.id, target: name + 1 })
  }
  const { results, weights } = learner.report().goals.resume
  assert.deepEqual([results, weights], [20, zero], '每种问法只看最近二十次')
})

test('问得明白的，学得再多也不去动它；问得含糊的才换', async (t) => {
  for (const [names, done, open, vague, clear, left, other] of [
    [['纸灯', '木刻', '布旗', '陶杯'], (x) => x + '的底面收好了', (x) => x + '的侧面还空着', (x) => '接着做' + x, (x) => x + '的底面收好了吗', '补上那一笔', '风铃'],
    [['lantern', 'woodcut', 'banner', 'teacup'], (x) => `The base of the ${x} is finished`, (x) => `The side of the ${x} is still blank`, (x) => `Pick up the ${x} again`, (x) => `Is the base of the ${x} finished?`, 'one more line', 'kite']]) {
    const dir = tmpDir('learning-clear-')
    t.after(() => safeRemove(dir))
    const ids = {}
    for (const [i, x] of names.entries()) for (const kind of i % 2 ? ['done', 'open'] : ['open', 'done']) { ids[kind + i] = selfExperience.addExperience(dir, kind === 'done' ? { text: done(x) } : { text: open(x), unfinished: left }).id; await pause() }
    // 另一样东西的底面：话几乎一样，又正好没弄完，最容易被错顶上来
    selfExperience.addExperience(dir, { text: done(other), unfinished: left })
    const learner = createLearner({ owner, read: () => selfExperience.loadAll(dir), mode: 'recommend' })
    const ask = (question) => learner.ask({ question, goal: 'resume', items: searchMemory(dir, question, { allows: () => true, limit: 5 }).items.sort((a, b) => a.rank - b.rank).map((x) => ({ id: x.records[0].id, score: x.score })) })
    for (const i of [0, 1, 2]) assert.equal(learner.result({ forId: ask(vague(names[i])).id, target: ids['open' + i] }).status, 'observed')
    for (const [i, x] of names.entries()) {
      const asked = ask(clear(x))
      assert.deepEqual([asked.items[0].id, asked.changed], [ids['done' + i], false], clear(x))
    }
    assert.equal(ask(vague(names[3])).items[0].id, ids.open3, '真的学到了，只是明白的那句不动')
  }
})

test('只差一个小词、一个数字，也算问得明白', () => {
  const vague = [['Pick up the lantern again', 'The base of the lantern is finished', 'The side of the lantern is still blank'], ['接着做风铃', '风铃的底面收好了', '风铃的侧面还空着'],
    ['How is the garden doing?', 'The garden wall is painted', 'A garden gate sticks']]
  const clear = [
    ['Who called before the concert?', 'Violet called before the concert', 'Violet called after the concert'], ['Is the porch light off?', 'The porch light is off', 'The porch light is on'],
    ['Is she not coming to dinner?', 'She is not coming to dinner', 'She is coming to dinner'], ["Can't she swim?", "She can't swim", 'She can swim'],
    ['tea with sugar', 'We had tea with sugar', 'We had tea without sugar'], ['Where is my key?', 'My key is in the drawer', 'Your key is in the drawer'],
    ['Is chapter 3 finished?', 'Chapter 3 is finished', 'Chapter 4 is finished'], ['How is plan B?', 'Plan B is ready', 'Plan C is ready'],
    ['第 3 章写完了吗', '第 3 章写完了', '第 4 章写完了'], ['第3章写完了吗', '第3章写完了', '第4章写完了']]
  const pairs = [...vague, ...clear]
  const rows = [...things.slice(0, 3).flatMap((name, i) => [0, 1].map((j) => memory(name + j, `${name}字灯的第${j}面`, { minute: i * 2 + (i + j) % 2, unfinished: j ? '还差一笔' : undefined }))),
    ...pairs.flatMap(([, first, other], i) => [memory('a' + i, first, { minute: 100 + i }), memory('b' + i, other, { minute: 100 + i, unfinished: 'one more line' })])]
  const learner = createLearner({ owner, read: () => rows, mode: 'recommend' })
  const ask = (question, a, b) => learner.ask({ question, goal: 'resume', items: [{ id: a, score: 1 }, { id: b, score: 0.97 }] })
  for (const name of things.slice(0, 3)) learner.result({ forId: ask(name + '字灯', name + 0, name + 1).id, target: name + 1 })
  for (const [i, [question]] of pairs.entries()) assert.equal(ask(question, 'a' + i, 'b' + i).items[0].id, (i < vague.length ? 'b' : 'a') + i, question)
  assert.equal(ask('Is it on or off, and is it not mine?', 'a4', 'b4').reason, 'not-comparable', '只碰上 on、not 这种词，不算说的是一件事')
})

test('basis 不漏：不在里头的结果，去掉哪一份，学到的都一模一样', () => {
  let seed = 11
  const random = () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x9E3779B9 | 0) >>> 0) / 4294967296
  let left = 0
  for (let n = 0; n < 200; n++) {
    const answers = Array.from({ length: 12 }, (_, k) => {
      const items = Array.from({ length: 2 + Math.floor(random() * 3) }, (_, id) => ({ id, hits: [0], fits: 1, open: Number(random() < 0.4), quoted: Number(random() < 0.3), recent: Math.round(random() * 2) / 2, lexical: 1 - id * 0.03 }))
      return { items, target: (items.find((x) => x.open && random() < 0.9) ?? items[0]).id, receipts: ['r' + k] }
    })
    const { weights, basis } = learn(answers)
    if (!basis.length) continue
    for (const a of answers) if (!basis.includes(a.receipts[0])) { left++; assert.deepEqual(learn(answers.filter((x) => x !== a)).weights, weights) }
  }
  assert.ok(left > 20, `试了 ${left} 份`)
})

test('搜索自己排得就对，学了也不去动它', () => {
  // 没弄完的总垫底，对方多半选第一条：六成、两成半、一成半。照「多出多少」算会以为他偏爱第一条以外的
  const rows = things.flatMap((name, i) => [0, 1, 2].map((j) => memory(name + j, `${name}字灯的第${j}面`, { minute: i * 3 + ((i + j) % 3), unfinished: j === 2 ? '还差一笔' : undefined })))
  const learner = createLearner({ owner, read: () => rows, mode: 'recommend' })
  const habit = [0, 0, 1, 0, 2, 0, 0, 1, 0, 0, 2, 0, 1, 0, 0, 0, 1, 2, 0, 0]
  let moved = 0
  for (const [i, j] of habit.entries()) {
    const asked = learner.ask({ question: things[i] + '字灯', goal: 'resume', items: [0, 1, 2].map((k) => ({ id: things[i] + k, score: 1 - k / 30 })) })
    moved += Number(asked.changed)
    learner.result({ forId: asked.id, target: things[i] + j })
  }
  assert.equal(moved, 0)
})

test('编出来的各种人：真有偏好的帮得上，没有偏好的不帮倒忙', () => {
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('../packages/learning/eval/simulate.mjs', import.meta.url))], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  const lines = run.stdout.split('\n').filter((x) => /[+-]\d|0\.0/.test(x)).map((x) => x.match(/[+-]?\d+\.\d/g).map(Number))
  const [liked, likedWorst, none, noneWorst, switched] = lines
  assert.ok(liked.at(-1) > 12, '真有偏好的，平均多对十二个百分点以上')
  assert.ok(Math.min(...none) > -2 && Math.min(...likedWorst, ...noneWorst) > -7, '没有偏好的、最差的一种，也少对不了几次')
  assert.ok(switched.at(-1) > 8, '改了习惯，二十次以内跟上')
})

test('一直用下去，账也不会越写越大', () => {
  const rows = things.flatMap((name, i) => [0, 1].map((j) => memory(name + j, `${name}字灯的第${j}面`, { minute: i * 2 + j })))
  let size = 0
  const store = memoryStore()
  const learner = createLearner({ owner, read: () => rows, stamp: () => 1, store: { read: store.read, save: (scope, previous, state) => { size = state.asks.length; store.save(scope, previous, state) } } })
  for (let i = 0; i < 600; i++) {
    const name = things[i % things.length]
    const asked = learner.ask({ question: name + '字灯第' + i + '回', goal: 'resume', items: [{ id: name + 0 }, { id: name + 1 }] })
    if (i % 2) learner.result({ forId: asked.id, target: name + 1 })
  }
  assert.ok(size <= 160, `留着 ${size} 问`)
  assert.equal(learner.report().goals.resume.results, 15, '三十样东西里报过一半，每样只算最近一次')
})

test('早上问的那件，中间问了几百回引用，晚上照样能报', () => {
  const rows = things.flatMap((name, i) => [0, 1].map((j) => memory(name + j, `${name}字灯的第${j}面`, { minute: i * 2 + j })))
  const learner = createLearner({ owner, read: () => rows, stamp: () => 1, messageId: (e) => 'm-' + e.id })
  const items = (name) => [{ id: name + 0 }, { id: name + 1 }]
  const morning = learner.ask({ question: '甲字灯', goal: 'resume', items: items('甲') })
  for (let i = 0; i < 300; i++) learner.ask({ question: things[i % 20 + 1] + '字灯', goal: 'quote', items: items(things[i % 20 + 1]) })
  assert.equal(learner.result({ forId: morning.id, target: '甲1' }).status, 'observed')
})

test('隔了很多问才撤回：照样能重报，靠它学到的那一问也说得出凭的没了', () => {
  const rows = things.flatMap((name, i) => [0, 1].map((j) => memory(name + j, `${name}字灯的第${j}面`, { minute: i * 2 + (i + j) % 2, unfinished: j ? '还差一笔' : undefined })))
  for (const goal of ['resume', 'quote']) {
    let time = Date.UTC(2026, 5, 1)
    let mid = 0
    const learner = createLearner({ owner, read: () => rows, stamp: () => 1, now: () => (time += 1000), messageId: (e) => 'm-' + e.id })
    const ask = (i, more = '') => learner.ask({ question: things[i] + '字灯' + more, goal, items: [0, 1].map((j) => ({ id: things[i] + j, score: 1 - j * 0.03 })) })
    const land = (i) => { const { id } = ask(i); return goal === 'quote' ? learner.quoted({ ...chat, mid: 'q-' + ++mid, ts: (time += 1000), replyMid: 'm-' + things[i] + 1 }) : learner.result({ forId: id, target: things[i] + 1 }) }
    const seen = [0, 1, 2, 3].map(land)
    const led = () => learner.report().asks.find((x) => x.id === seen[3].forId)
    assert.equal(led().lead, things[3] + 1)
    for (let n = 0; n < 150; n++) ask(4 + n % 20, String(n))
    assert.equal(learner.takeBack(seen[1].id).status, 'withdrawn', goal)
    assert.deepEqual([led().lead, led().basis, led().basisGone], [null, [], true], goal)
    if (goal === 'resume') assert.equal(learner.result({ forId: seen[1].forId, target: things[1] + 0 }).status, 'observed')
  }
})

test('用久了，换过几次、换对几次照样数得对；旁边那条封存了，也不把成绩抹掉', () => {
  const rows = things.flatMap((name, i) => [0, 1, 2].map((j) => memory(name + j, `${name}字灯的第${j}面`, { minute: i * 3 + (i + j) % 3, unfinished: j === 1 ? '还差一笔' : undefined })))
  let away = ''
  const learner = createLearner({ owner, read: () => rows.filter((x) => x.id !== away) })
  const tried = []
  for (let i = 0; i < 90; i++) {
    const name = things[i % things.length]
    const asked = learner.ask({ question: name + '字灯', goal: 'resume', items: [0, 1, 2].map((j) => ({ id: name + j, score: 1 - j / 40 })) })
    learner.result({ forId: asked.id, target: name + 1 })
    tried.push(learner.report().goals.resume.tried)
  }
  assert.ok(tried.every((n, i) => !i || n >= tried[i - 1]), tried.join())
  const { goals, asks } = learner.report()
  assert.deepEqual([goals.resume.tried, goals.resume.gain, goals.resume.harm], [60, 60, 0], '只数最近六十次')
  assert.ok(asks.every((x) => !x.basisGone), '旧账清掉了，不等于凭的那份没了')
  away = '甲2'
  assert.ok(learner.report().goals.resume.tried >= 57, '只少了有它的那几问')
})

// ---- 引用了哪一条 ----

const chat = { account: owner.account, chatKey: owner.chatKey, senderId: owner.person, self: false }

async function quoting(t, more = {}) {
  const s = await studio(t)
  let time = Date.now()
  const learner = createLearner({ owner, read: s.read, mode: 'recommend', now: () => (time += 10), messageId: (e) => 'm-' + e.id, ...more })
  let n = 0
  return { ...s, learner, wait: (ms) => { time += ms }, ask: (name, extra) => learner.ask({ question: name + '那件', goal: 'quote', items: s.items(name), ...extra }),
    quote: (id, extra = {}) => learner.quoted({ ...chat, mid: 'q-' + ++n, ts: (time += 10), replyMid: 'm-' + id, ...extra }) }
}

test('引用了哪条就记哪条，同一条消息只认一次', async (t) => {
  const { learner, ask, quote, open, done } = await quoting(t)
  const asked = ask('纸灯')
  const seen = quote(open.纸灯, { mid: 'same' })
  assert.deepEqual([seen.status, seen.forId, seen.target], ['observed', asked.id, open.纸灯])
  ask('木刻')
  assert.deepEqual(reasonOf(quote(done.木刻, { mid: 'same' })), ['unknown', 'repeated-message'])
  assert.deepEqual(reasonOf(learner.result({ forId: ask('布旗').id, target: open.布旗 })), ['unknown', 'wrong-goal'])
  assert.equal(learner.report().goals.quote.results, 1)
})

test('每来一句话都可以问；引用只算答最近那一问，隔久了不算', async (t) => {
  const { learner, ask, quote, open, wait } = await quoting(t)
  const early = ask('纸灯')
  const late = ask('木刻')
  assert.deepEqual([quote(open.木刻).forId, learner.report().asks[0].state], [late.id, 'superseded'])
  assert.deepEqual(reasonOf(quote(open.纸灯)), ['unknown', 'no-question-waiting'])
  assert.notEqual(early.id, late.id)
  ask('布旗')
  wait(600_001)
  assert.deepEqual(reasonOf(quote(open.布旗)), ['unknown', 'no-question-waiting'], '默认只等十分钟')
  assert.equal(learner.report().asks.at(-1).state, 'expired')
})

test('撤回一份引用，不会把后来那一问的引用抢走', async (t) => {
  const { learner, ask, quote, open } = await quoting(t)
  ask('纸灯')
  const wrong = quote(open.纸灯)
  const late = ask('木刻')
  assert.equal(learner.takeBack(wrong.id).status, 'withdrawn')
  assert.deepEqual([learner.report().asks[0].state, quote(open.木刻).forId], ['superseded', late.id])
})

test('编号给成数字也认；没引用谁的平常话不碰账，账坏了也不抛', async (t) => {
  const s = await studio(t)
  const own = { account: '10001', chatKey: 'group:studio', person: '20002' }
  let full = false
  const kept = memoryStore()
  const learner = createLearner({ owner: own, read: s.read, messageId: (e) => 'm-' + e.id, store: { read: (scope) => { if (full) throw new Error('读不了'); return kept.read(scope) }, save: kept.save } })
  const asked = learner.ask({ question: '纸灯', goal: 'quote', items: s.items('纸灯') })
  const message = { account: 10001, chatKey: own.chatKey, senderId: 20002, self: false, mid: 1, ts: Date.now() + 5 }
  full = true
  assert.equal(learner.quoted(message).status, 'ignored')
  assert.throws(() => learner.quoted({ ...message, replyMid: 'm-' + s.open.纸灯 }), /读不了/)
  full = false
  assert.equal(learner.quoted({ ...message, replyMid: 'm-' + s.open.纸灯 }).forId, asked.id)
})

test('及时报过的，过了一天还能撤回来重报', async (t) => {
  const s = await studio(t)
  let time = Date.now()
  const learner = createLearner({ owner, read: s.read, now: () => time })
  const ask = (name) => learner.ask({ question: '接着做' + name, goal: 'resume', items: s.items(name) }).id
  const [early, late] = [ask('纸灯'), ask('木刻')]
  const wrong = learner.result({ forId: early, target: s.done.纸灯 })
  time += 3 * 86_400_000
  learner.takeBack(wrong.id)
  assert.equal(learner.result({ forId: early, target: s.open.纸灯 }).status, 'observed')
  assert.deepEqual(reasonOf(learner.result({ forId: late, target: s.open.木刻 })), ['unknown', 'too-late'])
})

test('别人发的、自己发的、撤回的、别的对话的、没引用的，都不理', async (t) => {
  const { learner, ask, quote, open } = await quoting(t)
  ask('纸灯')
  for (const extra of [{ senderId: 'someone' }, { senderId: owner.account }, { self: true }, { self: undefined }, { recalled: true }, { account: 'other' },
    { chatKey: 'group:harbor' }, { mid: null }, { mid: '' }, { replyMid: null }, { replyMid: '0' }, { replyMid: 2 ** 60 }, { ts: '5000' }, { ts: NaN }, { ts: 1.5 },
    { ts: '2026-01-01T00:00:00Z' }, { mid: 'x', replyMid: 'x' }]) {
    assert.equal(quote(open.纸灯, extra).status, 'ignored', JSON.stringify(extra))
  }
  for (const bad of [undefined, null, 1, 'x', []]) assert.equal(learner.quoted(bad).status, 'ignored')
  assert.deepEqual(reasonOf(quote(open.纸灯, { ts: Date.now() * 1000 })), ['unknown', 'no-question-waiting'], '微秒当毫秒递进来，不认，也不弄坏账')
  assert.deepEqual(reasonOf(quote(open.木刻)), ['unknown', 'no-match'], '引用的是另一件')
  assert.equal(learner.report().goals.quote.results, 0)
  assert.equal(ask('布旗').reason, 'nothing-learned')
})

test('消息号是数字还是字符串、是不是负数，都认得；两条旧事出自同一条消息就不猜', async (t) => {
  const s = await studio(t)
  let time = Date.now()
  const mids = { [s.open.纸灯]: -52, [s.done.纸灯]: '41', [s.open.木刻]: 7, [s.done.木刻]: '7', [s.open.布旗]: '', [s.done.布旗]: 0 }
  const learner = createLearner({ owner, read: s.read, now: () => (time += 10), messageId: (e) => mids[e.id] })
  const round = (name, replyMid) => {
    learner.ask({ question: name, goal: 'quote', items: s.items(name) })
    return learner.quoted({ ...chat, mid: time, ts: (time += 10), replyMid })
  }
  assert.equal(round('纸灯', '-52').target, s.open.纸灯)
  assert.equal(round('纸灯', 41).target, s.done.纸灯)
  assert.equal(round('木刻', 7).reason, 'no-match')
  assert.equal(round('布旗', 9).reason, 'no-match', '没有消息号的旧事，引用不到')
})

test('后来才接上 messageId，以前学的还在', async (t) => {
  const store = memoryStore()
  const { read, next } = await taught(t, { store })
  assert.equal(next().changed, true)
  const later = createLearner({ owner, read, store, mode: 'recommend', messageId: (e) => 'm-' + e.id })
  assert.equal(later.report().goals.resume.results, 3)
})

// ---- 装它的人会碰到的 ----

test('记忆没变就不重读；读失败过一次，下回会再读', async (t) => {
  const s = await studio(t)
  let reads = 0
  let broken = false
  let stamp = 1
  const learner = createLearner({ owner, stamp: () => stamp, read: () => { reads++; if (broken) throw new Error('坏了'); return s.read() } })
  const ask = () => learner.ask({ question: '接着做纸灯', goal: 'resume', items: s.items('纸灯') })
  assert.deepEqual([ask().reason, ask().reason, reads], ['nothing-learned', 'nothing-learned', 1])
  broken = true
  stamp = 2
  assert.equal(ask().code, 'READ_FAILED')
  broken = false
  assert.deepEqual([ask().reason, reads], ['nothing-learned', 3], '记号没变，可上回没读成，所以再读')
  const plain = createLearner({ owner, read: () => { reads++; return s.read() } })
  reads = 0
  plain.ask({ question: '接着做纸灯', goal: 'resume', items: s.items('纸灯') })
  assert.equal(reads, 1, '没给记号，一次操作也只读一遍')
})

test('库里有一条重复的旧记录，别的照学；标了副本的那条也还能学', async (t) => {
  const { dir, learner, next, open, items } = await taught(t)
  const file = path.join(dir, 'self-experience.jsonl')
  const lines = fs.readFileSync(file, 'utf8').trimEnd().split('\n')
  fs.appendFileSync(file, lines.find((l) => l.includes(open.纸灯)) + '\n')
  assert.equal(selfExperience.loadAll(dir).filter((e) => e.id === open.纸灯).length, 2, '核心两行都返回，后一行标着 duplicateOf')
  assert.equal(learner.report().goals.resume.results, 3)
  assert.deepEqual([next().changed, next().items[0].id], [true, open.陶杯])
  assert.notEqual(learner.ask({ question: '接着做纸灯', goal: 'resume', items: items('纸灯') }).id, null)
})

test('自己的记忆库交回同号又分不清的两条，只停用这个编号', async (t) => {
  const { read, open, items } = await taught(t)
  let clash = false
  const mine = () => (clash ? [...read(), { ...read().find((e) => e.id === open.纸灯), then: { text: '纸灯被人改过' } }] : read())
  const learner = createLearner({ owner, read: mine })
  const ask = (name) => learner.ask({ question: '接着做' + name, goal: 'resume', items: items(name) })
  const first = ask('纸灯')
  learner.result({ forId: first.id, target: open.纸灯 })
  learner.result({ forId: ask('木刻').id, target: open.木刻 })
  clash = true
  assert.deepEqual([ask('纸灯').id, ask('纸灯').reason], [null, 'not-visible'])
  assert.notEqual(ask('布旗').id, null)
  assert.equal(learner.report().goals.resume.results, 1, '靠它学到的先停，木刻那次还算')
  clash = false
  assert.equal(learner.report().goals.resume.results, 2, '分清了就恢复')
})

test('两处同时用一本账，谁也不盖掉谁', async (t) => {
  const s = await studio(t)
  const store = memoryStore()
  let meddle
  const busy = { read: (scope) => { const state = store.read(scope); const job = meddle; meddle = null; job?.(); return state }, save: store.save }
  const one = createLearner({ owner, read: s.read, store: busy })
  const two = createLearner({ owner, read: s.read, store })
  const b = two.ask({ question: '接着做木刻', goal: 'resume', items: s.items('木刻') })
  meddle = () => two.result({ forId: b.id, target: s.open.木刻 })
  const a = one.ask({ question: '接着做纸灯', goal: 'resume', items: s.items('纸灯') })
  one.result({ forId: a.id, target: s.open.纸灯 })
  assert.equal(two.report().goals.resume.results, 2)
})

test('换一个人、一段对话、一个角色，就是另一本账', async (t) => {
  const store = memoryStore()
  const { read, items } = await taught(t, { store })
  for (const change of [{ person: 'lin' }, { chatKey: 'group:harbor' }, { account: 'other' }, { role: 'guest' }, { domain: '' }]) {
    const other = createLearner({ owner: { ...owner, ...change }, read, store, mode: 'recommend' })
    assert.equal(other.report().goals.resume.results, 0)
    assert.equal(other.ask({ question: '接着做陶杯', goal: 'resume', items: items('陶杯') }).changed, false)
  }
})

test('开错了当场说', () => {
  const read = () => []
  assert.throws(() => createLearner(), { code: 'OWNER' })
  assert.throws(() => createLearner({ owner: { ...owner, person: '' }, read }), { code: 'OWNER' })
  assert.throws(() => createLearner({ owner, read, mode: 'auto' }), { code: 'MODE' })
  assert.throws(() => createLearner({ owner }), { code: 'OPTIONS' })
  assert.throws(() => createLearner({ owner, read, store: {} }), { code: 'OPTIONS' })
  assert.throws(() => createLearner({ owner, read, store: { read: () => ({ schema: '别的' }), save() {} } }).report(), { code: 'BAD_SCHEMA' })
  assert.doesNotThrow(() => createLearner({ owner: { account: 'a', chatKey: 'b', person: 'c' }, read }))
  assert.deepEqual([[...GOALS], [...AXES]], [['resume', 'select', 'quote'], ['open', 'recent', 'quoted']])
})

test('接上真的搜索：按意思找、分数和先后对不上时，照搜索给的先后算', async (t) => {
  const { learner, open, done } = await taught(t)
  const found = searchMemory((await studio(t)).dir, '接着做陶杯', { allows: () => true, limit: 5 })
  assert.ok(found.items.length >= 2)
  // 宿主自己把分低的排在了前面
  const items = [{ id: done.陶杯, score: 0.9 }, { id: open.陶杯, score: 1 }]
  const asked = learner.ask({ question: '接着做陶杯', goal: 'resume', items })
  assert.deepEqual([asked.changed, asked.items[0].id], [true, open.陶杯])
  const { gain, harm, tried } = learner.report().goals.resume
  assert.deepEqual([gain, harm, tried], [0, 0, 0], '还没有结果，就不算帮上了')
  learner.result({ forId: asked.id, target: open.陶杯 })
  assert.deepEqual([learner.report().goals.resume.gain, learner.report().goals.resume.tried], [1, 1])
})

test('英文按整词比，单数复数算同一个词，the、is 这种词不算碰上', () => {
  const names = ['lantern', 'woodcut', 'banner', 'teacup']
  const rows = names.flatMap((name, i) => {
    const pair = [['done', `The ${name} is signed and put away.`], ['open', `The ${name} has a small cloud on it.`, 'one more line to add']]
    return (i % 2 ? pair : pair.reverse()).map(([kind, text, unfinished], j) => memory(kind + i, text, { minute: i * 2 + j, unfinished }))
  })
  const learner = createLearner({ owner, read: () => rows, mode: 'recommend' })
  const ask = (question, i) => learner.ask({ question, goal: 'resume', items: [{ id: 'done' + i, score: 1 }, { id: 'open' + i, score: 0.95 }] })
  for (const i of [0, 1, 2]) learner.result({ forId: ask(`Pick up the ${names[i]}s again`, i).id, target: 'open' + i })
  assert.deepEqual([ask('Pick up the teacups again', 3).changed, ask('Pick up the teacup again', 3).items[0].id], [true, 'open3'])
  assert.equal(ask('The weather is on my mind', 0).reason, 'not-comparable')
  for (const pair of ['house houses', 'rose roses', 'case cases', 'bus buses', 'box boxes', 'story stories', 'dish dishes', 'bird birds', 'page pages', 'glass glasses']) assert.equal(words(pair).size, 1, pair)
})
