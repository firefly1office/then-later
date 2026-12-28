// limitByOrigin：limit 数的是出处，不是条数。全是虚构材料，只写系统临时目录。
import test from 'node:test'
import assert from 'node:assert/strict'

import { searchMemory } from '../packages/core/lib/memory-search.js'
import { searchRows } from '../packages/core/lib/search-core.js'
import { createServer } from '../packages/core/bin/mcp.mjs'
import { hide, iso, pair, rec, run, tmp, writeStore } from './_memory-search-helpers.mjs'

const allows = () => true
const line = (id, text, min, refs = [], state = null) => rec(id, text, { min, then: { refs, state } })
const query = '周六的排练在哪'
const source = line('exp_src', '阿禾说周六的排练在杏桥仓库。', 10)
const echoes = (from = () => 'exp_src') => ['周六排练在杏桥仓库，记着。', '又看了一眼，周六的排练在杏桥仓库。', '周六排练的地方是杏桥仓库。', '想起周六要去杏桥仓库排练。']
  .map((text, i) => line('exp_r' + i, text, 20 + i, [from(i)]))
const fix = (refs = []) => line('exp_fix', '阿禾说仓库漏雨，周六改去桐苑。', 60, refs)
const ids = (result) => result.items.flatMap((item) => item.records.map((record) => record.id)).sort()
const rankOf = (result, id) => result.items.find((item) => item.records.some((record) => record.id === id))?.rank
const store = (t, exp) => writeStore(tmp(t), { exp })
const NOTE = /名次一样的几条都从同一条记录来|Records with the same rank go back to one record/
const tied = (result) => new Set(result.items.map((item) => item.rank)).size < result.items.length

test('同一句话复述四次，只占一个名次，更正排到第二；原来搜得到的都还在', (t) => {
  for (const from of [() => 'exp_src', (i) => i ? 'exp_r' + (i - 1) : 'exp_src']) {
    const dir = store(t, [source, ...echoes(from), fix()])
    const before = searchMemory(dir, query, { allows, limit: 3 })
    const after = searchMemory(dir, query, { allows, limit: 3, limitByOrigin: true })
    assert.equal(rankOf(before, 'exp_fix'), undefined)
    assert.equal(rankOf(after, 'exp_fix'), 2)
    for (const id of ids(before)) assert.equal(rankOf(after, id), 1, id)
    assert.match(after.text, /名次一样的几条都从同一条记录来/)
    assert.doesNotMatch(before.text, /名次一样的几条/)
  }
})

test('更正自己引用了原话：跟原话共用名次，不会被当成复述略过', (t) => {
  const dir = store(t, [source, ...echoes(), fix(['exp_src'])])
  for (const limit of [1, 3]) {
    const found = searchMemory(dir, query, { allows, limit, limitByOrigin: true })
    assert.equal(rankOf(found, 'exp_fix'), 1)
  }
})

test('引用链中间那条不占名次也跟得过去：助手说的，或者跟问的不沾边', (t) => {
  for (const speaker of ['assistant', 'user']) {
    const dir = store(t, [line('exp_a', '周六七点在琴行排练 rehearsal', 10), line('exp_b', '好的，记下了', 20, ['exp_a'], { speaker }),
      line('exp_c', '周六的排练取消了 rehearsal', 30, ['exp_b']), line('exp_d', '排练用的谱子落在车上了，回头得去拿 rehearsal', 40)])
    for (const [lang, ask] of [['zh', '周六 排练'], ['en', 'rehearsal']]) {
      const found = searchMemory(dir, ask, { allows, lang, limit: 2, limitByOrigin: true })
      const ranks = Object.fromEntries(found.items.map((item) => [item.records[0].id, item.rank]))
      assert.equal(ranks.exp_a, ranks.exp_c, speaker + lang)
      assert.deepEqual(Object.keys(ranks).sort(), ['exp_a', 'exp_c', 'exp_d'], speaker + lang)
    }
  }
  // 助手那条引用了两条、标了 episode，链就断在它那儿；宿主不给看它，引用它的也看不见
  const said = (refs, more) => line('exp_b', '好的，记下了', 20, refs, { speaker: 'assistant', ...more })
  const ask = (b, more) => {
    const rows = [line('exp_a', '周六七点排练', 10), line('exp_o', '周六还要排练合唱', 15), b, line('exp_c', '周六的排练取消了', 30, ['exp_b'])]
    const found = searchMemory(store(t, rows), '周六 排练', { allows, limit: 5, limitByOrigin: true, ...more })
    return Object.fromEntries(found.items.map((item) => [item.records[0].id, item.rank]))
  }
  assert.equal(ask(said(['exp_a'])).exp_c, ask(said(['exp_a'])).exp_a)
  for (const b of [said(['exp_a', 'exp_o']), said(['exp_a'], { episode: '周六那段' })]) assert.deepEqual(Object.values(ask(b)).sort(), [1, 2, 3])
  assert.deepEqual(Object.keys(ask(said(['exp_a']), { allows: (row) => row.id !== 'exp_b' })).sort(), ['exp_a', 'exp_o'])
})

test('最晚看写着的时间，不看在文件里的先后', (t) => {
  const dir = store(t, [source, line('exp_late', '周六的排练改到桐苑了，在那边等。', 50, ['exp_src']), line('exp_early', '周六的排练，记着带谱子。', 20, ['exp_src'])])
  assert.deepEqual(ids(searchMemory(dir, query, { allows, limit: 1, limitByOrigin: true })), ['exp_late', 'exp_src'])
  // 原文另记了说话的时间，就看那个
  const said = store(t, [source, line('exp_late', '周六的排练改到桐苑了，在那边等。', 20, ['exp_src'], { at: iso(50) }), line('exp_early', '周六的排练，记着带谱子。', 30, ['exp_src'])])
  assert.deepEqual(ids(searchMemory(said, query, { allows, limit: 1, limitByOrigin: true })), ['exp_late', 'exp_src'])
})

test('「名次一样」那句：交回的里头真有并列才写，也只在那时才占字数，一个字都不差', () => {
  const size = (found) => [...found.text].length
  for (const lang of ['zh', 'en']) {
    const ask = (rows, limit, maxChars = 2000) => searchRows(rows, '排练', { lang, limit, maxChars, limitByOrigin: true })
    const pair = (a, b) => [line('exp_top', '排练 ' + '甲'.repeat(a), 10), line('exp_next', '排练 ' + '乙'.repeat(b), 20, ['exp_top'])]
    const both = size(ask(pair(1, 1), 2, null)) - 2
    // 两条连那句一起正好 2000 字：都交；多一个字：只交一条，交全的，不写那句
    for (const b of [1, 40, 400, 900, 1300]) for (let over = -3; over <= 130; over++) {
      const found = ask(pair(2000 - both - b + over, b), 2)
      const where = `${lang} ${b} ${over}`
      assert.equal(found.items.length, over > 0 ? 1 : 2, where)
      assert.equal(NOTE.test(found.text), over <= 0, where)
      assert.ok(found.items.every((item) => !item.records[0].truncated), where)
      assert.equal(found.status, over > 0 ? 'partial' : 'ok', where)
      assert.equal(found.moreGroups, over > 0 ? 1 : 0, where)
      if (over <= 0) assert.equal(size(found), 2000 + over, where)
      assert.ok(size(found) <= 2000, where)
    }
    // 引用它的那条连那句放不下，就跳过它，接着放别的出处
    const three = (n) => [line('exp_top', '排练 甲', 10), line('exp_next', '排练 ' + '乙'.repeat(n), 20, ['exp_top']), line('exp_else', '排练 ' + '丙'.repeat(n), 5)]
    const seen = new Set()
    for (let n = 1100; n < 1990; n++) {
      const found = ask(three(n), 2)
      assert.ok(size(found) <= 2000, `${lang} ${n}`)
      assert.equal(NOTE.test(found.text), tied(found), `${lang} ${n}`)
      seen.add(ids(found).join())
    }
    assert.deepEqual([...seen], ['exp_next,exp_top', 'exp_else,exp_top', 'exp_top'], lang)
  }
})

test('走公开入口也一样：连那句一起正好放得下，两条都交，那句只印一次；少一个字，只交一条', (t) => {
  const dir = store(t, [line('exp_top', '排练 甲', 10), line('exp_next', '排练 ' + '乙'.repeat(2100), 20, ['exp_top'])])
  for (const lang of ['zh', 'en']) {
    const ask = (maxChars) => searchMemory(dir, '排练', { allows, lang, limit: 1, maxChars, limitByOrigin: true })
    const full = ask(null)
    const size = [...full.text].length
    for (const spare of [-1, 0, 1]) {
      const found = ask(size + spare)
      const fits = spare >= 0
      const where = `${lang} ${spare}`
      assert.equal(found.items.length, fits ? 2 : 1, where)
      assert.equal(found.text.split(NOTE).length - 1, fits ? 1 : 0, where)
      assert.ok([...found.text].length <= size + spare, where)
      if (fits) assert.deepEqual(found, full, where)
    }
  }
})

test('几条写在同一时刻：最晚的认文件里靠后的那条', (t) => {
  const at = { at: iso(10), day: iso(10).slice(0, 10) }
  const dir = store(t, [source, ...echoes(), fix(['exp_src'])].map((row) => ({ ...row, ...at })))
  assert.equal(rankOf(searchMemory(dir, query, { allows, limit: 1, limitByOrigin: true }), 'exp_fix'), 1)
})

test('库里没有引用，或者每条引用的都不一样：开不开一个样', (t) => {
  const plain = [source, ...echoes().map((row) => ({ ...row, then: { ...row.then, refs: [] } })), fix()]
  const apart = [...Array.from({ length: 4 }, (_, i) => line('exp_p' + i, '河边第' + i + '块石头', i)),
    ...echoes((i) => 'exp_p' + i), fix()]
  for (const rows of [plain, apart]) {
    const dir = store(t, rows)
    for (const lang of ['zh', 'en']) for (const limit of [1, 3, 10]) {
      assert.deepEqual(searchMemory(dir, query, { allows, lang, limit, limitByOrigin: true }), searchMemory(dir, query, { allows, lang, limit }))
    }
  }
})

test('MCP 没有这个参数：写了会报参数不对，不会悄悄不理', async (t) => {
  const dir = store(t, [source])
  for (const searchExtensions of [false, true]) {
    const server = createServer({ data: dir, mem: dir, readonly: true, profile: 'full', owner: false, lang: 'zh', searchExtensions })
    const call = async (more) => (await server({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'memory_search', arguments: { query, ...more } } })).result.structuredContent
    assert.equal((await call({})).ok, true)
    assert.equal((await call({ limitByOrigin: true })).ok, false)
  }
})

test('字数紧的时候，引用了原话的更正先放，不让给新进来的不大相关的记录', (t) => {
  const other = Array.from({ length: 12 }, (_, i) => line('exp_o' + i, '周六第' + i + '件杂事。' + '货单抄了又抄，'.repeat(24), i - 40))
  const dir = store(t, [...other, source, ...echoes(), fix(['exp_src'])])
  const found = searchMemory(dir, query, { allows, limit: 10, maxChars: 2000, limitByOrigin: true })
  assert.equal(found.status, 'partial')
  assert.equal(rankOf(found, 'exp_fix'), 1)
  assert.ok([...found.text].length <= 2000)
})

test('字数装不下全部重复：先放最对得上的和时间最晚的，挤掉的是中间的重复', (t) => {
  const long = (row, i) => ({ ...row, then: { ...row.then, text: row.then.text + ('第' + i + '页抄了一段货单。').repeat(36) } })
  const dir = store(t, [source, ...echoes(), fix(['exp_src'])].map(long))
  const found = searchMemory(dir, query, { allows, limit: 6, maxChars: 2000, limitByOrigin: true })
  assert.equal(found.status, 'partial')
  assert.equal(rankOf(found, 'exp_fix'), 1)
  assert.ok(found.moreGroups > 0)
})

test('什么算同一个出处：引用两条以上的、整段对话的各算各的；引用同一句的算一个', () => {
  const day = (id, text, min, refs, state) => ({ id, source: 'chat', at: iso(min), then: { text, refs, ...(state ? { state } : {}) }, later: [] })
  const ranks = (rows, limit = 20) => Object.fromEntries(searchRows(rows, '灯塔', { limit, limitByOrigin: true })
    .items.flatMap((item) => item.records.map((record) => [record.id, item.rank])))
  const base = [day('a', '灯塔亮了', 1), day('b', '灯塔灭了', 2)]
  const both = ranks([...base, day('c', '灯塔亮了又灭了', 3, ['a', 'b'])])
  assert.equal(new Set(Object.values(both)).size, 3)
  const talk = { episode: '灯塔那晚' }
  const chat = ranks([day('e1', '灯塔真高', 1, [], talk), day('e2', '灯塔真亮', 2, ['e1'], talk), day('n1', '想起灯塔真高', 3, ['e1']), day('n2', '又想起灯塔真高', 4, ['e1']), day('n3', '还想起灯塔真亮', 5, ['e2'])])
  assert.equal(chat.e1, chat.e2)
  assert.equal(chat.n1, chat.n2)
  assert.notEqual(chat.e1, chat.n1)
  // 对话里 e2 接着 e1 说，想起 e2 的跟想起 e1 的仍是两个出处
  assert.notEqual(chat.n3, chat.n1)
  // 助手说的话不进名次，照样可以是出处
  const said = { id: 's', source: 'chat', at: iso(0), then: { text: '灯塔三十米高', state: { speaker: 'assistant' } }, later: [] }
  const told = ranks([said, day('m1', '灯塔三十米', 1, ['s']), day('m2', '灯塔有三十米', 2, ['s'])])
  assert.deepEqual(told, { m1: 1, m2: 1 })
  // 真库里进不来的：引用绕成圈、引用自己、不是数组。不能死循环，也不能报错
  const odd = ranks([day('x', '灯塔一', 1, ['y']), day('y', '灯塔二', 2, ['x']), day('z', '灯塔三', 3, ['z']), day('w', '灯塔四', 4, 'x')])
  assert.equal(odd.x, odd.y)
  assert.equal(new Set(Object.values(odd)).size, 3)
})

test('随机语料：前 limit 组一条不少，名次连续，名次数不超过 limit，超不了预算，正好的预算不改结果', () => {
  let seed = 20261228
  const next = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n
  const words = ['灯塔', '渡船', '信鸽', '雾', '杏桥', '桐苑', 'lamp', 'ferry', '改到', '取消']
  let shared = 0
  let exact = 0
  for (let round = 0; round < 120; round++) {
    const rows = []
    for (let i = 0, n = 5 + next(60); i < n; i++) {
      const refs = i && next(3) ? Array.from({ length: 1 + (next(5) === 0) }, () => 'r' + next(i)) : []
      const state = next(6) ? undefined : { episode: '第' + next(3) + '段', speaker: next(3) ? 'user' : 'assistant' }
      rows.push({ id: 'r' + i, source: 'chat', at: next(9) ? iso(next(500)) : undefined, later: [],
        then: { text: Array.from({ length: 2 + next(6) }, () => words[next(words.length)]).join(next(2) ? '，' : ' ').repeat(1 + next(30)), refs, state } })
    }
    const lang = round % 2 ? 'zh' : 'en'
    const options = { limit: 1 + next(20), lang, later: true, packing: lang === 'en' ? 'top1whole' : 'v2' }
    const off = searchRows(rows, '灯塔 ferry 取消', { ...options, maxChars: null })
    const on = searchRows(rows, '灯塔 ferry 取消', { ...options, maxChars: null, limitByOrigin: true })
    assert.deepEqual(searchRows(rows, '灯塔 ferry 取消', { ...options, limitByOrigin: false }), searchRows(rows, '灯塔 ferry 取消', options))
    const got = new Set(ids(on))
    for (const id of ids(off)) assert.ok(got.has(id), id)
    const ranks = new Set(on.items.map((item) => item.rank))
    assert.ok(ranks.size <= options.limit)
    assert.deepEqual([...ranks].sort((a, b) => a - b), Array.from(ranks, (_, i) => i + 1))
    if (on.items.length > ranks.size) shared++
    const tight = searchRows(rows, '灯塔 ferry 取消', { ...options, maxChars: 2000, limitByOrigin: true })
    const length = [...tight.text].length
    assert.ok(length <= 2000)
    for (const found of [on, tight]) assert.equal(NOTE.test(found.text), tied(found))
    const whole = [...on.text].length
    if (whole >= 2000) {
      assert.equal(searchRows(rows, '灯塔 ferry 取消', { ...options, maxChars: whole, limitByOrigin: true }).text, on.text)
      exact++
    }
  }
  assert.ok(shared > 30 && exact > 30, `${shared} ${exact}`)
})

test('封存、撤回、看不见的记录，和引用它们的，不影响名次怎么数', (t) => {
  const secret = line('exp_h', '灯塔 鲸歌 zephyrine 周六排练', 5)
  const cites = line('exp_h2', '灯塔 周六排练 想起鲸歌', 6, ['exp_h'])
  const seen = [source, ...echoes(), fix()]
  const files = { exp: [hide(secret), hide(cites), ...seen], seal: [hide({ id: 'exp_h', at: iso(70), action: 'seal', day: iso(70).slice(0, 10) })] }
  const { A, B } = pair(t, files)
  for (const limit of [1, 2, 5]) for (const lang of ['zh', 'en']) {
    const [a, b] = [A, B].map((dir) => run(dir, query, { limit, lang, limitByOrigin: true }))
    assert.ok(b.items.length)
    assert.deepEqual(a, b)
  }
  // 别的会话里的，和引用它的
  const other = pair(t, { exp: [hide(rec('exp_k', '周六排练 鲸歌', { min: 5, chatKey: 'group:1', then: { state: null } })), hide(line('exp_k2', '周六排练 又想起鲸歌', 6, ['exp_k'])), ...seen] })
  // 撤回过的：编号写在墓碑的歧义键里也算
  const gone = pair(t, { exp: [hide(line('exp_g', '周六排练 鲸歌', 5)), hide(line('exp_g2', '周六排练 又想起鲸歌', 6, ['exp_g'])), ...seen],
    tomb: [hide({ v: 1, id: 'exp_old', ambiguousIds: ['exp_g'], at: iso(80), actor: 'test', reason: 'test', hash: '0'.repeat(64) })] })
  for (const { A, B } of [other, gone]) for (const limit of [1, 2, 5]) {
    const mine = { limit, limitByOrigin: true, allows: (row) => !row.chatKey }
    const [a, b] = [A, B].map((dir) => run(dir, query, mine))
    assert.ok(b.items.length)
    assert.deepEqual(a, b)
  }
})

test('库的内层也只认 true、false；意思那一半用上了，或者英文关着，那句说明都不会错', () => {
  const rows = [source, ...echoes(), fix()]
  for (const limitByOrigin of [1, 0, 'true', null]) assert.throws(() => searchRows(rows, query, { limitByOrigin }), { code: 'SEARCH_ARG_INVALID' })
  for (const lang of ['zh', 'en']) {
    const meaning = { query: [1, 0], same: true, known: true, of: () => [1, 0] }
    const near = searchRows(rows, query, { lang, limit: 3, limitByOrigin: true, meaning })
    assert.equal(near.vectors.used, true)
    assert.match(near.text, /按字面和意思找到|found by wording and meaning/)
    assert.match(near.text, NOTE)
    assert.doesNotMatch(searchRows(rows, query, { lang, limit: 3 }).text, NOTE)
  }
})

test('只认 true、false；英文、向量、连出处、问现在算哪个，都能一起用', (t) => {
  const dir = store(t, [source, ...echoes(), fix(['exp_src'])])
  for (const limitByOrigin of [1, 'true', {}, null]) assert.equal(run(dir, query, { allows, limitByOrigin }).error, 'SEARCH_ARG_INVALID')
  assert.deepEqual(run(dir, query, { allows, limitByOrigin: false }), run(dir, query, { allows }))
  const slot = { scope: 'club', subject: '排练', slot: '地点' }
  const found = searchMemory(dir, query, { allows, limit: 1, limitByOrigin: true, basisChars: 4000, asOf: iso(70),
    current: { ...slot, coverage: 'complete', maxChars: 4000, events: [{ ...slot, id: 'E', kind: 'confirm', source: 'exp_fix', at: iso(60), value: '桐苑' }] } })
  assert.equal(found.current.value, '桐苑')
  assert.equal(found.basis.delivery, 'complete')
  assert.ok(found.basis.edges.some((edge) => edge.from === 'exp_fix' && edge.to === 'exp_src'))
  const english = store(t, [line('exp_a', 'The rehearsal is at the old mill.', 1), line('exp_b', 'Still thinking the rehearsal is at the old mill.', 2, ['exp_a']),
    line('exp_c', 'Rehearsal at the old mill, noted again.', 3, ['exp_a']), line('exp_d', 'The mill flooded, so we meet at the library for the rehearsal instead.', 4)])
  const ask = (more) => searchMemory(english, 'where is the rehearsal at the mill', { allows, lang: 'en', limit: 2, ...more })
  assert.equal(rankOf(ask(), 'exp_d'), undefined)
  assert.equal(rankOf(ask({ limitByOrigin: true }), 'exp_d'), 2)
  assert.match(ask({ limitByOrigin: true }).text, /Records with the same rank go back to one record/)
  // 向量补不齐时照字面排，名次照样按出处数
  const near = searchMemory(dir, query, { allows, limit: 2, limitByOrigin: true, vector: [1, 0], embedKind: 'none' })
  assert.equal(near.vectors.used, false)
  assert.deepEqual(ids(near), ids(searchMemory(dir, query, { allows, limit: 2, limitByOrigin: true })))
})
