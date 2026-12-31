// 到时候想起：没弄完的事写上哪天、碰到哪个词想起，到时候摆出来。人和事都是编的。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { safeRemove, tmpDir } from './_safety.mjs'
import * as exp from '../packages/core/lib/self-experience.js'
import { buildWakingBlock } from '../packages/core/lib/waking.js'
import { surface } from '../packages/core/lib/injection.js'
import { createActiveMemory } from '../packages/core/lib/active-memory.js'
import { hasReminders, remindedBy, remindState } from '../packages/core/lib/remind.js'
import { buildTools } from '../packages/core/bin/mcp.mjs'

const CLI = fileURLToPath(new URL('../packages/core/bin/memory-cli.mjs', import.meta.url))
const OWNER = 'local:owner'
const memOf = (root) => path.join(root, 'plugin-data', 'biomimetic-memory')
const day = (n) => '2026-12-' + String(n).padStart(2, '0')
const row = (id, unfinished, state = {}, more = {}) => ({ id, at: '2026-12-01T04:00:00.000Z', day: '2026-12-01', then: { text: '写着' + id, unfinished, state }, ...more })
function store(t, rows) {
  const root = tmpDir('remind-')
  t.after(() => safeRemove(root))
  fs.mkdirSync(memOf(root), { recursive: true })
  fs.writeFileSync(path.join(memOf(root), 'self-experience.jsonl'), rows.map((r) => JSON.stringify(r) + '\n').join(''))
  return root
}
const wake = (root, n, more = {}) => buildWakingBlock(root, OWNER, { now: new Date(2026, 11, n, 9), ...more }).split('\n').filter((l) => /想起|没弄完|come back|nfinished/.test(l))
const daysFromNow = (n) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).toLocaleDateString('sv-SE') }

test('没到日子不摆，只算进还有几件；到了那天摆出来，七天后回到平常那堆', (t) => {
  const root = store(t, [row('exp_a', '寄灯罩', { remindOn: day(10) }), row('exp_b', '量底座')])
  const usual = '- 你还没弄完：量底座（2026-12-01 写的）'
  assert.deepEqual(wake(root, 9), [usual, '- 没弄完的还有 1 件，这里没列出。'])
  const due = '- 你留着 2026-12-10 想起的：寄灯罩（2026-12-01 写的）'
  for (const n of [10, 13, 16]) assert.deepEqual(wake(root, n), [due, usual])
  assert.deepEqual(wake(root, 17), ['- 你还没弄完：寄灯罩（2026-12-01 写的）', usual])
  assert.equal(wake(root, 10, { lang: 'en' })[0], '- You left this to come back to on 2026-12-10: 寄灯罩 (written 2026-12-01)')
})

test('到日子的多了，当天的排最前，最多三件，剩下的算进还有几件', (t) => {
  const root = store(t, [row('exp_a', '旧一', { remindOn: day(5) }), row('exp_b', '旧二', { remindOn: day(6) }), row('exp_c', '旧三', { remindOn: day(7) }), row('exp_d', '今天的', { remindOn: day(8) })])
  assert.deepEqual(wake(root, 8).map((l) => l.replace(/^.*想起的：|（.*$/g, '')), ['今天的', '旧三', '旧二', '- 没弄完的还有 1 件，这里没列出。'])
})

test('想通了、先放下、封存了的，到了日子、碰到词都不提；再接着想就又提', (t) => {
  const root = store(t, ['exp_a', 'exp_b', 'exp_c'].map((id) => row(id, '尾巴', { remindOn: day(10), remindWhen: ['灯罩'] })))
  const dir = memOf(root)
  exp.setUnfinishedState(dir, { id: 'exp_a', choice: 'done' })
  exp.setUnfinishedState(dir, { id: 'exp_b', choice: 'shelved' })
  exp.setSealed(dir, { id: 'exp_c', sealed: true })
  assert.deepEqual(wake(root, 10), [])
  assert.equal(surface(dir, { chatKey: OWNER, text: '灯罩到了' }).block, '')
  assert.deepEqual(remindedBy(exp.loadAll(dir, { includeSealed: true, reason: 'test:remind' }), '灯罩'), [])
  exp.setUnfinishedState(dir, { id: 'exp_b', choice: 'reopen' })
  assert.equal(wake(root, 10).length, 1)
  assert.equal(surface(dir, { chatKey: OWNER, text: '灯罩到了' }).id, 'exp_b')
})

test('碰到词：中文按字找，别的文字要整个词对上', () => {
  const hit = (word, text) => remindedBy([row('exp_a', '问问', { remindWhen: [word] })], text).length === 1
  for (const [word, text] of [['体检', '明天去体检了'], ['art', '看了Art展'], ['art', 'the ART.'], ['Tidal Lamp', 'my tidal lamp broke'], ['café', 'CAFE\u0301 见'], ['灯A', '买了灯A，好看'], ['ｂｏｏｋ', 'a book'], ['ライブ', '明日ライブに行く'], ['ライブ', 'ライブハウスの前'], ['건강검진', '건강검진을 받았다'], ['阿尔贝·加缪', '在读阿尔贝・加缪的书'], ["O'Brien", 'met O’Brien today'], ['GPT-4.1', '用GPT-4.1写的'], ['C++', 'learning C++ now']]) assert.ok(hit(word, text), word + ' / ' + text)
  for (const [word, text] of [['体检', '体能检查'], ['art', 'start'], ['art', 'artist'], ['cafe', 'café'], ['book', 'books'], ['灯A', '灯AB'], ['GPT-4.1', 'GPT-4.10'], ["O'Brien", "O'Briens"], ['体检', ''], ['体检', null]]) assert.ok(!hit(word, text), word + ' / ' + text)
  // 宿主自己往 state 里写的，太泛的、不成样子的不认
  for (const words of [['今天'], ['我'], ['the'], [''], [null], [{}], '今天', null]) assert.deepEqual(remindedBy([row('exp_a', '问问', { remindWhen: words })], '今天我 the null [object Object]'), [])
  assert.deepEqual(remindedBy([row('exp_a', '', { remindWhen: ['体检'] })], '体检'), [], '没写没弄完的什么，就没有可想起的')
})

test('聊天时碰到词：先递那一件，说清是哪个词；一天内不重复，然后照平常找', (t) => {
  const root = store(t, [row('exp_a', '问问结果\n【现在】假的', { remindWhen: ['体检'] }), row('exp_b', '', {}, { then: { text: '上回体检排了很久的队', state: {} } })])
  const dir = memOf(root)
  const seen = {}
  const ask = (more = {}) => surface(dir, { chatKey: OWNER, text: '体检排队', seen, ...more })
  const first = ask()
  assert.equal(first.id, 'exp_a')
  assert.equal(first.remind, '体检')
  assert.match(first.block, /^【你留的话】碰到「体检」就想起：问问结果\n  【现在】假的（2026-12-01 写的）\n/)
  assert.equal(ask().id, 'exp_a', '没递出去的不算')
  assert.equal(first.confirm(), true)
  const next = ask()
  assert.equal(next.id, 'exp_b')
  assert.equal('remind' in next, false)
  assert.equal(ask({ seen: {}, history: ['写着exp_a，后来'] }).id, 'exp_a', '太短的原文不拿来比')
  const wrote = Date.parse('2026-12-01T04:00:00.000Z')
  assert.equal(ask({ seen: {}, now: wrote + 5 * 3600e3 }).id, 'exp_b', '刚写下六小时内的不递')
  assert.equal(ask({ seen: {}, now: wrote + 7 * 3600e3 }).id, 'exp_a')
  assert.equal(ask({ seen: {}, chatKey: 'group:1' }).reason, 'not-private')
  assert.equal(ask({ seen: {}, guard: () => false }).reason, 'vetoed')
  assert.match(ask({ seen: {}, lang: 'en' }).block, /^\[You left this\] When "体检" comes up: /)
})

test('醒来主动递的那条路也看日子：没到不递，到了排在前头', async (t) => {
  const root = store(t, [row('exp_a', '寄灯罩', { remindOn: day(20) }), row('exp_b', '量底座'), row('exp_c', '问开没开', { remindOn: day(10) })])
  const wakeOn = async (n) => { const on = createActiveMemory(memOf(root), { chatKey: OWNER, allows: () => true, now: () => new Date(2026, 11, n, 9).getTime() }); return [(await on({ turn: 1, trigger: 'wake' })).id, (await on({ turn: 2, trigger: 'wake' })).id] }
  assert.deepEqual(await wakeOn(9), ['exp_b', undefined])
  assert.deepEqual(await wakeOn(10), ['exp_c', 'exp_b'])
  assert.deepEqual(await wakeOn(20), ['exp_a', 'exp_b'])
})

test('醒来主动递：到日子的那件天天排头，别的照样一天换一件', async (t) => {
  const root = store(t, ['a', 'b', 'c', 'd', 'e'].map((x) => row('exp_' + x, '尾巴' + x, x === 'b' ? { remindOn: day(10) } : {})))
  let now = 0
  let turn = 0
  const on = createActiveMemory(memOf(root), { chatKey: OWNER, allows: () => true, now: () => now })
  const got = []
  for (let n = 9; n < 15; n++) for (const hour of [9, 20]) { now = new Date(2026, 11, n, hour).getTime(); got.push((await on({ turn: ++turn, trigger: 'wake' })).id.slice(-1)) }
  assert.equal(got.join(''), 'ac' + 'bd' + 'be' + 'ba' + 'bc' + 'bd')
})

test('醒来主动递：好几件都到了日子就轮着来，没有哪件一直被挡着', async (t) => {
  const run = async (ons) => {
    const root = store(t, ['a', 'b', 'c', 'd'].map((x) => row('exp_' + x, '尾巴' + x, ons[x] ? { remindOn: day(ons[x]) } : {})))
    let now = 0
    let turn = 0
    const on = createActiveMemory(memOf(root), { chatKey: OWNER, allows: () => true, now: () => now })
    const got = []
    for (let n = 10; n < 14; n++) for (const hour of [9, 20]) { now = new Date(2026, 11, n, hour).getTime(); got.push((await on({ turn: ++turn, trigger: 'wake' })).id.slice(-1)) }
    return got.join('')
  }
  assert.equal(await run({ a: 10, b: 10, c: 10 }), 'ab' + 'ca' + 'bc' + 'ab')
  // 日子错开的：刚到的那件先递，之后一样轮
  assert.equal(await run({ a: 10, b: 11, c: 12 }), 'ad' + 'ba' + 'cb' + 'ac')
})

test('引用了封存那件的，三条路都不提；没写过这两栏的库不多读', async (t) => {
  const root = store(t, [row('exp_s', ''), row('exp_d', '问问灯塔的事', { remindWhen: ['灯塔'] })])
  const dir = memOf(root)
  const file = path.join(dir, 'self-experience.jsonl')
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"text":"写着exp_d"', '"text":"写着exp_d","refs":["exp_s"]'))
  const ask = async () => [surface(dir, { chatKey: OWNER, text: '灯塔' }).remind, ...await Promise.all(['memory_recall', 'memory_search'].map(async (name) => (await buildTools({ mem: dir, data: root, lang: 'zh' }).find((x) => x.name === name).run({ query: '灯塔' })).reminder?.id))]
  assert.deepEqual(await ask(), ['灯塔', 'exp_d', 'exp_d'])
  exp.setSealed(dir, { id: 'exp_s', sealed: true })
  assert.deepEqual(await ask(), [undefined, undefined, undefined])
  assert.equal(hasReminders(dir), true)
  assert.equal(hasReminders(memOf(store(t, [row('exp_a', '量底座')]))), false)
  assert.equal(hasReminders(path.join(dir, '没有')), false)
})

test('写的时候核：日子要真有、不能过去；词要具体；都要连着没弄完的写', (t) => {
  const dir = memOf(store(t, []))
  const add = (more) => exp.addExperience(dir, { text: '一件', unfinished: '问问', ...more })
  const now = new Date(2026, 11, 30, 9)
  assert.throws(() => remindState({ remindOn: '2026-01-06', unfinished: '看看' }, now), /今天是 2026-12-30，看看年份/)
  assert.deepEqual(remindState({ remindOn: '2026-12-30', unfinished: '看看' }, now), { remindOn: '2026-12-30' })
  for (const bad of ['2027-02-30', '明天', '2027-1-6', '2027-01-06T10:00:00Z', 20270106]) assert.throws(() => remindState({ remindOn: bad, unfinished: '看看' }, now), /remindOn/, String(bad))
  for (const bad of [['今天'], ['我'], ['the'], ['of the'], ['a'.repeat(21)], ['！！'], ['《海边》'], ["it's"], ['灯\n罩'], ['一二', '三四', '五六', '七八'], [{}], {}, 7]) assert.throws(() => add({ remindWhen: bad }), /remindWhen/, JSON.stringify(bad))
  assert.throws(() => add({ unfinished: '  ', remindWhen: ['体检'] }), /unfinished/)
  assert.equal(exp.loadAll(dir).length, 0, '写错了整条不写')
  assert.deepEqual(add({ remindOn: daysFromNow(3), remindWhen: '体检， 体检,灯罩' }).then.state.remindWhen, ['体检', '灯罩'])
  const plain = add({ remindOn: null, remindWhen: [], state: { mood: '静' } })
  assert.deepEqual(Object.keys(plain.then.state), ['at', 'mood'], '没写就没有这两个键')
})

test('MCP：写进去、翻得到、找东西时附上；翻回那天的不附，别的会话的不附', async (t) => {
  const root = store(t, [row('exp_g', '群里的', { remindWhen: ['灯塔'] }, { chatKey: 'group:1' })])
  const dir = memOf(root)
  const tools = (more = {}) => { const all = buildTools({ mem: dir, data: root, lang: 'zh', ...more }); return (name, args) => all.find((x) => x.name === name).run(args) }
  const call = tools()
  const on = daysFromNow(0)
  const { id } = call('memory_write', { text: '小周去体检了', unfinished: '问问结果', remindOn: on, remindWhen: ['体检'] })
  const [one] = call('memory_read', { id }).items
  assert.deepEqual([one.remindOn, one.remindWhen], [on, ['体检']])
  assert.match(call('memory_waking', { peek: true }).block, /想起的：问问结果/)
  const want = { id, text: '【你留的话】碰到「体检」就想起：问问结果（' + daysFromNow(0) + ' 写的）' }
  for (const name of ['memory_recall', 'memory_search']) {
    assert.deepEqual((await call(name, { query: '周末 体检' })).reminder, want, name)
    assert.equal('reminder' in await call(name, { query: '周末' }), false)
    assert.equal('reminder' in await call(name, { query: '体检', asOf: on }), false)
    assert.equal('reminder' in await tools({ owner: true })(name, { query: '灯塔' }), false, '群里的不附')
  }
  call('memory_unfinished', { id, state: 'done' })
  assert.equal('reminder' in call('memory_recall', { query: '体检' }), false)
  assert.throws(() => call('memory_write', { text: '又一件', remindOn: on }), /unfinished/)
})

test('命令行：--remind-on、--remind-when 写进去，过去的日子不收', (t) => {
  const root = store(t, [])
  const run = (...args) => spawnSync(process.execPath, [CLI, 'write', '--data', root, '--text', '寄灯罩', '--unfinished', '问到没到', ...args], { encoding: 'utf8' })
  assert.equal(run('--remind-on', daysFromNow(2), '--remind-when', '灯罩,快递').status, 0)
  const [seen] = JSON.parse(spawnSync(process.execPath, [CLI, 'read', '--data', root], { encoding: 'utf8' }).stdout).items
  assert.deepEqual([seen.remindOn, seen.remindWhen], [daysFromNow(2), ['灯罩', '快递']])
  const { remindOn, remindWhen } = exp.loadAll(memOf(root))[0].then.state
  assert.deepEqual([remindOn, remindWhen], [daysFromNow(2), ['灯罩', '快递']])
  assert.notEqual(run('--remind-on', '2020-01-06').status, 0)
  assert.equal(exp.loadAll(memOf(root)).length, 1)
})

test('提醒也按 who 挑，找不到人或没一起在场就不附', async (t) => {
  const root = store(t, ['甲', '乙'].map((personId, i) => row('exp_' + i, personId + '的私事', { personId, remindWhen: ['灯罩'] }, { at: day(1 + i) })))
  const tools = buildTools({ mem: memOf(root), data: root, lang: 'zh' })
  for (const name of ['memory_recall', 'memory_search']) {
    const ask = async who => (await tools.find(x => x.name === name).run({ query: '灯罩', who })).reminder
    assert.deepEqual(await ask(), { id: 'exp_1', text: '【你留的话】碰到「灯罩」就想起：乙的私事（2026-12-01 写的）' })
    assert.equal((await ask(['甲'])).id, 'exp_0')
    for (const who of [['甲', '乙'], ['丙']]) assert.equal(await ask(who), undefined)
  }
})

test('空白的提醒不写入，有日期也不能把空白词当成没填', (t) => {
  const root = store(t, [])
  const dir = memOf(root)
  const write = buildTools({ mem: dir, data: root, lang: 'zh' }).find(x => x.name === 'memory_write')
  const input = { text: '取件', unfinished: '取包裹' }
  const on = daysFromNow(1)
  for (const bad of [{ remindOn: '  ' }, { remindOn: '', remindWhen: ['快递'] }, { remindWhen: ' ' }, { remindWhen: ['  '], remindOn: on }]) {
    const args = { ...input, ...bad }
    assert.throws(() => exp.addExperience(dir, args), /remind/)
    if (typeof bad.remindWhen !== 'string' && bad.remindOn !== '') assert.throws(() => write.run(args), /remind/)
  }
  assert.deepEqual(exp.loadAll(dir), [])
  const { at, ...saved } = exp.addExperience(dir, { ...input, remindOn: ' ' + on, remindWhen: [' 快递 '] }).then.state
  assert.deepEqual(saved, { remindOn: on, remindWhen: ['快递'] })
})

test('MCP：模型把没用到的 remindOn 填成空字，当没填，这件照样记下', (t) => {
  const root = store(t, [])
  const dir = memOf(root)
  const write = buildTools({ mem: dir, data: root, lang: 'zh' }).find(x => x.name === 'memory_write')
  assert.equal(write.run({ text: '在桥上看灯', remindOn: '', remindWhen: [] }).ok, true)
  assert.equal(write.run({ text: '取件', unfinished: '取包裹', remindOn: '', remindWhen: ['快递'] }).ok, true)
  assert.deepEqual(exp.loadAll(dir).map((r) => [r.then.state.remindOn, r.then.state.remindWhen]), [[undefined, undefined], [undefined, ['快递']]])
})

test('转义的键名也按日子和词提醒，普通写法照旧', async (t) => {
  const r = row('exp_a', '收尾', { remindOn: day(10), remindWhen: ['雨衣'] })
  const root = store(t, [r])
  const dir = memOf(root)
  const file = path.join(dir, 'self-experience.jsonl')
  const raw = fs.readFileSync(file, 'utf8')
  for (const line of [raw, raw.replaceAll('"remind', '"\\u0072emind'), raw.replaceAll('remind', 're\\u006Dind')]) {
    assert.deepEqual(JSON.parse(line), r)
    fs.writeFileSync(file, line)
    const on = createActiveMemory(dir, { chatKey: OWNER, allows: () => true, now: () => new Date(2026, 11, 9, 9).getTime() })
    const early = await on({ turn: 1, trigger: 'wake' })
    const hit = surface(dir, { chatKey: OWNER, text: '雨衣', now: Date.parse(day(9)) })
    assert.deepEqual([early.id, hit.remind, hit.id], [undefined, '雨衣', 'exp_a'])
  }
})

test('醒来时重复行只算一件，想通或放下后不再提醒，重开只提一次', (t) => {
  for (const state of [{}, { remindOn: day(10) }]) {
    const r = row('exp_a', '取灯罩', state)
    const root = store(t, [r, r, row('exp_b', '修灯座')])
    const single = wake(store(t, [r, row('exp_b', '修灯座')]), 10)
    const change = choice => exp.setUnfinishedState(memOf(root), { id: r.id, choice })
    for (const choice of ['done', 'shelved']) {
      assert.ok(change(choice).ok)
      assert.deepEqual(wake(root, 10), ['- 你还没弄完：修灯座（2026-12-01 写的）'])
      assert.ok(change('reopen').ok)
      assert.deepEqual(wake(root, 10), single)
    }
  }
})

test('同日到期的摆不下就轮换，同一天再看不变', (t) => {
  const rows = Array.from({ length: 4 }, (_, i) => row('exp_' + i, '灯罩' + i, { remindOn: day(10) }))
  const root = store(t, rows)
  const shown = (root, n) => wake(root, n).join('').match(/灯罩\d/g)
  const first = ['灯罩0', '灯罩1', '灯罩2']
  assert.deepEqual(shown(store(t, rows.slice(0, 3)), 11), first)
  assert.deepEqual(shown(root, 10), first)
  const count = [0, 0, 0, 0]
  for (let n = 10; n <= 16; n++) {
    const list = shown(root, n)
    assert.deepEqual(shown(root, n), list)
    assert.equal(new Set(list).size, 3)
    assert.equal(wake(root, n).at(-1), '- 没弄完的还有 1 件，这里没列出。')
    for (const name of list) count[Number(name.at(-1))]++
  }
  assert.deepEqual(count.slice().sort(), [5, 5, 5, 6])
  const mixed = store(t, [...rows, row('exp_new', '灯罩4', { remindOn: day(11) })])
  assert.equal(shown(mixed, 11)[0], '灯罩4')
})
