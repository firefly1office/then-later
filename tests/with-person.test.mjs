// 按人翻：跟谁写在 state.personId 里，想起、翻、搜、导出都能只看这个人的。
// 库里叫 personId，MCP 和本机服务的参数叫 who。没带的时候一个字都不变，由 zh-recall-invariance.test.mjs 管。
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTools, createServer } from '../packages/core/bin/mcp.mjs'
import { addExperience, linkExperiences, loadAll, readTimeline, recall, reviseExperience, setSealed } from '../packages/core/lib/self-experience.js'
import { lastMentionOf, recallWithCandidates } from '../packages/core/lib/recall-candidates.js'
import { explainRecall } from '../packages/core/lib/recall-explain.js'
import { searchMemory } from '../packages/core/lib/memory-search.js'
import { exportMemory } from '../packages/core/lib/export-memory.js'
import { inOrder } from '../packages/core/lib/with-person.js'
import { dayOf, iso, rec, writeStore } from './_memory-search-helpers.mjs'
import { safeRemove, tmpDir } from './_safety.mjs'

function store(t) {
  const dir = tmpDir()
  t.after(() => safeRemove(dir))
  const put = (text, personId, at, more = {}) => {
    const { id } = addExperience(dir, { text, state: { ...(personId === undefined ? {} : { personId }), ...(at ? { at } : {}) }, ...more })
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2)   // 快的机器上几件会落在同一毫秒，分不出哪件在后
    return id
  }
  return { dir, put }
}
const textsOf = (rows) => rows.map((row) => row.then.text)
const everyone = () => true

test('想起、翻、搜、导出：给了 personId 就只看这个人的；几个人就要他们都在场；编号当字符串比', (t) => {
  const { dir, put } = store(t)
  put('跟小周在河边修灯塔', 'zhou')
  put('跟老方在河边修灯塔', 42)
  put('三个人在河边修灯塔', ['zhou', ' 42 '])
  put('一个人在河边修灯塔')
  const ways = {
    recall: (personId) => textsOf(recall(dir, '河边修灯塔', { limit: 9, personId })),
    hybrid: (personId) => textsOf(recall(dir, '河边修灯塔', { limit: 9, ranker: 'hybrid', personId })),
    readTimeline: (personId) => textsOf(readTimeline(dir, { personId }).rows),
    explainRecall: (personId) => textsOf(explainRecall(dir, '河边修灯塔', { limit: 9, personId }).hits),
    searchMemory: (personId) => searchMemory(dir, '河边修灯塔', { allows: everyone, personId }).items.flatMap((group) => group.records).map((record) => record.fields[0].text)
  }
  for (const [name, look] of Object.entries(ways)) {
    assert.deepEqual(look('zhou').sort(), ['三个人在河边修灯塔', '跟小周在河边修灯塔'], name)
    assert.deepEqual(look('42').sort(), look(42).sort(), name)
    assert.deepEqual(look([42]).sort(), ['三个人在河边修灯塔', '跟老方在河边修灯塔'], name)
    assert.deepEqual(look(['zhou', 42]), ['三个人在河边修灯塔'], name)
    assert.equal(look(undefined).length, 4, name + '：不给就是全部')
    assert.deepEqual(look('nobody'), [], name)
    for (const blank of ['', '  ', [], [' '], null, ['zhou', ' '], ['', 'zhou'], ['zhou', null]]) {
      assert.throws(() => look(blank), { code: name === 'searchMemory' ? 'SEARCH_ARG_INVALID' : 'INVALID_INPUT' }, name + '：空编号不能当成谁都行，夹在一列里也不能当成没写')
    }
  }
  // 候选也只从这个人的里头挑
  const near = (personId) => recallWithCandidates(dir, '灯塔看守养的猫叫什么名字', { personId }).candidates.length
  assert.equal(near(undefined), 3)
  assert.equal(near(42), 2)
  const exported = (personId) => exportMemory(dir, { personId }).split('\n').filter(Boolean).map((line) => JSON.parse(line).then.text)
  assert.deepEqual(exported('zhou'), ['跟小周在河边修灯塔', '三个人在河边修灯塔'], '几个人都在场的那件，算他们每个人的')
  assert.deepEqual(exported('42'), ['跟老方在河边修灯塔', '三个人在河边修灯塔'])
  assert.deepEqual(exported([42, 'zhou']), ['三个人在河边修灯塔'], '给一列就要他们都在场')
  for (const all of [undefined, null, '']) assert.equal(exported(all).length, 4, '没选人，照旧是全部')
  for (const blank of [' ', '\n', [], [' ']]) assert.throws(() => exported(blank), { code: 'INVALID_INPUT' }, '选了个空的，不能把所有人的都交出去')
  for (const blank of [['zhou', ' '], ['', 42], ['zhou', undefined]]) assert.throws(() => exported(blank), { code: 'INVALID_INPUT' }, '要两个人都在场的，少认一个就变成了另一个人的全部')
})

test('搜：personId 只管挑，引用了别人那件的回想照样在；allows 管看不看得见，会连着出处一起挡', (t) => {
  const { dir, put } = store(t)
  const source = put('老方坐在门口不说话，我也坐下了', 'fang')
  put('想起老方那回，对小周也试了试光坐着', 'zhou', undefined, { refs: [source] })
  const find = (options) => searchMemory(dir, '光坐着', { allows: everyone, ...options })
  assert.match(find({ personId: 'zhou' }).text, /对小周也试了试/)
  assert.doesNotMatch(find({ personId: 'zhou' }).text, /当时写的：老方坐在门口/)
  assert.equal(find({ allows: (row) => row.state?.personId === 'zhou' }).status, 'none')
  assert.equal(find({ personId: 'zhou', allows: (row) => row.state?.personId === 'zhou' }).status, 'none', '挑人不能绕开 allows')
})

function mcp(t, cfg = {}) {
  const { dir, put } = store(t)
  const handle = createServer({ mem: dir, data: dir, lang: 'zh', similarCheck: false, ...cfg })
  const call = (name, args) => handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }).result.structuredContent
  return { dir, put, call }
}
const textOf = (dir, item) => item && loadAll(dir).find((row) => row.id === item.id).then.text
const seen = (dir, res) => res.items.map((item) => (item.latest ? '最近：' : '') + textOf(dir, item))

test('导出人名列表：有空位就拒绝，不能导出全部或剩下几个人的', t => {
  const { dir, put } = store(t)
  put('甲的行程', '甲')
  put('乙的行程', '乙')
  const inherited = Object.setPrototypeOf(new Array(1), ['甲'])
  for (const personId of [new Array(1), inherited, [, '甲'], ['甲', , '乙'], ['甲', ,], ['甲', undefined], [null, '甲'], ['甲', ''], ['甲', ' ']]) {
    assert.throws(() => exportMemory(dir, { personId }), { code: 'INVALID_INPUT' })
  }
  fs.appendFileSync(path.join(dir, 'self-experience.jsonl'), '{')
  assert.throws(() => exportMemory(dir, { personId: ['甲', ,] }), { code: 'INVALID_INPUT' }, '读库之前就要报错')
})

test('导出人名列表：填全的照旧要每个人都在，数字、空格和重名照旧处理', t => {
  const { dir, put } = store(t)
  put('一起过桥', ['甲', 0])
  const together = exportMemory(dir)
  put('独自过桥', '甲')
  assert.equal(exportMemory(dir, { personId: [' 甲 ', 0, '0'] }), together)
  assert.equal(exportMemory(dir, { personId: ['甲'] }), exportMemory(dir))
})

test('按人查找：大家都在场时，引用、后记、联想和直接依据照旧', t => {
  const { dir, put, call } = mcp(t, { searchExtensions: true })
  const who = ['甲', '丙'], query = '海边灯塔'
  const from = put('约在码头', who)
  const to = put(query, who, undefined, { refs: [from] })
  reviseExperience(dir, { id: from, thought: '改在桥头' })
  assert.ok(linkExperiences(dir, { from, to, reason: '都是集合地点' }).ok)
  assert.equal(exportMemory(dir, { personId: '甲' }), exportMemory(dir))
  assert.deepEqual(recall(dir, query, { personId: who }), recall(dir, query))
  assert.deepEqual(readTimeline(dir, { id: to, personId: who }), readTimeline(dir, { id: to }))
  const args = { query, basisChars: 2000 }
  const hit = call('memory_search', { ...args, who })
  assert.equal(hit.basis.delivery, 'complete')
  assert.deepEqual(hit, call('memory_search', args))
})

test('按人导出：同范围的出处、后记、间接更新和联想逐字保留，别人的不留痕迹', t => {
  const { dir } = store(t)
  const both = ['甲', '丙']
  const row = (id, personId, refs, more) => rec(id, id + '的原话', { then: { state: { personId }, ...(refs && { refs }) }, ...more })
  const note = id => ({ id, at: iso(9), day: dayOf(), thought: id + '的后记' })
  const link = to => ({ from: '行程', to, reason: to + '的理由', at: iso(8), day: dayOf() })
  const mine = [row('起点', both), row('路线', both, ['起点'], { formerId: '旧路线' }), row('行程', both, ['旧路线'])]
  writeStore(dir, { exp: mine, later: [note('起点'), note('行程')], links: [link('路线')] })
  const clean = exportMemory(dir)
  assert.equal(exportMemory(dir, { personId: both }), clean)
  assert.deepEqual(JSON.parse(clean.trim().split('\n').at(-1)).refsThrough[0].through, ['路线'])
  const extra = [row('乙', '乙', ['行程'], { formerId: '旧乙' }), row('单人', '甲', ['行程']), row('无名', undefined, ['行程']),
    row('过期', both, ['行程'], { day: dayOf(-1440) }), row('中间人', '乙', ['起点'])]
  mine[1].then.refs.push('旧乙')
  mine[2].then.refs.push('单人', '乙', '无名', '过期', '中间人', '失踪')
  writeStore(dir, { exp: [...mine, ...extra], later: [note('起点'), note('行程'), note('乙')], links: [link('乙'), link('路线')] })
  const read = includeSealed => exportMemory(dir, { personId: both, from: dayOf(), includeSealed })
  assert.equal(read(true), clean)
  assert.equal(read(false), clean)
  assert.equal(setSealed(dir, { id: '乙', sealed: true }).ok, true)
  assert.equal(read(true), clean, '封存指路也不能留下编号')
})

test('按人导出：旧行夹带的别条后记、更新和 also 也不能跟出去', t => {
  const { dir, call } = mcp(t)
  const a = rec('a', '甲的原话', { then: { state: { personId: '甲' } }, later: [{ thought: '自己的行内后记' }] })
  writeStore(dir, { exp: [a] })
  const clean = exportMemory(dir)
  a.later.push({ id: 'b', thought: '乙的原话', at: iso(3) })
  a.also = ['b']
  a.refsUpdated = [{ id: 'a', through: ['b'], count: 7, latest: iso(3) }]
  writeStore(dir, { exp: [a, rec('b', '乙的原话', { then: { state: { personId: '乙' } } })] })
  assert.doesNotMatch(searchMemory(dir, '甲的原话', { personId: '甲', allows: everyone }).text, /乙的原话/)
  assert.equal(exportMemory(dir, { personId: '甲' }), clean)
  const cards = call('memory_recall', { who: ['甲'], query: '原话里那座灯塔叫什么', candidates: true })
  assert.equal(cards.candidates[0].id, 'a')
  assert.doesNotMatch(JSON.stringify(cards), /乙的原话/)
  const sealed = rec('b', '封存的原话', { then: { state: { personId: '甲' } }, sealed: true })
  writeStore(dir, { exp: [a, sealed] })
  assert.equal(exportMemory(dir, { personId: '甲', includeSealed: false }), clean)
})

test('按人翻和想起：点名、补最近的和最后提到的卡片都只带范围内的原话', t => {
  const { dir, put, call } = mcp(t)
  const b = put('乙的出处', '乙')
  const id = put('海边灯塔', '甲', '2026-01-01', { refs: [b] })
  put('乙的回想', '乙', undefined, { refs: [id] })
  const query = '海边灯塔', who = ['甲']
  assert.match(call('memory_read', { id }).items[0].view, /乙的回想/)
  const clean = item => {
    assert.equal(item.id, id)
    assert.doesNotMatch(JSON.stringify(item), new RegExp('乙的|' + b))
  }
  clean(readTimeline(dir, { personId: who, id }).rows[0])
  clean(recall(dir, query, { personId: who })[0])
  clean(call('memory_read', { who, id }).items[0])
  clean(call('memory_recall', { who, query }).items[0])
  clean(call('memory_recall', { who }).items[0])
  put('海边灯塔', '甲', '2025-01-01', { weight: 'important' })
  clean(call('memory_recall', { who, query, limit: 1 }).lastMention)
})

test('按人搜：引用别人的记录本身还在，直接依据和提醒不带出别人的话', t => {
  const { dir, put, call } = mcp(t, { searchExtensions: true })
  const query = '海边灯塔', who = ['甲']
  const remind = unfinished => ({ unfinished, remindWhen: [query] })
  const own = put('甲的事', '甲', undefined, remind('甲的提醒'))
  const b = put('乙的出处', '乙', undefined, remind('乙的提醒'))
  const id = put(query, '甲', undefined, { refs: [b] })
  reviseExperience(dir, { id: b, thought: '乙的后记' })
  const search = personId => searchMemory(dir, query, { allows: everyone, basisChars: 2000, personId })
  assert.match(JSON.stringify(search().basis), /乙的后记/)
  assert.equal(search(who).items[0].records[0].id, id)
  assert.equal(search(who).basis.delivery, 'partial')
  assert.doesNotMatch(JSON.stringify(search(who)), new RegExp('乙的|' + b))
  for (const name of ['memory_search', 'memory_recall']) {
    const result = call(name, { query, who, ...(name === 'memory_search' && { basisChars: 2000 }) })
    assert.equal(result.reminder.id, own)
    assert.doesNotMatch(JSON.stringify(result), new RegExp('乙的|' + b))
    assert.equal(call(name, { query }).reminder.id, b)
  }
})

test('按人搜：标注的依据不全时不把冲突说成已确认，宿主不选人仍能核对两边', t => {
  const { dir, put } = store(t)
  const query = '海边灯塔'
  const slot = { scope: '行程', subject: '灯塔', slot: '日期' }
  const sources = [put(query + '周一', '甲'), put('乙说周二', '乙')]
  const asOf = new Date().toISOString()
  const events = sources.map((source, i) => ({ ...slot, source, id: 'E' + i, at: asOf, kind: 'confirm', value: i ? '周二' : '周一' }))
  const current = { ...slot, events, coverage: 'complete', maxChars: 2000 }
  const ask = personId => searchMemory(dir, query, { allows: everyone, asOf, current, personId }).current
  assert.equal(ask().status, 'conflict')
  assert.deepEqual(ask('甲'), { status: 'unknown', reason: 'incomplete', evidence: [] })
})

test('memory_write：who 存进 state.personId，一个人存一个，几个人存一列；没写、空白的就是没有', (t) => {
  const { dir, call } = mcp(t)
  const kept = (who) => {
    const { id } = call('memory_write', { text: '记一件', ...(who === undefined ? {} : { who }) })
    return loadAll(dir).find((row) => row.id === id).then.state.personId
  }
  assert.equal(kept(['小周']), '小周')
  assert.deepEqual(kept(['小周', ' 老方 ', '小周']), ['小周', '老方'])
  assert.equal(kept('小周'), '小周', '写成一个字符串也收')
  assert.deepEqual(kept('小周、老方, Sam Lee'), ['小周', '老方', 'Sam Lee'])
  assert.equal(kept('小周、'), '小周')
  assert.equal(kept(['小周', ' ']), '小周', '记的时候宁可少写一个名字，也别把这件事丢了')
  for (const none of [undefined, null, [], ['  '], '', ' ', '、']) assert.equal(kept(none), undefined)
  const before = loadAll(dir).length
  for (const bad of [[1], { name: '小周' }, ['周'.repeat(101)]]) assert.equal(call('memory_write', { text: '记一件', who: bad }).ok, false)
  assert.equal(loadAll(dir).length, before, '写错了就不写进去')
})

const LATEST = '标了 latest 的没达到这次匹配的条件，因为是跟对方最近的几件才摆上。里头没有答案就说不确定，不要编造。'
const MENTION = '跟对方的事里，最后一件还沾着你问的字词、又没排进 items 的，放在 lastMention。它不一定是改口。'

test('memory_recall 带 who：对得上的不够数，就拿跟这个人最近的补上；按日子排，最新的在最后', (t) => {
  const { dir, put, call } = mcp(t)
  put('小周说往后别放糖了', '小周', '2026-03-04')   // 先记的，却是最近的事
  put('跟小周一起修链子', '小周', '2026-03-01')
  put('小周靠着邮箱打盹', '小周', '2026-03-02')
  put('三个人把船拖上岸', ['小周', '老方'], '2026-03-03')
  put('老方也在修链子', '老方', '2026-03-05')
  const recalls = (args) => { const res = call('memory_recall', { who: ['小周'], ...args }); return [seen(dir, res), res.note] }
  assert.deepEqual(recalls({ query: '他看着很累，不大说话' }), [['最近：小周靠着邮箱打盹', '最近：三个人把船拖上岸', '最近：小周说往后别放糖了'], LATEST], '眼前这一幕对不上字，也不交白卷')
  assert.deepEqual(recalls({ query: '修链子' }), [['跟小周一起修链子', '最近：三个人把船拖上岸', '最近：小周说往后别放糖了'], LATEST], '对得上的那件老，后来的也要看得到')
  assert.deepEqual(recalls({ query: '修链子', limit: 1 }), [['跟小周一起修链子'], undefined])
  assert.deepEqual(recalls({ query: '修链子', limit: 0 }), [[], undefined])
  assert.deepEqual(recalls({ query: '修链子', limit: 9 })[0].length, 4, '一共就四件')
  assert.deepEqual(recalls({})[0].length, 3)
  assert.deepEqual(recalls({ query: '修链子', who: ['小周', '老方'] })[0], ['最近：三个人把船拖上岸'], '几个人要都在场，一个人的事不递给另一个')
  const candidates = call('memory_recall', { query: '修链子的铺子几点关门', who: ['小周'], candidates: true })
  assert.deepEqual([candidates.items.length, candidates.candidates.length], [0, 1], '有候选要核对时，先核对，不掺别的')
  assert.match(buildTools({ mem: dir, lang: 'en' }).find((one) => one.name === 'memory_recall').run({ who: ['小周'], query: 'x' }).note, /^Items marked latest did not meet the match for this search\./)
  assert.equal('lastMention' in candidates, false, '已经在候选里的不再重复')
  const counts = (args) => { const res = call('memory_recall', { query: '修链子', ...args }); return [res.matched, res.items.filter((item) => !item.latest).length, res.items.length] }
  assert.deepEqual(counts({ who: ['小周'] }), [1, 1, 3], '真对上的几件，另外报数')
  assert.deepEqual(counts({ who: ['小周'], query: '他看着很累' }), [0, 0, 3])
  assert.deepEqual(counts({}), [undefined, 2, 2], '没带 who 的不多这个数')
  for (const blank of [{}, { query: '' }, { query: '  ' }]) {
    const res = call('memory_recall', { who: ['小周'], limit: 1, ...blank })
    assert.deepEqual([res.items.length, 'matched' in res, 'lastMention' in res], [1, false, false], '没写找什么，就没有对不对得上、沾不沾')
  }
})

test('memory_recall 带 who：对得上的一条都不让位；后来又沾到的那件没排进来，另放在 lastMention', (t) => {
  const { dir, put, call } = mcp(t)
  const parts = ['折页封面有两版，左边那版叫甲版，右边那版叫乙版', '折页封面的甲版是墨绿，乙版是赭石', '折页封面最后选了左边那版']
  parts.forEach((text, i) => put(text, '小满', '2026-03-0' + (i + 1)))
  put('折页背面改成深绿', '小满', '2026-03-04')
  put('跟小满喝了碗豆浆', '小满', '2026-03-05')
  put('老方给菜谱换了封面', '老方', '2026-03-06')
  for (const ranker of ['literal', 'hybrid', 'verified']) {
    const ask = (more) => { const res = call('memory_recall', { query: '折页封面', who: ['小满'], ranker, ...more }); return [seen(dir, res), textOf(dir, res.lastMention), res.note] }
    assert.deepEqual(ask(), [parts, '折页背面改成深绿', MENTION], ranker + '：三句缺一不可')
    const [[best]] = ask({ limit: 1 })
    assert.equal(best, textOf(dir, call('memory_recall', { query: '折页封面', ranker, limit: 1 }).items[0]), ranker + '：只要一条时，给的还是最对得上的那条')
    assert.deepEqual(ask({ limit: 5 }), [[...parts, '最近：折页背面改成深绿', '最近：跟小满喝了碗豆浆'], undefined, LATEST], '已经摆出来的不再重复')
  }
  assert.equal('lastMention' in call('memory_recall', { query: '折页封面', limit: 1 }), false, '没带 who 的照旧')
  const byLikeness = recall(dir, '折页封面').map((row) => row.id)
  assert.notDeepEqual(byLikeness, inOrder(recall(dir, '折页封面')).map((row) => row.id))
  assert.deepEqual(call('memory_recall', { query: '折页封面' }).items.map((item) => item.id), byLikeness, '没带 who 的照旧按像不像排')
  assert.deepEqual(call('memory_recall', { query: '折页封面', who: ['小满'], limit: 0 }), { ok: true, items: [] }, '一条都不要，没去比，不能说对上零件')
  assert.match(buildTools({ mem: dir, lang: 'en' }).find((one) => one.name === 'memory_recall').run({ who: ['小满'], query: '折页封面' }).note, /^lastMention is the last entry with them that still shares a word with your query but is not in items\./)
})

test('memory_recall 带 who：旧话记过很多回，后来改了口', (t) => {
  const changed = (count, later) => {
    const { dir, put, call } = mcp(t)
    const day = (i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString()
    for (let i = 0; i < count; i++) put('小周的茶里放两勺糖，小周说正好', '小周', day(i))
    put('小周说往后茶里别放糖了，上回说正好是客气，他其实一直喝不惯甜的', '小周', day(count))
    for (let i = 0; i < later; i++) put('小周说起第' + i + '座灯塔', '小周', day(count + 1 + i))
    return (args) => {
      const res = call('memory_recall', { query: '小周的茶里放两勺糖', who: ['小周'], ...args })
      return [res.items.length, res.matched, /别放糖/.test(textOf(dir, res.lastMention) ?? '')]
    }
  }
  const many = changed(51, 0)
  for (const ranker of ['literal', 'hybrid', 'verified']) for (const limit of [1, 3]) {
    assert.deepEqual(many({ ranker, limit }), [limit, limit, true], ranker + '：对得上的有五十多件，改口那句不在头几名；matched 只数交回来的')
  }
  assert.deepEqual(changed(5, 8)(), [3, 3, true], '改口以后又有八件别的事；只撞上名字和「周说」的不算')
})

test('沾没沾到：去掉名字，要有连着的两个字一样，或者单写的那个字一样；英文是有个词一样', (t) => {
  const last = (query, who, ...texts) => {
    const { dir, put } = mcp(t)
    texts.forEach((text, i) => put(text, who, '2026-03-0' + (i + 1)))
    return lastMentionOf(loadAll(dir), who, query)?.then.text ?? null
  }
  const tea = ['小周的茶放两勺糖', '小周说往后喝淡茶', '小周说起灯塔']
  for (const query of ['小周 茶', '小周的茶', '小周，茶呢', '茶']) assert.equal(last(query, '小周', ...tea), tea[1], query)
  assert.equal(last('放两勺', '小周', ...tea), tea[0], '「勺」「放」散着的不算，要连着两个字')
  assert.equal(last('阿海 海', '阿海', '阿海去看海', '阿海戒了酒'), '阿海去看海', '名字里的那个字不算')
  for (const query of ['小周', '小周呢', '', '小周 今天', '小周 7', '？']) assert.equal(last(query, '小周', ...tea), null, '去掉名字没剩能比的，就别说哪件沾着：' + query)
  assert.equal(last('小周说搬家', '小周', ...tea), null, '一个字词都没沾到')
  assert.equal(last('茶', '小周', tea[0], '小周说起灯塔（想象）往后他喝浓茶'), tea[0], '想象的那半句不算')
  const move = ['Zhou is moving to the harbour', 'Zhou decided against the move', 'Zhou went to the lighthouse']
  assert.equal(last('Is Zhou moving to a new place?', 'Zhou', ...move), move[1], '词形不同也认；名字、is、to 这些不算')
  for (const query of ['Zhou', 'Is Zhou here today?']) assert.equal(last(query, 'Zhou', ...move), null, query)
})

test('最后一回提到：后来补的话按补的时候算；写的时候 refs 指着原来那件，翻到它就带着', (t) => {
  const { dir, put, call } = mcp(t)
  const ids = [1, 2, 3, 4].map((i) => put('许婆爱吃桂花糕，第' + i + '回', '许婆', '2026-03-0' + i))
  const ask = () => call('memory_recall', { query: '许婆爱吃桂花糕', who: ['许婆'], limit: 1 })
  assert.equal(ask().lastMention, undefined, '摆出来的就是最新的')
  reviseExperience(dir, { id: ids[1], thought: '她说桂花糕太甜，往后别带了' })
  assert.equal(ask().lastMention.id, ids[1])
  assert.match(ask().lastMention.text, /往后别带了/)
  put('许婆看了牙，大夫不让碰甜的', '许婆', '2026-03-09', { refs: [ids[3]] })
  assert.match(call('memory_recall', { query: '许婆爱吃桂花糕', who: ['许婆'], limit: 4 }).items.at(-1).text, /大夫不让碰甜的/, '一个字词都没撞上，靠 refs 带出来')
})

test('一样像的几件，谁算最新只有一把尺：补记的旧事、同一毫秒写下的，摆出来的都是最后发生的那件', (t) => {
  // 冻住时钟：几件写在同一毫秒，平常要机器够快才碰得上
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-01T02:00:00.000Z') })
  const shown = (days, ranker, gap) => {
    const { dir, put, call } = mcp(t)
    for (const [i, day] of days.entries()) {
      if (i) t.mock.timers.tick(gap)
      put('许婆爱吃桂花糕', '许婆', day && '2026-03-0' + day)
    }
    const res = call('memory_recall', { query: '许婆爱吃桂花糕', who: ['许婆'], limit: 1, ranker })
    assert.equal(res.matched, 1)
    return [loadAll(dir).findIndex((row) => row.id === res.items[0].id), 'lastMention' in res]
  }
  for (const ranker of ['literal', 'hybrid', 'verified', 'related']) {
    for (const gap of [0, 15]) {
      assert.deepEqual(shown([1, 2, 3, 4], ranker, gap), [3, false], ranker + '：照先后写下')
      assert.deepEqual(shown([4, 1], ranker, gap), [0, false], ranker + '：后写的是补记旧事')
      assert.deepEqual(shown([2, 4, 4, 1], ranker, gap), [2, false], ranker + '：同一天的，后写的算后')
      assert.deepEqual(shown([null, null, null], ranker, gap), [2, false], ranker + '：没写是哪天')
    }
  }
  const { dir, put } = mcp(t)
  for (const day of [4, 1]) { t.mock.timers.tick(15); put('许婆爱吃桂花糕', '许婆', '2026-03-0' + day) }
  const first = (more) => recall(dir, '许婆爱吃桂花糕', { limit: 1, ...more })[0].then.state.at
  assert.equal(first({ ranker: 'embed', personId: '许婆' }), '2026-03-04')
  for (const ranker of ['literal', 'hybrid', 'embed']) assert.equal(first({ ranker }), '2026-03-01', ranker + '：没带人的照旧，后写下的在前')
})

test('最后提到的是后来补的一句：那件摆在哪儿，卡上都看得见这句，后头又补过别的也盖不住', (t) => {
  const covered = (text, thoughts, others = 0) => {
    const { dir, put, call } = mcp(t)
    for (let i = 0; i < others; i++) put('小周的窗帘第' + i + '回送洗', '小周', '2026-03-0' + (i + 1))
    const id = put(text, '小周', '2026-03-08')
    const day = loadAll(dir).at(-1).day
    for (const thought of thoughts) assert.equal(reviseExperience(dir, { id, thought }).ok, true)
    return (args) => {
      const res = call('memory_recall', { query: '小周 窗帘', who: ['小周'], ...args })
      const item = res.items.find((one) => one.id === id)
      const card = item ?? res.lastMention
      assert.equal(card.id, id)
      return [item ? (item.latest ? '补上的' : '对上的') : '另放的', thoughts.filter((thought) => card.text.split(thought + '（' + day + '）').length === 2)]   // 恰好摆一遍，带日子
    }
  }
  const notes = ['窗帘改成米白了', '回来的路上下雨了']
  for (const ranker of ['literal', 'hybrid', 'verified']) {
    for (const limit of [1, 3]) assert.deepEqual(covered('陪小周去了趟裁缝铺', notes, 4)({ ranker, limit }), ['另放的', notes], ranker)
    assert.deepEqual(covered('小周把窗帘换成深绿的', notes)({ ranker }), ['对上的', notes], ranker)
    assert.deepEqual(covered('陪小周去了趟裁缝铺', notes)({ ranker, query: '窗帘那位师傅叫什么名字' }), ['补上的', notes], ranker)
  }
  assert.deepEqual(covered('小周说窗帘要深绿。' + '他讲起小时候在河边的事，讲了很久。'.repeat(40), notes)({ query: '窗帘那位师傅叫什么名字', candidates: true }), ['另放的', notes], '候选只带两小段原文，后来补的不在里头')
  const three = ['窗帘改成米白了', '窗帘杆也换了', '回来的路上下雨了']
  assert.deepEqual(covered('陪小周去了趟裁缝铺', three, 4)(), ['另放的', three.slice(1)], '沾着的有几句，带最后那句')
  assert.deepEqual(covered('陪小周去了趟裁缝铺', three)(), ['对上的', three], '本来就对上的几句，一句不少')
  assert.deepEqual(covered('陪小周去了趟裁缝铺', ['窗帘改成米白了'], 4)(), ['另放的', ['窗帘改成米白了']])
})

test('最后提到的是后来补的一句：想象的、只写在感觉词里的不算；原来的行不动', (t) => {
  const { dir, put } = mcp(t)
  const id = put('陪小周去了趟裁缝铺', '小周', '2026-03-08')
  reviseExperience(dir, { id, thought: '窗帘改成米白了' })
  reviseExperience(dir, { id, thought: '他挺高兴（想象）以后窗帘再换成大红的' })
  reviseExperience(dir, { id, thought: '回来的路上下雨了', feeling: ['踏实'] })
  const rows = loadAll(dir), before = structuredClone(rows)
  assert.deepEqual(lastMentionOf(rows, '小周', '小周 窗帘').matchedLater.map((note) => note.thought), ['窗帘改成米白了'])
  assert.equal('matchedLater' in lastMentionOf(rows, '小周', '小周 裁缝铺'), false, '沾着的是当时那句，不用另带')
  assert.equal(lastMentionOf(rows, '小周', '小周 踏实'), null)
  assert.deepEqual(rows, before)
})

test('同一条在文件里重了一行：不占名额，摆出来的是带着后记的那条', (t) => {
  const { dir, put, call } = mcp(t)
  put('老方的船漆成蓝的', '老方', '2026-03-01')
  put('老方晒网', '老方', '2026-03-02')
  const id = put('老方说船漆改成绿的', '老方', '2026-03-03')
  const file = path.join(dir, 'self-experience.jsonl')
  fs.appendFileSync(file, fs.readFileSync(file, 'utf8').trim().split('\n').at(-1) + '\n')
  reviseExperience(dir, { id, thought: '后来又说绿的也行，蓝的也行' })
  assert.match(call('memory_recall', { query: '船漆成蓝', who: ['老方'], limit: 1 }).lastMention.text, /绿的也行/)
  assert.deepEqual(seen(dir, call('memory_recall', { query: '他看着很累', who: ['老方'] })), ['最近：老方的船漆成蓝的', '最近：老方晒网', '最近：老方说船漆改成绿的'])
})

test('补记旧事：想起按事情的先后，翻按写下的先后；事情那天跟记下那天不同，两个日子都给', (t) => {
  const { dir, put, call } = mcp(t)
  put('小周把门漆成青的', '小周', '2026-08-03T10:00:00+08:00')
  put('小周把门漆成白的', '小周', '2026-08-02T10:00:00+08:00')
  put('小周给门上了油', '小周')
  const days = (name, args) => call(name, { who: ['小周'], ...args }).items.map((item) => [textOf(dir, item).slice(-3), item.happened])
  assert.deepEqual(days('memory_recall', { query: '门漆成', limit: 2 }), [['白的', '2026-08-02'], ['青的', '2026-08-03']].map(([a, b]) => ['成' + a, b]))
  assert.deepEqual(days('memory_read'), [['成青的', '2026-08-03'], ['成白的', '2026-08-02'], ['上了油', undefined]])
  for (const name of ['memory_read', 'memory_recall']) assert.deepEqual(call(name, {}).items.map((item) => item.happened).filter(Boolean).sort(), ['2026-08-02', '2026-08-03'], '没带 who 也说事情是哪天的')
  assert.deepEqual(inOrder([{ at: '2026-01-01T00:00:00Z', then: { state: { at: '1970-01-01T00:00:00Z' } } }, { at: '1980-01-01T00:00:00Z', then: {} }]).map((row) => row.at), ['2026-01-01T00:00:00Z', '1980-01-01T00:00:00Z'], '1970-01-01 也是时间')
})

test('一条跟这个人的都没有：说清楚是名字写得不一样，还是以前没标；封存着的不露', (t) => {
  const { dir, put, call } = mcp(t)
  put('小周修链子', '小周')
  put('Sam mended a net', 'Sam Lee')
  put('账号记的', 'u_38271')
  const hidden = put('不想再提的', '周扬')
  assert.equal(setSealed(dir, { id: hidden, sealed: true }).ok, true)
  const notes = (who) => ['memory_recall', 'memory_read'].map((name) => { const res = call(name, { who, ...(name === 'memory_recall' ? { query: '修链子' } : {}) }); assert.deepEqual(res.items, []); return res.note })
  const same = (who) => { const [a, b] = notes(who); assert.equal(a, b); return a }
  assert.equal(same(['小州']), '没有哪条写着是跟「小州」的。写过相近的名字：「小周」。是同一个人就换成那个写法再找。')
  assert.match(same(['sam']), /写过相近的名字：「Sam Lee」。/)
  assert.match(same(['周扬']), /写过相近的名字：「小周」。/, '封存着的跟没有一样，不提')
  assert.equal(same(['una']), '没有哪条写着是跟「una」的。名字要跟写下时一样。以前写的可能没标跟谁：用 memory_search，不带 who，把名字写进 query 再找一遍。', '不沾边的不报，免得把账号念出来')
  assert.equal(same(['小周', 'Sam Lee']), '没有哪条写着「小周」「Sam Lee」都在场。可以一次只写一个人再找。')
  for (const name of ['memory_recall', 'memory_read', 'memory_search']) assert.equal(call(name, { query: '修链子', who: [''] }).ok, false, name)
  const compact = buildTools({ mem: dir, lang: 'en', profile: 'compact' }).find((one) => one.name === 'memory_read').run({ who: ['Una'] })
  assert.match(compact.note, /^No experience is marked as being with "Una"\..*use memory_recall without who/)
})

test('memory_read、memory_search 带 who；填了 null 当没填；字段名写错照样报错', (t) => {
  const { dir, put, call } = mcp(t)
  for (let i = 1; i <= 4; i++) { put('跟小周的第' + i + '回', '小周'); put('跟老方的第' + i + '回', '老方') }
  assert.deepEqual(seen(dir, call('memory_read', { who: ['小周'], limit: 2 })), ['跟小周的第3回', '跟小周的第4回'])
  for (const none of [null, '', []]) assert.equal(call('memory_read', { who: none }).items.length, 8)
  for (const who of ['小周', '小周、', '，小周 ,']) assert.equal(call('memory_read', { who }).items.length, 4, who)
  for (const name of ['memory_recall', 'memory_read', 'memory_search']) for (const who of [' ', '\n', '、', ['小周', ' '], ['', '小周']]) {
    const res = call(name, { query: '第4回', who })
    assert.deepEqual([res.ok, 'items' in res, 'text' in res], [false, false, false], name + '：写了个空的，不能当成没写，把所有人的都交出去')
  }
  assert.equal(call('memory_read', { who: ['小周'], from: '2020-01-01', to: '2020-01-02' }).note, undefined, '有这个人，只是那几天没有')
  const found = call('memory_search', { query: '第4回', who: ['小周'] })
  assert.match(found.text, /跟小周的第4回/)
  assert.doesNotMatch(found.text, /老方/)
  assert.equal('note' in found, false)
  assert.equal(call('memory_search', { query: '第4回', who: null }).status, 'ok')
  assert.equal(call('memory_search', { query: '第4回', who: '小满' }).status, 'none')
  const none = call('memory_search', { query: '第4回', who: ['小满'] })
  assert.deepEqual([none.status, none.note], ['none', '要看跟对方最近的几件，用 memory_read，带上同样的 who。'])
  assert.equal(call('memory_read', { whom: ['小周'] }).ok, false)
})

test('编号列不能漏一格，末尾和中间也一样', (t) => {
  const { dir, put, call } = mcp(t)
  const id = put('蓝桥甲', '甲')
  put('蓝桥乙', '乙')
  for (const personId of [Array(1), ['甲', ,], ['甲', , '乙'], [undefined]]) {
    const opts = { personId }
    assert.throws(() => readTimeline(dir, opts), { code: 'INVALID_INPUT' })
    assert.throws(() => recall(dir, '蓝桥', opts), { code: 'INVALID_INPUT' })
    assert.throws(() => searchMemory(dir, '蓝桥', { allows: everyone, personId }), { code: 'SEARCH_ARG_INVALID' })
    for (const name of ['memory_read', 'memory_recall', 'memory_search']) {
      assert.equal(call(name, { who: personId, ...(name === 'memory_read' ? {} : { query: '蓝桥' }) }).ok, false)
    }
  }
  assert.deepEqual(readTimeline(dir, { personId: ['甲', '甲'] }).rows.map(r => r.id), [id])
})

test('零条也核对 who，但不附碰词提醒', (t) => {
  const { put, call } = mcp(t)
  const id = put('开会', '乙', null, { unfinished: '带雨具', remindWhen: ['雨伞'] })
  const ask = (who, limit = 0) => call('memory_recall', { query: '雨伞', limit, ...(who && { who }) })
  assert.equal(ask(['乙'], 1).reminder.id, id)
  for (const who of [undefined, ['乙']]) assert.deepEqual(ask(who), { ok: true, items: [] })
  assert.equal(ask(['乙', ' ']).ok, false)
})

test('按人查重看的是同一批人，有一边没标照常比', (t) => {
  const { call } = mcp(t, { similarCheck: true })
  const text = '明天下午的体检约好了，地点还是上次的西门'
  const write = who => call('memory_write', { text, ...(who && { who }) })
  const a = write(['甲'])
  const b = write(['乙'])
  assert.ok(b.id && !b.similar)
  const both = write(['甲', '乙'])
  assert.ok(both.id)
  assert.equal(write(['乙', '甲']).similar.id, both.id)
  assert.equal(write(['甲']).similar.id, a.id)
  assert.equal(write().similar.text, text)
  const { call: plain } = mcp(t, { similarCheck: true })
  const first = plain('memory_write', { text })
  assert.equal(plain('memory_write', { text, who: ['甲'] }).similar.id, first.id)
})

test('旧库重号，翻得到乙时只说这次没匹配上', (t) => {
  const { dir, put, call } = mcp(t)
  const id = put('甲的旧事', '甲')
  put('乙的旧事', '乙')
  const file = path.join(dir, 'self-experience.jsonl')
  fs.writeFileSync(file, loadAll(dir).map(r => JSON.stringify({ ...r, id }) + '\n').join(''))
  const who = ['乙']
  assert.equal(call('memory_read', { who }).items[0].text, '乙的旧事')
  const ask = who => call('memory_recall', { who, query: '雨伞' })
  assert.equal(ask(['甲']).note, LATEST)
  assert.match(ask(['丙']).note, /^没有哪条写着是跟「丙」的。/)
  assert.equal(ask(who).note, '这次没有找到相关的经历。可以说不确定，或者请对方补充，但不要编造。')
})

test('按人翻的时候，依据里没写跟谁的留着，写明是别人的剪掉；导出两样都不带', (t) => {
  const { dir, put } = store(t)
  const draft = put('自己打的草稿')
  const other = put('老方说的悄悄话', 'fang')
  const id = put('跟小周说起河边的灯', 'zhou', null, { refs: [draft, other] })
  for (const row of [readTimeline(dir, { personId: 'zhou' }).rows[0], recall(dir, '河边的灯', { personId: 'zhou' })[0]]) {
    assert.equal(row.id, id)
    assert.deepEqual(row.then.refs, [draft])
    assert.match(JSON.stringify(row), /自己打的草稿/)
    assert.doesNotMatch(JSON.stringify(row), /悄悄话/)
  }
  assert.doesNotMatch(JSON.stringify(exportMemory(dir, { personId: 'zhou' })), /草稿|悄悄话/)
  assert.deepEqual(loadAll(dir).find((row) => row.id === id).then.refs, [draft, other])
})

test('旧格式的行换过来没留人名：说不准是谁的，按人翻时不附带', (t) => {
  const { dir, put } = store(t)
  fs.writeFileSync(path.join(dir, 'self-experience.jsonl'), JSON.stringify({ id: 'other_id', at: '2026-01-01T01:00:00Z', day: '2026-01-01', source: 'own-time', author: 'self', personId: 'fang', text: '紫色雨伞' }) + '\n')
  const old = loadAll(dir)[0].id
  put('跟小周说起河边的灯', 'zhou', null, { refs: [old] })
  for (const got of [readTimeline(dir, { personId: 'zhou' }), recall(dir, '河边的灯', { personId: 'zhou' })]) assert.doesNotMatch(JSON.stringify(got), /紫色雨伞/)
  assert.match(JSON.stringify(readTimeline(dir)), /紫色雨伞/)
})
