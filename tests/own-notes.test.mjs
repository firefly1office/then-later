// 旧格式把后记夹在经历那一行里。写了别条编号的、标了封存的，默认哪个口子都不给，说的得一样。
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as exp from '../packages/core/lib/self-experience.js'
import { searchMemory } from '../packages/core/lib/memory-search.js'
import * as selfMemory from '../packages/core/lib/self-memory.js'
import { buildWakingBlock } from '../packages/core/lib/waking.js'
import { recap } from '../packages/core/lib/recap.js'
import { changedSince } from '../packages/core/lib/changed.js'
import { recallDetail } from '../packages/core/lib/detail-recall.js'
import { buildTools } from '../packages/core/bin/mcp.mjs'

const sqlite = process.getBuiltinModule?.('node:sqlite')
const migrate = (dir) => execFileSync(process.execPath, [fileURLToPath(new URL('../tools/migrate-storage.mjs', import.meta.url)), dir, '--write'], { stdio: 'pipe' })
const HIDDEN = /紫罗兰|老槐树/
const at = '2026-03-01T08:00:00.000Z'

function seed(t) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-own-notes-'))
  t.after(() => fs.rmSync(data, { recursive: true, force: true }))
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  fs.mkdirSync(mem, { recursive: true })
  const rows = [
    { id: 'exp_paper', at, day: '2026-03-01', kind: '小事', then: { text: '纸船小店开张', unfinished: '去纸船小店看看' }, later: [
      { id: 'exp_book', at, day: '2026-03-01', thought: '紫罗兰卡片' },
      { at, day: '2026-03-01', thought: '老槐树书签', sealed: true },
      { id: 'exp_paper', at, day: '2026-03-01', thought: '灯塔停业' },
      { at, day: '2026-03-01', thought: '改走河边' }
    ] },
    { id: 'exp_book', at, day: '2026-03-01', kind: '小事', then: { text: '另一件事' }, sealed: true }
  ]
  fs.writeFileSync(path.join(mem, 'self-experience.jsonl'), rows.map((r) => JSON.stringify(r) + '\n').join(''))
  return { data, mem }
}

async function everyDoor({ data, mem }) {
  const tools = buildTools({ data, mem, lang: 'zh', profile: 'full', owner: true })
  const call = async (name, args) => JSON.stringify(await tools.find((x) => x.name === 'memory_' + name).run(args))
  const listed = []
  for await (const row of exp.iterate(mem)) listed.push(row)
  const now = new Date('2026-03-02T09:00:00+08:00')
  const out = {
    全读: exp.loadAll(mem), 翻回那天: exp.loadAll(mem, { asOf: '2026-03-01T23:00:00Z' }), 点名: exp.currentView(mem, 'exp_paper'), 逐条: listed,
    自述: selfMemory.renderBlock(selfMemory.recall(mem, '纸船小店')), 回顾: recap(mem, { days: 7, now }),
    醒来: buildWakingBlock(data, 'local:owner', { now, strict: true }), 按编号: await call('read', { id: 'exp_paper' }), 按时间: await call('read', {}), 想起: await call('recall', { query: '纸船小店' })
  }
  for (const query of ['纸船小店', '紫罗兰', '老槐树', '灯塔停业']) {
    out['搜' + query] = searchMemory(mem, query, { allows: () => true })
    out['工具搜' + query] = await call('search', { query })
  }
  return out
}

for (const migrated of [false, true]) {
  test('错放的、封存的行内后记，默认各处都不给，自己的那两笔照给：' + (migrated ? '迁过' : '没迁'), { skip: migrated && !sqlite }, async (t) => {
    const f = seed(t)
    if (migrated) migrate(f.mem)
    const doors = await everyDoor(f)
    for (const [name, value] of Object.entries(doors)) assert.doesNotMatch(JSON.stringify(value), HIDDEN, name)
    for (const name of ['全读', '翻回那天', '点名', '逐条', '自述', '按编号', '按时间', '搜灯塔停业']) assert.match(JSON.stringify(doors[name]), /灯塔停业/, name)
    assert.match(JSON.stringify(doors['点名']), /改走河边/, '没写编号的算这一条的')
    const full = exp.loadAll(f.mem, { includeSealed: true, reason: 'test' }).find((r) => r.id === 'exp_paper')
    assert.equal(full.later.length, 4, '全量查看不少一笔')
  })
}

test('迁过的目录边翻边写：追加正文和后记不打断，封存照旧要从头来', { skip: !sqlite }, async (t) => {
  const f = seed(t)
  exp.addExperience(f.mem, { text: '第三件' })
  migrate(f.mem)
  const rows = exp.iterate(f.mem)[Symbol.asyncIterator]()
  const first = (await rows.next()).value
  exp.addExperience(f.mem, { text: '翻到一半又记了一件' })
  exp.reviseExperience(f.mem, { id: first.id, thought: '翻到一半又想了想' })
  assert.equal((await rows.next()).done, false)
  await rows.return?.()

  const again = exp.iterate(f.mem)[Symbol.asyncIterator]()
  const one = (await again.next()).value
  exp.setSealed(f.mem, { id: one.id, sealed: true })
  await assert.rejects(async () => { while (!(await again.next()).done); }, { code: 'MEMORY_CHANGED' })
})

const day = (n) => ({ at: `2026-03-0${n}T04:00:00.000Z`, day: `2026-03-0${n}` })
function store(t, rows, events = {}) {
  const { mem } = seed(t)
  const put = (name, list) => fs.writeFileSync(path.join(mem, name), list.map((r) => JSON.stringify(r) + '\n').join(''))
  put('self-experience.jsonl', rows)
  for (const [name, list] of Object.entries(events)) put(name, list)
  return mem
}

test('「依据后来有更新」数几笔，整读、分页、逐条说的一样，藏着的那笔连日期都不带出来', async (t) => {
  const mem = store(t, [
    { id: 'exp_a', ...day(1), then: { text: '依据纸船' }, later: [{ ...day(3), thought: '改了' }, { ...day(4), thought: '别条的', id: 'exp_x' }, { ...day(5), thought: '封着的', sealed: true }] },
    { id: 'exp_b', ...day(2), then: { text: '引用它', refs: ['exp_a'] } }
  ])
  const listed = []
  for await (const row of exp.iterate(mem)) listed.push(row)
  for (const rows of [exp.loadAll(mem), (await exp.page(mem)).rows, listed]) {
    assert.deepEqual(rows.find((r) => r.id === 'exp_b').refsInfo[0].laterSince, { count: 1, ...day(3) })
  }
})

test('事件日志里标了封存的备注和后记，默认也不给', (t) => {
  const mem = store(t, [{ id: 'exp_a', ...day(1), then: { text: '画船计划', unfinished: '交画稿' }, later: [] }], {
    'later-events.jsonl': [{ id: 'exp_a', ...day(3), thought: '封着的黄帆', reason: '', sealed: true }],
    'unfinished-events.jsonl': [{ id: 'exp_a', ...day(4), choice: 'done', note: '封着的绿帆', sealed: true }]
  })
  const seen = JSON.stringify([exp.loadAll(mem), exp.currentView(mem, 'exp_a')]) + selfMemory.renderBlock(selfMemory.recall(mem, ''))
  assert.doesNotMatch(seen, /封着的/)
})

test('同一编号记了两行、各有旧编号：按人翻时后记不少', (t) => {
  const mem = store(t, [
    { id: 'exp_a', formerId: 'old_1', ...day(1), then: { text: '头一行', state: { personId: '松' } }, later: [{ ...day(3), thought: '行内那笔', id: 'old_2' }] },
    { id: 'exp_a', formerId: 'old_2', ...day(1), then: { text: '第二行', state: { personId: '松' } }, later: [] }
  ], { 'later-events.jsonl': [{ id: 'old_2', ...day(4), thought: '旧号那笔', reason: '' }] })
  const notes = (opts) => exp.readTimeline(mem, opts).rows.flatMap((r) => r.later.map((l) => l.thought))
  assert.deepEqual(notes({}), ['行内那笔', '旧号那笔'])
  assert.deepEqual(notes({ personId: '松' }), notes({}))
})

test('时区写法不一样，谁先谁后按时刻算，别按字面排', (t) => {
  const mem = store(t, [{ id: 'exp_a', ...day(1), then: { text: '白帆航程', unfinished: '等开船' }, later: [] }], {
    'later-events.jsonl': [
      { id: 'exp_a', at: '2026-03-03T09:00:00+08:00', day: '2026-03-03', thought: '照常出发', reason: '' },
      { id: 'exp_a', at: '2026-03-03T02:00:00Z', day: '2026-03-03', thought: '已经取消', reason: '' }
    ]
  })
  assert.deepEqual(exp.currentView(mem, 'exp_a').later.map((l) => l.thought), ['照常出发', '已经取消'])
  assert.match(exp.renderTwoPart(exp.currentView(mem, 'exp_a')), /后来你想过：已经取消/)
})

test('最近一笔只写了感受，前一笔「取消了」哪个口都还说；时间写坏的一笔，不搅乱别的先后', (t) => {
  const row = (id, text, later) => ({ id, ...day(1), then: { text }, later })
  const mem = store(t, [
    row('exp_a', '白帆航程', [{ at: '2026-03-03T03:00:00Z', thought: '', feeling: ['松了口气'] }, { at: '2026-03-03T09:00:00+08:00', thought: '已经取消' }]),
    row('exp_b', '灯塔参观', [{ at: '2026-03-03T02:00:00Z', thought: '改到周五' }, { at: '2026-03-03T04:坏', thought: '待定' }, { at: '2026-03-03T09:00:00+08:00', thought: '照常出发' }])
  ])
  assert.equal(changedSince(mem, { days: 99999 }).find((x) => x.id === 'exp_a').now, '已经取消')
  assert.equal(recallDetail(mem, '白帆航程').candidates[0].evidence.at(-1).text, '已经取消')
  assert.deepEqual(exp.currentView(mem, 'exp_b').later.map((l) => l.thought), ['照常出发', '改到周五', '待定'])
  // 卡片说了还有几次没列出，末句就不能说「全部」
  const card = exp.renderTwoPart(exp.currentView(mem, 'exp_b'))
  assert.match(card, /这里没列出的 2 次/)
  assert.match(card, /\n没列出的那几次还留着；没写下的，我不记得。$/)
  assert.doesNotMatch(card, /全部/)
})

test('只写了日子的按那天排；时间写坏的一笔挡不住别的，也不冒充日子', (t) => {
  const row = (id, text, later) => ({ id, ...day(1), then: { text }, later })
  const mem = store(t, [
    row('exp_a', '灯会', [{ at: '2026-03-12T10:00:00+08:00', day: '2026-03-12', thought: '已经取消' }, { day: '2026-03-09', thought: '照常出发' }]),
    row('exp_b', '渡轮', [{ at: '2026-03-12T10:00:00+08:00', day: '2026-03-12', thought: '照常出发' }, { day: '2026-03-13', thought: '已经取消' }]),
    row('exp_c', '风铃', [{ at: { toString: '不详' }, thought: '挂在檐下' }]),
    row('exp_d', '陶罐', [{ at: '坏时间', thought: '裂了一道' }]),
    // 同一天里只写了日子的，跟在前一笔后面，不挪到那天零点
    row('exp_e', '纸船', [{ at: '2026-03-12T10:00:00+08:00', day: '2026-03-12', thought: '约好了' }, { at: '坏时间', day: '2026-03-12', thought: '取消了' }, { day: '2026-03-12', thought: '取消得很干脆' }]),
    row('exp_f', '纸灯', [{ at: '2026-03-12T10:00:00+08:00', thought: '约好了' }, { day: '2026-03-12', thought: '取消了' }])
  ])
  assert.equal(exp.loadAll(mem).length, 6)
  assert.deepEqual(exp.currentView(mem, 'exp_e').later.map((l) => l.thought), ['约好了', '取消了', '取消得很干脆'])
  assert.deepEqual(exp.currentView(mem, 'exp_f').later.map((l) => l.thought), ['约好了', '取消了'])
  for (const id of ['exp_a', 'exp_b']) assert.match(exp.renderTwoPart(exp.currentView(mem, id)), /后来你想过：已经取消/)
  for (const query of ['灯会', '渡轮']) {
    const items = selfMemory.recall(mem, query)
    for (let maxChars = 1; maxChars <= 200; maxChars++) {
      const block = selfMemory.renderBlock(items, { maxChars })
      assert.ok(!block.includes('照常') || block.includes('取消'), query + maxChars + '：' + block)
    }
  }
  assert.equal('day' in recallDetail(mem, '陶罐').candidates[0].evidence.at(-1), false)
})

test('只有一笔、只写了感受：那笔已经说全了，不再说还有没列出的', (t) => {
  const mem = store(t, [{ id: 'exp_a', ...day(1), then: { text: '河口' }, later: [{ ...day(3), thought: '', feeling: ['松了口气'] }] }])
  const card = exp.renderTwoPart(exp.currentView(mem, 'exp_a'))
  assert.match(card, /松了口气/)
  assert.doesNotMatch(card, /没列出/)
  assert.match(card, /以上是这条写下的全部/)
})

test('全量读出来的条目交给默认渲染，封着的那笔后记不写出来；说明要看才写', (t) => {
  const mem = store(t, [{ id: 'exp_a', ...day(1), then: { text: '河口' }, later: [{ ...day(3), thought: '照常' }, { ...day(4), thought: '封着的', sealed: true }] }])
  const [row] = exp.loadAll(mem, { includeSealed: true, reason: 'test' })
  assert.match(exp.renderTwoPart(row), /照常/)
  assert.doesNotMatch(exp.renderTwoPart(row), /封着的/)
  assert.match(exp.renderTwoPart(row, { includeSealed: true, reason: 'test' }), /封着的/)
  const [hit] = exp.recall(mem, '封着的', { includeSealed: true, reason: 'test' })
  assert.doesNotMatch(exp.renderTwoPart(hit), /封着的/, '靠封着的那笔想起的，也不写出来')
})

test('靠后来写下的感受想起的，那一行写出是哪种感受', (t) => {
  const mem = store(t, [{ id: 'exp_a', ...day(1), then: { text: '河口' }, later: [{ ...day(3), thought: '', feeling: ['怅然若失'] }, { ...day(4), thought: '', feeling: ['心满意足'] }] }])
  const [hit] = exp.recall(mem, '怅然若失')
  assert.match(exp.renderTwoPart(hit), /因为后来写过：怅然若失/)
  const twin = store(t, [{ id: 'exp_a', ...day(1), then: { text: '河口' }, later: ['怅然若失', '心满意足'].map((feeling) => ({ ...day(3), thought: '计划不变', feeling: [feeling] })) }])
  assert.match(exp.renderTwoPart(exp.recall(twin, '怅然若失')[0]), /因为后来写过：计划不变/, '同一刻同一句、感受不同，是两笔')
})
