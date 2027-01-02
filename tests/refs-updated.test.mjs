// 依据后来有更新：一条回想写下之后，它引用的那件又添了后记，读的时候要看得出来。
// 只报事实，不改正文；看不见的、那天之后的，一点痕迹都不留。数据全是虚构的。
process.env.TZ = 'UTC' // 搜索按本机时间说日子，这里的期望值都写在世界时
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { copyTree } from '../tools/lib/copy-tree.mjs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { safeRemove, tmpDir } from './_safety.mjs'
import * as exp from '../packages/core/lib/self-experience.js'
import { renderBook } from '../packages/core/lib/book.js'
import { dropMarked } from '../packages/core/lib/visibility.js'
import { searchMemory } from '../packages/core/lib/memory-search.js'
import { renderHitsForContext } from '../packages/core/lib/context-budget.js'
import { notesSince, sourceGraph, updatedThrough, THROUGH_LIMITS } from '../packages/core/lib/refs-updated.js'
import { buildWakingBlock } from '../packages/core/lib/waking.js'
import { recap, renderRecap } from '../packages/core/lib/recap.js'
import { createActiveMemory } from '../packages/core/lib/active-memory.js'
import { recallDetail } from '../packages/core/lib/detail-recall.js'
import * as memory from '../packages/core/lib/self-memory.js'
import { buildTools } from '../packages/core/bin/mcp.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const at = (day, hour = 10) => `2026-11-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`
const rec = (id, text, when, { refs, later = [], ...then } = {}) => ({
  id, at: when, day: when.slice(0, 10), author: 'self', source: 'own-time', kind: '其它', weight: 'normal',
  then: { text, scene: '', feeling: [], thought: '', unfinished: '', quote: null, state: null, ...(refs ? { refs } : {}), ...then },
  later, status: 'kept'
})
const note = (id, when, thought, more = {}) => ({ id, at: when, day: when.slice(0, 10), thought, reason: '', ...more })
const put = (dir, name, rows) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), rows.map((r) => JSON.stringify(r)).join('\n') + '\n') }
const FULL = { includeSealed: true, reason: 'test:refs-updated' }
const collect = async (it) => { const out = []; for await (const row of it) out.push(row); return out }

// 第 1 天约好去灯塔；第 2 天据此空出周五；第 3、4 天回头看第 1 天那件
function store(t, { records, notes, seals } = {}) {
  const dir = tmpDir('whale-refs-updated-')
  t.after(() => safeRemove(dir))
  put(dir, 'self-experience.jsonl', records || [
    rec('exp_src', '他说周五一起去看灯塔', at(1), { thought: '他答应了' }),
    rec('exp_cite', '我把周五空出来，准备去灯塔', at(2), { thought: '因为他答应了', refs: ['exp_src'] }),
    rec('exp_plain', '灯塔的门票要提前买', at(2, 12))
  ])
  put(dir, 'later-events.jsonl', notes || [
    note('exp_src', at(1, 12), '有点期待'),
    note('exp_src', at(3), '是我听错了，他说的是下周五'),
    note('exp_src', at(4), '下周五也行')
  ])
  if (seals) put(dir, 'seal-events.jsonl', seals)
  return dir
}
const search = (dir, opts = {}) => searchMemory(dir, '周五灯塔', { allows: () => true, ...opts })
const recordOf = (res, id) => res.items.flatMap((item) => item.records).find((r) => r.id === id)
const MARK = /依据后来有更新|What it was based on has newer notes/

test('写下之后才添的后记算进去，写下之前就有的不算；正文和引用一个字不变', (t) => {
  const dir = store(t)
  const row = exp.currentView(dir, 'exp_cite')
  assert.deepEqual(row.refsInfo, [{ id: 'exp_src', day: '2026-11-01', text: '他说周五一起去看灯塔', laterSince: { count: 2, at: at(4), day: '2026-11-04' } }])
  assert.deepEqual(row.then.refs, ['exp_src'])
  assert.equal(row.then.thought, '因为他答应了')
  const text = exp.renderTwoPart(row)
  assert.match(text, /\n- 依据后来有更新：2026-11-01「他说周五一起去看灯塔」，在这条写下之后又添了 2 条后记（最近一条 2026-11-04）\n/)
  assert.ok(text.indexOf('【现在】') < text.indexOf('依据后来有更新'), '写在「现在」那段，不混进「当时」')
  assert.match(exp.renderTwoPart(row, { lang: 'en' }), /\n- What it was based on has newer notes: .* got 2 later notes after this was written \(latest 2026-11-04\)\n/)
  assert.match(renderBook(dir), /\n- 依据后来有更新：2026-11-01「他说周五一起去看灯塔」，在这条写下之后又添了 2 条后记（最近一条 2026-11-04）\n/)
})

test('没有新后记的、没引用谁的、被引用的那条自己，都不带', (t) => {
  const dir = store(t, { notes: [note('exp_src', at(1, 12), '有点期待'), note('exp_src', at(2), '跟写下同一刻'), note('exp_cite', at(5), '自己后来想的')] })
  for (const row of exp.loadAll(dir)) {
    assert.doesNotMatch(JSON.stringify(row), /laterSince/)
    assert.doesNotMatch(exp.renderTwoPart(row), MARK)
  }
  assert.doesNotMatch(renderBook(dir), MARK)
  assert.doesNotMatch(JSON.stringify(search(dir)), /refsUpdated|依据后来有更新/)
  const other = store(t)
  assert.doesNotMatch(JSON.stringify(exp.currentView(other, 'exp_src')), /laterSince/, 'citedBy 那一头不带')
})

test('翻回那天：那之后才添的后记不算', (t) => {
  const dir = store(t)
  assert.equal(exp.currentView(dir, 'exp_cite', { asOf: at(2, 20) }).refsInfo[0].laterSince, undefined)
  assert.deepEqual(exp.currentView(dir, 'exp_cite', { asOf: at(3, 20) }).refsInfo[0].laterSince, { count: 1, at: at(3), day: '2026-11-03' })
  assert.doesNotMatch(renderBook(dir, { asOf: at(2, 20) }), MARK)
  assert.doesNotMatch(search(dir, { asOf: at(2, 20) }).text, MARK)
  assert.match(search(dir, { asOf: at(3, 20) }).text, /添了 1 条后记/)
})

test('被引用的那件封存了：不露它后来有没有更新', (t) => {
  const dir = store(t, { seals: [{ id: 'exp_src', at: at(5), day: '2026-11-05', action: 'seal', note: '' }] })
  for (const row of [exp.currentView(dir, 'exp_cite'), exp.currentView(dir, 'exp_cite', FULL)]) {
    assert.doesNotMatch(JSON.stringify(row), /laterSince/)
    assert.doesNotMatch(exp.renderTwoPart(row, { includeSealed: true }), MARK)
  }
  assert.doesNotMatch(renderBook(dir), MARK)
  assert.doesNotMatch(renderBook(dir, FULL), MARK)
  const res = search(dir)
  assert.equal(recordOf(res, 'exp_cite'), undefined)
  assert.doesNotMatch(JSON.stringify(res), /exp_src|refsUpdated/)
})

test('memory_search：文字和结构里都有，中英文都有；宿主不放行来源时，引用它的那条也不出现', (t) => {
  const dir = store(t)
  const zh = search(dir)
  assert.deepEqual(recordOf(zh, 'exp_cite').refsUpdated, [{ id: 'exp_src', count: 2, latest: at(4) }])
  assert.equal(recordOf(zh, 'exp_src').refsUpdated, undefined)
  assert.equal('refsUpdated' in recordOf(zh, 'exp_plain'), false)
  assert.match(zh.text, /\n  依据后来有更新：exp_src 在这条写下之后又添了 2 条后记（最近一条 2026-11-04 10:00 UTC）/)
  assert.match(search(dir, { lang: 'en' }).text, /\n  What it was based on has newer notes: exp_src got 2 later notes after this was written \(latest 2026-11-04 10:00 UTC\)/)
  const blocked = search(dir, { allows: (row) => row.id !== 'exp_src' })
  assert.doesNotMatch(JSON.stringify(blocked), /exp_src|refsUpdated/)
})

test('memory_search：交不出去的后记（只有想象）不数进去，不让人去找一条看不到的后记', (t) => {
  const only = store(t, { notes: [note('exp_src', at(3), '（想象）他其实在灯塔等我')] })
  assert.doesNotMatch(JSON.stringify(search(only)), /refsUpdated|依据后来有更新/)
  const mixed = store(t, { notes: [note('exp_src', at(3), '是我听错了'), note('exp_src', at(4), '（想象）他其实在灯塔等我')] })
  assert.deepEqual(recordOf(search(mixed), 'exp_cite').refsUpdated, [{ id: 'exp_src', count: 1, latest: at(3) }])
})

test('memory_search：这一行只用剩下的字数，不挤掉原文，不影响名次和分数；附在组后面的记录也带', (t) => {
  const long = '灯塔周五' + '很长的一段话。'.repeat(60)
  const dir = store(t, { records: [
    rec('exp_src', '他说周五一起去看灯塔', at(1)),
    ...Array.from({ length: 12 }, (_, i) => rec('exp_c' + i, long + i, at(2, i + 1), { refs: ['exp_src'] }))
  ] })
  const bare = store(t, { records: fs.readFileSync(path.join(dir, 'self-experience.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)), notes: [note('exp_src', at(1, 12), '有点期待'), note('exp_src', at(1, 13), '是我听错了，他说的是下周五'), note('exp_src', at(1, 14), '下周五也行')] })
  let marked = 0
  let left = 0
  const originals = (res) => res.items.map(({ records, omitted }) => [records.map((r) => [r.id, r.fields.filter((f) => !f.kind.startsWith('later')), r.truncated]), omitted])
  for (let maxChars = 2000; maxChars < 7000; maxChars += 37) for (const lang of ['zh', 'en']) {
    const res = search(dir, { maxChars, lang })
    assert.ok([...res.text].length <= maxChars, `${lang} ${maxChars}`)
    if (MARK.test(res.text)) marked++
    if (res.items.some((item) => item.records.some((r) => r.refsUpdated)) && !MARK.test(res.text)) left++
    assert.deepEqual(originals(res), originals(search(bare, { maxChars, lang })), `${lang} ${maxChars} 原文一条不少`)
  }
  assert.ok(marked > 200)
  assert.ok(left > 0, '放不下的时候，结构里还有')
  const shape = (res) => res.items.map(({ rank, score }) => [rank, score])
  assert.deepEqual(shape(search(dir, { maxChars: null })), shape(search(bare, { maxChars: null })))
  const linked = searchMemory(store(t, { records: [
    rec('exp_src', '他说周五一起去看灯塔', at(1)),
    rec('exp_cite', '于是把安排空了出来', at(2), { refs: ['exp_src'] })
  ] }), '周五灯塔', { allows: () => true })
  assert.deepEqual(linked.items[0].after[0].refsUpdated, [{ id: 'exp_src', count: 2, latest: at(4) }])
})

test('renderHitsForContext：提示只用剩下的字数，节选不缩短、后面的记录不少', (t) => {
  const dir = store(t, { records: [
    rec('exp_src', '他说周五一起去看灯塔', at(1)),
    ...[2, 3].map((d) => rec('exp_c' + d, '灯塔周五' + '很长的一段话。'.repeat(40), at(2, d), { refs: ['exp_src'] }))
  ] })
  const hits = exp.loadAll(dir).filter((r) => r.id !== 'exp_src')
  const bare = hits.map((r) => ({ ...r, refsInfo: r.refsInfo.map(({ laterSince, ...p }) => p) }))
  const counts = new Set()
  for (let budgetChars = 200; budgetChars < 1300; budgetChars += 13) {
    const opts = { query: '周五灯塔', budgetChars, excerptChars: 300 }
    const got = renderHitsForContext(hits, opts)
    const want = renderHitsForContext(bare, opts)
    assert.ok(got.text.length <= budgetChars)
    assert.equal(got.text.replace(/\n- 依据后来有更新：[^\n]*/g, ''), want.text)
    assert.deepEqual([got.included, got.omitted], [want.included, want.omitted])
    counts.add((got.text.match(/依据后来有更新/g) || []).length)
  }
  assert.deepEqual([...counts].sort(), [0, 1, 2])
})

test('几条读路径逐字段相同：loadAll / iterate / page，行内后记、旧格式、重复 id、引用自己都在内', async (t) => {
  const dir = store(t, { records: [
    { at: '2026-11-01T08:00:00.000Z', text: '旧格式的一行（没有 id）', thought: '' },
    rec('exp_src', '他说周五一起去看灯塔', at(1), { later: [{ at: at(5), thought: '行内的后记，没写 day' }] }),
    rec('exp_cite', '我把周五空出来', at(2), { refs: ['exp_src', 'exp_gone', 'exp_legacy_202611010800'] }),
    rec('exp_cite', '同一个 id 又写了一遍', at(3, 12), { refs: ['exp_src'] }),
    rec('exp_self', '引用了自己', at(2), { refs: ['exp_self'], later: [{ at: at(6), thought: '后来' }] }),
    { ...rec('exp_noat', '没有时间', at(2), { refs: ['exp_src'] }), at: '' }
  ] })
  const legacy = exp.loadAll(dir).find((r) => r.legacy)
  fs.appendFileSync(path.join(dir, 'later-events.jsonl'), JSON.stringify(note(legacy.id, at(7), '旧的那条也有后记')) + '\n' + JSON.stringify(note('exp_legacy_202611010800', at(8), '按旧编号记的后记')) + '\n')
  for (const view of [{}, FULL, { asOf: at(3, 20) }, { asOf: at(3, 20), ...FULL }]) {
    const all = exp.loadAll(dir, view)
    assert.deepEqual(await collect(exp.iterate(dir, view)), all)
    const paged = []
    for (let after = null; ;) { const p = await exp.page(dir, { limit: 2, after, ...view }); paged.push(...p.rows); if (!p.hasMore) break; after = p.next }
    assert.deepEqual(paged, all)
  }
  const [first, second] = exp.loadAll(dir).filter((r) => r.id === 'exp_cite')
  assert.deepEqual(first.refsInfo.map((p) => p.laterSince?.count), [3, undefined, 2])
  assert.deepEqual(first.refsInfo[0].laterSince, { count: 3, at: at(5), day: '2026-11-05' })
  assert.equal(second.refsInfo[0].laterSince.count, 2, '按各自写下的时间数')
  assert.equal(exp.currentView(dir, 'exp_self').refsInfo[0].laterSince, undefined)
  assert.equal(exp.currentView(dir, 'exp_noat').refsInfo[0].laterSince, undefined)
})

test('时间按真实先后比，不按字面；时间相同取靠后的；读不出时间的不算', () => {
  const notes = [{ at: '2026-11-02T09:30:00+08:00' }, { at: '2026-11-02T03:00:00Z', n: 1 }, { at: '2026-11-02T03:00:00Z', n: 2 }, { at: '昨天' }, null, {}]
  assert.deepEqual(notesSince(notes, '2026-11-02T02:00:00Z'), { count: 2, last: notes[2] })
  assert.equal(notesSince(notes, '2026-11-02T03:00:00Z'), null)
  assert.equal(notesSince(notes, '不知道'), null)
  assert.equal(notesSince(undefined, at(1)), null)
})

test('命令行和 MCP 的 read：不点名也看得到 refsUpdated，没有更新的不带这个键', (t) => {
  const data = tmpDir('whale-refs-cli-')
  t.after(() => safeRemove(data))
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  fs.mkdirSync(path.dirname(mem), { recursive: true })
  copyTree(store(t), mem)
  const want = [{ id: 'exp_src', count: 2, latest: at(4) }]
  const check = (items, name) => {
    assert.deepEqual(items.find((r) => r.id === 'exp_cite').refsUpdated, want, name)
    assert.equal('refsUpdated' in items.find((r) => r.id === 'exp_plain'), false, name)
  }
  for (const script of ['packages/core/bin/memory-cli.mjs', 'examples/dsh-plugin/dsh-whale-memory/skills/whale-memory/scripts/memory-cli.mjs']) {
    const res = spawnSync(process.execPath, [path.join(root, script), 'read', '--data', data], { encoding: 'utf8' })
    check(JSON.parse(res.stdout).items, script)
  }
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'memory_read', arguments: {} } }
  const res = spawnSync(process.execPath, [path.join(root, 'packages/core/bin/mcp.mjs'), '--data', data], { encoding: 'utf8', input: JSON.stringify(call) + '\n' })
  const line = res.stdout.trim().split('\n').map((l) => JSON.parse(l)).find((m) => m.id === 1)
  check(JSON.parse(line.result.content[0].text).items, 'mcp')
})

// ── 隔着别的依据引用到的 ──
// 旧谱（第 1 天）→ 理由（第 2 天，引用旧谱）→ 计划（第 3 天，只引用理由）；第 5 天看清旧谱记错了
const CHAIN = [
  rec('exp_score', '旧谱上写着那年春天首演', at(1)),
  rec('exp_why', '那天去海边大概是为了听首演', at(2), { refs: ['exp_score'] }),
  rec('exp_plan', '首演纪念册里写下这次远行', at(3), { refs: ['exp_why'] })
]
const FIXED = note('exp_score', at(5), '首演是在第二年')
const chain = (t, more = {}) => store(t, { records: CHAIN, notes: [FIXED], ...more })
const find = (dir, query, opts = {}) => searchMemory(dir, query, { allows: () => true, ...opts })
const THROUGH = { id: 'exp_score', day: '2026-11-01', text: '旧谱上写着那年春天首演', laterSince: { count: 1, at: at(5), day: '2026-11-05' }, through: ['exp_why'] }

test('依据的依据改了：隔一层的那条也看得出来，并写明隔着哪一条；直接引用的那条没动，不说它动了', (t) => {
  const dir = chain(t)
  const plan = exp.currentView(dir, 'exp_plan')
  assert.deepEqual(plan.refsThrough, [THROUGH])
  assert.equal(plan.refsInfo[0].laterSince, undefined)
  assert.deepEqual(plan.then.refs, ['exp_why'])
  assert.equal('refsThrough' in exp.currentView(dir, 'exp_why'), false, '直接引用的走原来那一栏，不报两遍')
  assert.equal('refsThrough' in exp.currentView(dir, 'exp_score'), false)
  assert.match(exp.renderTwoPart(plan), /\n- 依据后来有更新：2026-11-01「旧谱上写着那年春天首演」（隔着2026-11-02「那天去海边大概是为了听首演」引用到的），在这条写下之后又添了 1 条后记（最近一条 2026-11-05）/)
  assert.match(exp.renderTwoPart(plan, { lang: 'en' }), /\n- What it was based on has newer notes: .*\(reached through .*\) got 1 later note after this was written \(latest 2026-11-05\)/)
  assert.equal((renderBook(dir).match(/隔着/g) || []).length, 1)
  const res = find(dir, '纪念册 远行')
  assert.deepEqual(recordOf(res, 'exp_plan').refsUpdated, [{ id: 'exp_score', count: 1, latest: at(5), through: ['exp_why'] }])
  assert.match(res.text, /\n  依据后来有更新：exp_score（隔着 exp_why 引用到的）在这条写下之后又添了 1 条后记/)
  assert.match(find(dir, '纪念册 远行', { lang: 'en' }).text, /exp_score \(reached through exp_why\) got 1 later note after/)
})

test('中间那条回头看过了：只报它，不再往后数；改了以后才写的不报', (t) => {
  const looked = exp.currentView(chain(t, { notes: [FIXED, note('exp_why', at(6), '不是为了首演，是想看海')] }), 'exp_plan')
  assert.equal(looked.refsInfo[0].laterSince.count, 1)
  assert.equal('refsThrough' in looked, false)
  const after = chain(t, { records: [...CHAIN, rec('exp_new', '看清以后重新写的打算', at(6), { refs: ['exp_why'] })] })
  assert.equal('refsThrough' in exp.currentView(after, 'exp_new'), false)
})

test('隔着引用到的：翻回那天、封存、不放行，都不留痕迹', (t) => {
  const dir = chain(t)
  assert.equal('refsThrough' in exp.currentView(dir, 'exp_plan', { asOf: at(4) }), false)
  assert.deepEqual(exp.currentView(dir, 'exp_plan', { asOf: at(5, 20) }).refsThrough, [THROUGH])
  for (const id of ['exp_score', 'exp_why']) {
    const sealed = chain(t, { seals: [{ id, at: at(6), day: '2026-11-06', action: 'seal', note: '' }] })
    // 翻回封存以前的那天，封存仍按现在算
    for (const opts of [{}, { asOf: at(5, 20) }]) {
      const row = exp.currentView(sealed, 'exp_plan', opts)
      assert.equal('refsThrough' in row, false, id)
      assert.doesNotMatch(exp.renderTwoPart(row), MARK)
      assert.doesNotMatch(renderBook(sealed, opts), /隔着/)
      assert.doesNotMatch(JSON.stringify(find(sealed, '纪念册 远行', opts)), new RegExp(id))
    }
    assert.equal('refsThrough' in exp.currentView(sealed, 'exp_plan', FULL), false, '全量视图也停在封存的那条')
    // 手里拿的是封存以前读出来的旧快照，路上或尽头那条现在封存了，一样剥掉
    const old = exp.currentView(dir, 'exp_plan')
    assert.equal('refsThrough' in dropMarked([old], { also: [{ ...exp.currentView(dir, id), sealed: { at: at(6), day: '2026-11-06', note: '' } }] })[0], false, id)
    assert.deepEqual(dropMarked([old], { also: [{ ...exp.currentView(dir, 'exp_plan'), id: 'exp_else', sealed: { at: at(6) } }] })[0].refsThrough, [THROUGH], '不相干的封存不碰它')
    assert.doesNotMatch(JSON.stringify(find(dir, '纪念册 远行', { allows: (row) => row.id !== id })), new RegExp(id))
  }
})

test('隔着引用到的：几条读路径一样，命令行和 MCP 也有，按字数装时最后才加', async (t) => {
  const dir = chain(t)
  for (const view of [{}, FULL, { asOf: at(5, 20) }, { asOf: at(4) }]) {
    const all = exp.loadAll(dir, view)
    assert.deepEqual(await collect(exp.iterate(dir, view)), all)
    assert.deepEqual((await exp.page(dir, { limit: 9, ...view })).rows, all)
  }
  const plan = exp.currentView(dir, 'exp_plan')
  const { refsThrough, ...bare } = plan
  for (let budgetChars = 100; budgetChars < 500; budgetChars += 7) {
    const opts = { query: '纪念册', budgetChars, excerptChars: 200 }
    assert.equal(renderHitsForContext([plan], opts).text.replace(/\n- 依据后来有更新：[^\n]*/g, ''), renderHitsForContext([bare], opts).text)
  }
  const data = tmpDir('whale-refs-through-')
  t.after(() => safeRemove(data))
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  fs.mkdirSync(path.dirname(mem), { recursive: true })
  copyTree(dir, mem)
  const want = [{ id: 'exp_score', count: 1, latest: at(5), through: ['exp_why'] }]
  const cli = spawnSync(process.execPath, [path.join(root, 'packages/core/bin/memory-cli.mjs'), 'read', '--data', data], { encoding: 'utf8' })
  assert.deepEqual(JSON.parse(cli.stdout).items.find((r) => r.id === 'exp_plan').refsUpdated, want)
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'memory_read', arguments: {} } }
  const mcp = spawnSync(process.execPath, [path.join(root, 'packages/core/bin/mcp.mjs'), '--data', data], { encoding: 'utf8', input: JSON.stringify(call) + '\n' })
  const line = mcp.stdout.trim().split('\n').map((l) => JSON.parse(l)).find((m) => m.id === 1)
  assert.deepEqual(JSON.parse(line.result.content[0].text).items.find((r) => r.id === 'exp_plan').refsUpdated, want)
})

test('memory_search 的直接依据只算直接引用的：隔着的不算进 newerNotes，也不算 newer', (t) => {
  const basis = find(chain(t), '纪念册 远行', { limit: 1, basisChars: 2000 }).basis
  assert.deepEqual(basis.edges.filter((e) => e.from === 'exp_plan'), [{ from: 'exp_plan', to: 'exp_why', newerNotes: 0 }])
  const short = (query, notes) => find(chain(t, { notes }), query, { limit: 1, basisChars: 128 }).basis
  assert.deepEqual(short('纪念册 远行', [FIXED]), { scope: 'direct', delivery: 'partial', reason: 'budget' })
  assert.equal(short('纪念册 远行', [note('exp_why', at(5), '想看海')]).newer, true, '直接引用的动了才算')
})

test('往回找有封顶：绕圈的停得下来，太深的不追，近的先报', () => {
  const graph = (edges, noted) => sourceGraph(Object.keys(edges), (id) => id in edges ? { key: id, id, refs: edges[id], notes: () => noted.includes(id) ? [{ at: at(9) }] : [] } : null)
  const go = (edges, noted, refs = ['a']) => updatedThrough('me', refs, at(2), graph({ me: refs, ...edges }, noted)).map((x) => [x.node.id, x.through])
  assert.deepEqual(go({ me: ['a'], a: ['b'], b: ['a', 'me'] }, []), [])
  assert.deepEqual(go({ me: ['a'], a: ['b'], b: ['me'] }, ['me']), [], '绕回自己不算')
  assert.deepEqual(go({ a: ['b'], b: ['c'], c: [] }, ['b', 'c']), [['b', ['a']]], '近的动了就报近的')
  assert.deepEqual(go({ a: ['x', 'c'], b: ['c'], c: [] }, ['c'], ['a', 'b']), [['c', ['a']]], '两条路到同一件，只报一次；断掉的引用跳过')
  const line = Object.fromEntries(Array.from({ length: 9 }, (_, i) => ['n' + i, ['n' + (i + 1)]])); line.n9 = []
  assert.deepEqual(go(line, ['n' + THROUGH_LIMITS.layers], ['n0']), [['n4', ['n0', 'n1', 'n2', 'n3']]])
  assert.deepEqual(go(line, ['n' + (THROUGH_LIMITS.layers + 1)], ['n0']), [])
  const wide = { a: Array.from({ length: 200 }, (_, i) => 'w' + i) }
  for (const id of wide.a) wide[id] = []
  assert.equal(go(wide, wide.a).length, THROUGH_LIMITS.found)
  assert.deepEqual(go(wide, ['w' + THROUGH_LIMITS.visits]), [])
  // 先认出够得着的再去走，跟每条都老实走一遍，结果得一样。图是乱连的，有圈、有断的、有看不见的
  let seed = 7
  const dice = (n) => (seed = (seed * 48271) % 2147483647) % n
  let hits = 0
  for (let round = 0; round < 400; round++) {
    const size = 4 + dice(14)
    const edges = Object.fromEntries(Array.from({ length: size }, (_, i) => ['n' + i, Array.from({ length: dice(4) }, () => 'n' + dice(size + 2))]))
    const noteAt = Object.fromEntries(Object.keys(edges).filter(() => !dice(4)).map((id) => [id, at(1 + dice(12))]))
    const blind = new Set(Object.keys(edges).filter(() => !dice(8)))
    const g = sourceGraph(Object.keys(edges), (id) => id in edges && !blind.has(id) ? { key: id, id, refs: edges[id], notes: () => noteAt[id] ? [{ at: noteAt[id] }] : [] } : null)
    for (const id of Object.keys(edges)) {
      const when = at(1 + dice(12))
      const quick = updatedThrough(id, edges[id], when, g).map((x) => [x.node.id, x.through])
      assert.deepEqual(quick, updatedThrough(id, edges[id], when, { ...g, near: () => true }).map((x) => [x.node.id, x.through]))
      hits += quick.length
    }
  }
  assert.ok(hits > 200, '真有东西可比：' + hits)
  assert.deepEqual(updatedThrough('me', ['a'], '不知道', graph({ a: ['b'], b: [] }, ['b'])), [])
})

test('一件事攒了十几万条后记，隔着引用它的照样读得出来', () => {
  const notes = Array.from({ length: 300000 }, (_, i) => ({ at: i === 70000 ? at(9) : at(1) }))
  const edges = { me: ['a'], a: ['b'], b: [] }
  const graph = sourceGraph(Object.keys(edges), (id) => id in edges ? { key: id, id, refs: edges[id], notes: () => id === 'b' ? notes : [] } : null)
  assert.deepEqual(updatedThrough('me', ['a'], at(2), graph).map((x) => [x.node.id, x.since.count, x.through]), [['b', 1, ['a']]])
})

// ── 自己递出来的几处：没去翻，也得看得出来 ──
// 第 1 天放了南瓜；第 2 天据此留了两件没弄完的，一件直接引用，一件隔着一层；第 5 天早上又写了一条，随后看清放南瓜那条记错了
const MORNING = new Date('2026-11-06T09:00:00Z')
const HINT = '（依据后来有更新）', HINT_EN = ' [what it was based on has newer notes]'
function plans(t, notes = [note('exp_src', at(5), '这条我记错了，南瓜没有放进风车村')], more = {}) {
  const data = tmpDir('whale-refs-own-')
  t.after(() => safeRemove(data))
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  put(mem, 'self-experience.jsonl', [
    rec('exp_src', '南瓜放进了风车村的储物箱', at(1)),
    rec('exp_plan', '站在空箱子前，想起那个南瓜', at(2), { refs: ['exp_src'], unfinished: '去风车村取南瓜', state: { remindWhen: ['铃铛'] } }),
    rec('exp_due', '想着周末跑一趟', at(2, 12), { refs: ['exp_plan'], unfinished: '周末跑一趟风车村', state: { remindOn: '2026-11-06' } }),
    rec('exp_map', '又看了一眼去风车村的路', at(5, 8), { refs: ['exp_src'] })
  ].map((row) => ({ ...row, ...more })))
  if (notes.length) put(mem, 'later-events.jsonl', notes)
  return { data, mem }
}
const wakeUp = (data, opts = {}) => buildWakingBlock(data, 'private_1', { now: MORNING, strict: true, ...opts })

test('醒来那段：昨天的、到了日子的、还没弄完的，依据改过的都提一声，带上编号；没改过的一个字不多', (t) => {
  for (const [lang, hint] of [['zh', HINT], ['en', HINT_EN]]) {
    const told = wakeUp(plans(t).data, { lang }), plain = wakeUp(plans(t, []).data, { lang })
    for (const id of ['exp_map', 'exp_due', 'exp_plan']) assert.ok(told.includes(hint + ' (' + id + ')'), id + '\n' + told)
    assert.equal(told.split(hint).length, 4, told)
    assert.equal(told.replace(/(?:（依据后来有更新）| \[what it was based on has newer notes\]) \(exp_[a-z]+\)/g, ''), plain)
    assert.doesNotMatch(told, /记错了/)
  }
})

test('醒来那段：引文和依据都有的，编号只写一次；自己后来也想过的，那句还在', (t) => {
  const { data, mem } = plans(t, [note('exp_src', at(5), '记错了'), note('exp_map', at(5, 20), '路修好了')])
  const rows = fs.readFileSync(path.join(mem, 'self-experience.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  rows[3].then.quote = { text: '往北走三里', source: '路牌' }
  put(mem, 'self-experience.jsonl', rows)
  assert.ok(wakeUp(data).includes('- 又看了一眼去风车村的路（另有引文）（依据后来有更新） (exp_map)（后来想：路修好了）'), wakeUp(data))
})

test('醒来那段摆在群里时也提，不带那条后记写了什么；封存了依据的，那件打算照旧不摆', (t) => {
  const { data, mem } = plans(t, undefined, { chatKey: 'group_9' })
  assert.doesNotMatch(buildWakingBlock(data, 'group_8', { now: MORNING, strict: true, allowGroup: true }), /风车村|依据/, '不是这个会话写下的不摆')
  const here = buildWakingBlock(data, 'group_9', { now: MORNING, strict: true, allowGroup: true })
  assert.ok(here.includes('去风车村取南瓜（2026-11-02 写的）' + HINT + ' (exp_plan)'), here)
  assert.doesNotMatch(here, /记错了/)
  put(mem, 'seal-events.jsonl', [{ id: 'exp_src', at: at(6), day: '2026-11-06', action: 'seal', note: '' }])
  assert.doesNotMatch(buildWakingBlock(data, 'group_9', { now: MORNING, strict: true, allowGroup: true }), /风车村|依据/)
})

test('memory_recall 和 memory_search 附的提醒，依据改过的也提一声', async (t) => {
  for (const [lang, want] of [['zh', '【你留的话】碰到「铃铛」就想起：去风车村取南瓜（2026-11-02 写的）'], ['en', '[You left this] When "铃铛" comes up: 去风车村取南瓜 (written 2026-11-02)']]) {
    for (const [notes, tail] of [[undefined, lang === 'en' ? HINT_EN : HINT], [[], '']]) {
      const { data, mem } = plans(t, notes)
      for (const name of ['memory_recall', 'memory_search']) {
        const got = await buildTools({ mem, data, lang }).find((x) => x.name === name).run({ query: '铃铛' })
        assert.deepEqual(got.reminder, { id: 'exp_plan', text: want + tail }, name)
      }
    }
  }
})

test('回顾里还没弄完的，依据改过的也提一声，栏里写着是哪条；隔着一层的也算', (t) => {
  const rc = recap(plans(t).mem, { days: 3, now: MORNING })
  const changed = { id: 'exp_src', count: 1, latest: at(5) }
  assert.deepEqual(rc.stillOpen.map((x) => [x.id, x.refsUpdated]), [['exp_plan', [changed]], ['exp_due', [{ ...changed, through: ['exp_plan'] }]]])
  assert.ok(renderRecap(rc).includes('- 「去风车村取南瓜」（exp_plan）（2026-11-02 写的）' + HINT + '\n'), renderRecap(rc))
  assert.ok(renderRecap(rc, { lang: 'en' }).includes('- "去风车村取南瓜" (exp_plan) (written 2026-11-02)' + HINT_EN + '\n'), renderRecap(rc, { lang: 'en' }))
  const plain = recap(plans(t, []).mem, { days: 3, now: MORNING })
  assert.ok(plain.stillOpen.every((x) => !('refsUpdated' in x)))
  assert.doesNotMatch(renderRecap(plain), /依据/)
})

test('自动递的未完事项，依据改过的也提一声', async (t) => {
  const wake = (mem, lang) => createActiveMemory(mem, { chatKey: 'private_1', allows: () => true, port: 1, now: () => MORNING.getTime(), lang })({ turn: 1, trigger: 'wake' })
  const { mem } = plans(t)
  const got = await wake(mem)
  assert.equal(got.id, 'exp_due')
  assert.equal(got.block, '我先前记下的未完事项：周末跑一趟风车村（2026-11-02 写的）' + HINT)
  assert.equal((await wake(mem, 'en')).block, 'Left unfinished earlier: 周末跑一趟风车村 (written 2026-11-02)' + HINT_EN)
  assert.equal((await wake(plans(t, []).mem)).block, '我先前记下的未完事项：周末跑一趟风车村（2026-11-02 写的）')
})

test('memory 那一小段：还有地方才提，不挤掉原话，也不少摆一条', (t) => {
  const { mem } = plans(t)
  const items = memory.recall(mem, ''), bare = memory.recall(plans(t, []).mem, '')
  assert.deepEqual(items.filter((x) => x.refsUpdated).map((x) => x.id), ['exp_map', 'exp_due', 'exp_plan'])
  assert.ok(bare.every((x) => !('refsUpdated' in x)))
  const full = memory.renderBlock(items, { maxChars: 2000 })
  assert.equal(full.split(HINT).length, 4, full)
  assert.ok(full.includes('站在空箱子前，想起那个南瓜' + HINT), full)
  const strip = (list) => list.map(({ refsUpdated, ...x }) => x)
  for (const lang of ['zh', 'en']) for (let maxChars = 1; maxChars < 420; maxChars++) {
    const block = memory.renderBlock(items, { maxChars, lang })
    assert.ok(block.length <= maxChars, maxChars + ' ' + block.length)
    assert.equal(block.replaceAll(HINT, '').replaceAll(HINT_EN, ''), memory.renderBlock(strip(items), { maxChars, lang }), lang + maxChars)
  }
})

test('点细节：依据改过的，原话里的值不再当成定论，写着是哪条改过', (t) => {
  const detail = (notes) => recallDetail(store(t, { records: [
    rec('exp_src', '阿禾说那件雨衣是蓝色的', at(1)),
    rec('exp_coat', '阿禾的雨衣是蓝色。', at(2), { refs: ['exp_src'] })
  ], notes }), '阿禾的雨衣是什么颜色')
  const sure = detail([note('exp_src', at(1, 12), '写下之前就补的')])
  assert.deepEqual([sure.status, sure.value], ['supported', '蓝色'])
  assert.equal('refsUpdated' in sure.candidates[0], false)
  const now = detail([note('exp_src', at(5), '听错了，是绿色')])
  assert.deepEqual([now.status, now.value], ['related', null])
  assert.deepEqual(now.candidates[0].refsUpdated, [{ id: 'exp_src', count: 1, latest: at(5) }])
})

// ── 依据是一件没弄完的事，结掉时写了一句 ──
// 第 1 天约好周六看展；第 2 天据此留了买票的打算，又从买票想到顺路取包；第 4 天把看展那件结掉
const DATE = [
  rec('exp_date', '跟阿铃约好周六看展', at(1), { unfinished: '周六去看展' }),
  rec('exp_buy', '想着提前把展览的票买了', at(2), { refs: ['exp_date'], unfinished: '周五买票' }),
  rec('exp_bag', '买完票顺路去取包', at(2, 12), { refs: ['exp_buy'] }),
  rec('exp_plain', '没留过什么没弄完的', at(1)),
  rec('exp_after', '从那条又想到别的', at(2), { refs: ['exp_plain'] })
]
const settled = (when, choice, words, id = 'exp_date') => ({ id, at: when, day: when.slice(0, 10), choice, note: words })
function dates(t, states, notes = []) {
  const dir = store(t, { records: DATE, notes })
  put(dir, 'unfinished-events.jsonl', states)
  return dir
}
const sinceIn = (dir, opts) => exp.currentView(dir, 'exp_buy', opts).refsInfo[0].laterSince

test('依据是没弄完的事，结掉时写了一句「取消了」，也算后来有更新：卡片、搜索、隔着一层的都看得出来', (t) => {
  for (const choice of ['done', 'shelved']) {
    const dir = dates(t, [settled(at(4), choice, '取消了，阿铃要加班')])
    assert.deepEqual(sinceIn(dir), { count: 1, at: at(4), day: '2026-11-04' })
    assert.match(exp.renderTwoPart(exp.currentView(dir, 'exp_buy')), /\n- 依据后来有更新：2026-11-01「跟阿铃约好周六看展」，在这条写下之后又添了 1 条后记（最近一条 2026-11-04）/)
    assert.deepEqual(exp.currentView(dir, 'exp_bag').refsThrough.map((p) => [p.id, p.laterSince.count, p.through]), [['exp_date', 1, ['exp_buy']]])
    const found = searchMemory(dir, '展览 票', { allows: () => true, basisChars: 2000 })
    assert.deepEqual(recordOf(found, 'exp_buy').refsUpdated, [{ id: 'exp_date', count: 1, latest: at(4) }])
    assert.equal(found.basis.edges.find((e) => e.from === 'exp_buy').newerNotes, 1, '直接依据里数的，跟摆出来的那几句对得上')
  }
})

test('光选了想通、放下没写话的，又拾起来的，写打算以前就结掉的，那件本来没有没弄完的事的，都不算', (t) => {
  for (const states of [
    [settled(at(4), 'done', '')], [settled(at(4), 'shelved', '  ')],
    [settled(at(4), 'done', '取消了'), settled(at(5), 'reopen', '又能去了')],
    [settled(at(1, 12), 'done', '取消了')],
    [settled(at(4), 'done', '取消了', 'exp_plain')]
  ]) {
    const dir = dates(t, states)
    for (const id of ['exp_buy', 'exp_bag', 'exp_after']) assert.doesNotMatch(JSON.stringify(exp.currentView(dir, id)), /laterSince/, JSON.stringify(states))
    assert.doesNotMatch(JSON.stringify(searchMemory(dir, '展览 票', { allows: () => true })), /refsUpdated|依据后来有更新/)
  }
})

test('先放下时写了「改到三月」、结掉时没写话的，也算后来有更新；三条读路径一样', async (t) => {
  const dir = dates(t, [settled(at(3), 'shelved', '改到三月'), settled(at(4), 'done', '')])
  assert.deepEqual(sinceIn(dir), { count: 1, at: at(3), day: '2026-11-03' })
  const all = exp.loadAll(dir)
  assert.deepEqual(await collect(exp.iterate(dir)), all)
  assert.deepEqual((await exp.page(dir, { limit: 9 })).rows, all)
  assert.deepEqual(recordOf(searchMemory(dir, '展览 票', { allows: () => true }), 'exp_buy').refsUpdated, [{ id: 'exp_date', count: 1, latest: at(3) }])
})

test('结掉时那句跟后记一起数，最近的是哪句按时间看；翻回那天不算后来的；封存了的不露', (t) => {
  const dir = dates(t, [settled(at(4), 'done', '取消了')], [note('exp_date', at(3), '可能要改天'), note('exp_date', at(5), '下回再约')])
  assert.deepEqual(sinceIn(dir), { count: 3, at: at(5), day: '2026-11-05' })
  assert.deepEqual(sinceIn(dir, { asOf: at(4, 20) }), { count: 2, at: at(4), day: '2026-11-04' })
  assert.deepEqual(sinceIn(dir, { asOf: at(3, 20) }), { count: 1, at: at(3), day: '2026-11-03' })
  put(dir, 'seal-events.jsonl', [{ id: 'exp_date', at: at(6), day: '2026-11-06', action: 'seal', note: '' }])
  assert.doesNotMatch(JSON.stringify(exp.loadAll(dir)) + JSON.stringify(exp.currentView(dir, 'exp_buy', FULL)), /laterSince/)
})

test('结掉时那句：三条读路径逐字段相同', async (t) => {
  for (const states of [[settled(at(4), 'done', '取消了')], [settled(at(3), 'shelved', '先放放'), settled(at(4), 'reopen', '又想去了')], [settled(at(4), 'done', '取消了', 'exp_plain'), settled(at(5), 'done', '')]]) {
    const dir = dates(t, states, [note('exp_date', at(3), '可能要改天')])
    for (const view of [{}, FULL, { asOf: at(3, 20) }, { asOf: at(4, 20), ...FULL }]) {
      const all = exp.loadAll(dir, view)
      assert.deepEqual(await collect(exp.iterate(dir, view)), all)
      const paged = []
      for (let after = null; ;) { const p = await exp.page(dir, { limit: 2, after, ...view }); paged.push(...p.rows); if (!p.hasMore) break; after = p.next }
      assert.deepEqual(paged, all)
    }
  }
})
