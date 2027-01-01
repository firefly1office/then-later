import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildTools } from '../packages/core/bin/mcp.mjs'
import { buildCueTable } from '../packages/core/lib/cue-table.js'
import { surface } from '../packages/core/lib/injection.js'
import { loadAll, recall, renderTwoPart, setSealed } from '../packages/core/lib/self-experience.js'
import { rankAll } from '../packages/core/lib/search-core.js'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { safeRemove, tmpDir } from './_safety.mjs'

const CLI = fileURLToPath(new URL('../packages/core/bin/memory-cli.mjs', import.meta.url))

const at = n => '2025-08-0' + n + 'T08:00:00Z'
function row(id, text, when = 1, personId) {
  return { id, at: at(1), day: at(1).slice(0, 10), then: { text, state: { at: at(when), personId } }, later: [] }
}
function store(...rows) {
  const dir = tmpDir('related-')
  fs.writeFileSync(path.join(dir, 'self-experience.jsonl'), rows.map(r => JSON.stringify(r) + '\n').join(''))
  return dir
}
const chatKey = 'local:owner'
const ranker = 'related'
const ask = (dir, text, options) => surface(dir, { chatKey, text, ranker, ...options })
const find = (dir, query, options) => recall(dir, query, { ranker, ...options })
const zh = '芦湾码头夜航班次'
const en = 'willow ferry schedule'
const old = row('early', zh + '原定八点', 2, '澄')
const newer = row('later', '芦湾码头夜航改到九点', 4, '澄')

for (const n of [1, 3, 300]) test(n + ' 条时，中英文有实据才开口，技术名、客套话不够', () => {
  const r = { ...row('log', '晚餐后核对芦湾码头夜航班次。Willow ferry schedule on Lua dashboard.'), weight: 'important' }
  const dir = store(r, ...Array.from({ length: n - 1 }, (_, i) => row('p' + i, '陶艺展台上的蓝釉花盆第' + i + '号')))
  for (const q of ['芦湾码头夜航几点', 'Did we update the Willow ferry schedule?']) {
    assert.equal(ask(dir, q).id, r.id)
    assert.equal(find(dir, q, { mode: 'loose' })[0].id, r.id)
  }
  for (const q of ['今天怎么样', '晚餐吃什么', 'Lua 的闭包怎么实现', 'Why is Lua fast?', 'Have a wonderful day!', 'schedule', 'Lua Lua Lua', '码头码头']) {
    assert.equal(ask(dir, q).reason, 'no-hit', q)
    assert.deepEqual(find(dir, q, { mode: 'loose' }), [], q)
  }
})

test('200 字的长话，具体一处够用，孤零零一个词不够', () => {
  const dir = store(old)
  const long = q => '风吹过山冈，草叶微微摇动。'.repeat(20).slice(0, 200 - q.length) + q
  assert.equal(ask(dir, long(zh)).id, old.id)
  assert.equal(ask(dir, long('码头')).block, '')
})

test('两处相邻词只覆盖三个字，或只有一处整词和几个散字，都要拦', () => {
  const dir = store(row('s', '杏花村，早饭后取水，夜里归来'))
  for (const q of ['杏花村', '杏花和早夜']) assert.deepEqual(find(dir, q), [])
})

test('两个词要接住一半或遥遥领先，三词可以从长话里想起', () => {
  const a = row('a', 'indigo cabin'), b = row('b', 'indigo cabin')
  const q = 'indigo cabin lantern coast tide'
  assert.deepEqual(find(store(a, b), q), [])
  assert.equal(find(store(a, b), 'indigo cabin lantern coast')[0].id, 'a')
  assert.equal(find(store(a, row('c', 'green pearl')), q)[0].id, 'a')
  const c = row('c', 'indigo cabin lantern')
  assert.equal(find(store(c, { ...c, id: 'd' }), q + ' rain jacket')[0].id, 'c')
})

test('头名只有一个词就停，不能跳到别的经历', () => {
  const dir = store(row('top', 'marble marble marble'), row('b', 'otter lily'),
    row('c', 'otter'), row('d', 'lily'))
  const q = 'marble otter lily'
  const result = rankAll(loadAll(dir), q)
  assert.equal(result.groups[result.ranking[0]].records[0].row.id, 'top')
  assert.ok(result.groups[result.ranking[1]].score >= result.groups[result.ranking[0]].score / 2)
  assert.deepEqual(find(dir, q), [])
})

test('重要不能插队，空查询、零条和 mark 沿用召回规矩', () => {
  const dir = store({ ...row('near', 'willow ferry delay'), weight: 'important' },
    { ...row('exact', en), weight: 'minor' })
  assert.equal(ask(dir, en).id, 'exact')
  assert.deepEqual(find(dir, ' ', { context: en }), [])
  assert.deepEqual(find(dir, en, { limit: 0 }), [])
  assert.deepEqual(find(dir, en, { mark: true, limit: 1 }).map(x => [x.id, x.recalls]), [['exact', 1]])
  assert.equal(loadAll(dir)[1].recalls, 1)
})

test('按人、按当时筛完再排，保留后记和引用', () => {
  const a = row('a', '木雕样品放进纸箱', 1, ['湛', '翎'])
  a.then.refs = ['base']
  a.later = [{ at: at(3), thought: '深蓝珊瑚吊坠改用银扣' }, { at: at(4), thought: '已交付' }]
  const dir = store(row('base', '设计草稿'), a, { ...row('b', '深蓝珊瑚吊坠', 5, '湛'), at: at(5) })
  const q = '深蓝珊瑚吊坠'
  assert.deepEqual(find(dir, q, { asOf: at(2) }), [])
  const [hit] = find(dir, q, { personId: ['翎', '湛'] })
  assert.equal(hit.id, 'a')
  assert.equal(hit.refsInfo[0].text, '设计草稿')
  assert.equal(hit.later.length, 2)
  assert.equal(hit.matchedLater[0].thought, a.later[0].thought)
  assert.deepEqual(hit.matchedIn, ['later'])
  assert.match(renderTwoPart(hit), /银扣/)
  assert.equal(find(dir, q, { asOf: at(4) })[0].later.length, 2)
  assert.throws(() => find(dir, q, { personId: '' }))
})

test('封存按现在，撤回后不再出现，坏正文照实报错', () => {
  const dir = store(old, newer)
  assert.equal(setSealed(dir, { id: newer.id }).ok, true)
  assert.deepEqual(find(dir, zh, { asOf: at(5) }).map(x => x.id), [old.id])
  assert.doesNotMatch(ask(dir, zh).block, /九点/)
  assert.equal(eraseExperience(dir, { id: old.id, actor: 'self', reason: '撤回' }).ok, true)
  assert.equal(ask(dir, zh).block, '')
  const bad = store(row('bad', ''))
  for (const fn of [find, recall, ask]) assert.throws(() => fn(bad, zh), { code: 'EXPERIENCE_CORRUPT' })
})

test('同一身份的重复行能命中，不能配给自己，想起只记一次', () => {
  const dir = store(row('x', '落雨了'), { ...old, id: 'x' }, { ...newer, id: 'x' })
  const hit = find(dir, zh)[0]
  assert.equal(hit.duplicateOf, 'x')
  assert.equal(hit.then.text, old.then.text)
  const r = ask(dir, zh)
  assert.equal('also' in r, false)
  assert.ok(r.confirm())
  assert.equal(loadAll(dir)[0].recalls, 1)
})

test('同一件事只配较晚的一件，按发生时间摆，确认两遍也只各记一次', () => {
  const dir = store(newer, old, row('third', '芦湾码头夜航改成十点', 3, '澄'))
  const seen = {}, now = Date.now()
  const r = ask(dir, zh, { seen, now })
  assert.equal(r.id, old.id)
  assert.deepEqual(r.also, [newer.id])
  assert.ok(r.block.includes('八点') && r.block.indexOf('八点') < r.block.indexOf('九点'))
  assert.doesNotMatch(r.block, /十点|过时/)
  assert.deepEqual(seen, {})
  assert.ok(r.confirm() && r.confirm())
  assert.deepEqual(seen, { early: now, later: now })
  assert.deepEqual(loadAll(dir).map(x => x.recalls || 0), [1, 1, 0])
  assert.equal(ask(dir, zh, { seen, now: now + 86399999 }).reason, 'recently-shown')
  assert.equal(ask(dir, zh, { seen, now: now + 86400000 }).id, old.id)
})

test('两件各自查一天和聊天记录，另一件还能递', () => {
  const dir = store(newer, old)
  for (const [skip, keep] of [[old, newer], [newer, old]]) {
    for (const options of [{ seen: { [skip.id]: Date.now() } }, { history: [skip.then.text] }]) {
      const r = ask(dir, zh, options)
      assert.equal(r.id, keep.id)
      assert.equal('also' in r, false)
      assert.ok(!r.block.includes(skip.then.text))
    }
  }
})

test('确认前封存了另一件，不能只记头一件', () => {
  const dir = store(old, newer)
  const seen = {}, r = ask(dir, zh, { seen })
  setSealed(dir, { id: newer.id })
  assert.throws(() => r.confirm(), { code: 'EXPERIENCE_NOT_FOUND' })
  assert.equal(loadAll(dir)[0].recalls || 0, 0)
  assert.deepEqual(seen, {})
})

test('同时、早先、别人、另一话题不配；两条都够像也不能只看名次', () => {
  for (const other of [row('x', newer.then.text, 2, '澄'), row('y', newer.then.text, 1, '澄'), row('z', newer.then.text, 4, '绮')]) {
    assert.equal('also' in ask(store(old, other), zh), false)
  }
  const dir = store(row('boat', en, 1), row('post', 'willow parcel rates', 2))
  const q = en + ' parcel rates'
  assert.equal(find(dir, q).length, 2)
  assert.equal('also' in ask(dir, q), false)
})

test('群聊、守卫、留的提醒词仍在召回前，非法档位先报错', () => {
  const dir = store(old, newer, row('r', '正在修窗框'))
  const r = row('reminder', '钥匙要交还')
  Object.assign(r.then, { unfinished: '归还钥匙', state: { remindWhen: ['芦湾'] } })
  assert.equal(ask(dir, zh, { chatKey: 'group:harbor' }).reason, 'not-private')
  assert.equal(ask(dir, zh, { guard: () => false }).reason, 'vetoed')
  const chosen = ask(store(old, newer, r), zh)
  assert.equal(chosen.id, r.id)
  assert.equal(chosen.remind, '芦湾')
  assert.equal('also' in chosen, false)
  for (const ranker of ['verified', 'embed', 'bad', '', null, false]) {
    assert.throws(() => ask(dir, '', { ranker, chatKey: 'group:x' }), /ranker/)
  }
})

test('只算问到的词，分数和次序仍逐项一样', () => {
  const rows = [old, newer, row('d', 'Nila: silver candles 𠮷野'), row('e', 'Miro: silver candle'),
    row('f', 'Nila: 燃烧的蜡烛'), row('g', '蓝鲸渡口')]
  rows[0] = { ...old, later: [{ thought: 'candle wax' }] }
  for (const q of [zh, 'Nila candles', 'silver 蜡烛 𠮷野', '码头和蓝鲸']) {
    const full = rankAll(rows, q), compact = rankAll(rows, q, null, { queryOnly: true })
    assert.deepEqual(compact.ranking, full.ranking)
    assert.deepEqual(compact.groups.map(g => g.score), full.groups.map(g => g.score))
  }
})

test('一个汉字不会让 related 自动想起', () => {
  const dir = store(row('cat', '院子里有一只猫'))
  assert.deepEqual(find(dir, '猫'), [])
  assert.equal(ask(dir, '猫').reason, 'no-hit')
})

test('默认还是字面档，MCP 中英文可选 related，只有 surface 的新档配对', () => {
  const dir = store(old, newer)
  const json = obj => JSON.stringify(obj).replace(/- 现在时间：[^\\]+|- Current time: [^\\]+/g, '')
  const text = '码头'
  assert.equal(json(recall(dir, text)), json(recall(dir, text, { ranker: 'literal' })))
  assert.equal(json(surface(dir, { chatKey, text })), json(ask(dir, text, { ranker: 'literal' })))
  assert.equal(surface(dir, { chatKey, text }).id, recall(dir, text)[0].id)
  assert.equal(ask(dir, text).block, '')
  for (const ranker of ['literal', 'hybrid']) {
    const r = ask(dir, zh, { ranker })
    assert.equal(r.id, recall(dir, zh, { ranker, limit: 1 })[0].id)
    assert.equal('also' in r, false)
  }
  for (const lang of ['zh', 'en']) {
    const tool = buildTools({ mem: dir, data: dir, lang }).find(t => t.name === 'memory_recall')
    const opt = tool.inputSchema.properties.ranker
    assert.ok(opt.enum.includes('related'))
    assert.match(opt.description, /related/)
    assert.equal(json(tool.run({ query: text })), json(tool.run({ query: text, ranker: 'literal' })))
    assert.deepEqual(tool.run({ query: text, ranker }).items, [])
    assert.equal(tool.run({ query: zh, ranker }).items[0].id, old.id)
  }
})

test('两条英文经历都提到同一个地点和班次，先记下的那件发生得晚', () => {
  const a = { ...row('post', 'Willow ferry schedule starts at nine', 4), at: at(1) }
  const b = { ...row('prior', 'Willow ferry schedule starts at noon', 1), at: at(3) }
  const dir = store(a, b)
  const r = ask(dir, 'Willow ferry schedule noon', { lang: 'en' })
  assert.equal(r.id, 'prior')
  assert.deepEqual(r.also, ['post'])
  assert.ok(r.block.includes('noon') && r.block.indexOf('noon') < r.block.indexOf('nine'))
  assert.equal(r.block.match(/\[Then\]/g).length, 2)
})

test('另一个主题里只沾到相邻的两个词，不应当作同一件事', () => {
  for (const [first, second, query] of [
    ['碧螺湾灯塔', '碧螺湾栈桥', '碧螺湾灯塔和栈桥'],
    ['orchid mint valley', 'orchid mint forest', 'orchid mint valley forest'],
    ['elm oak pine birch maple', 'elm oak pine flax pear', 'elm oak pine birch maple flax pear']
  ]) {
    const dir = store(row('first', first), row('second', second, 2))
    assert.equal(find(dir, query).length, 2)
    assert.equal('also' in ask(dir, query), false)
  }
})

test('落后太远又只接住零星的词，不把同一个地方的两件事摆在一起', () => {
  const place = store(row('rent', '之前山城西湾房东退还押金'), row('trip', '去年去山城参加灯展住西湾旅店', 2))
  const r = ask(place, '之前山城西湾租房住址还有效吗')
  assert.equal(r.id, 'rent')
  assert.equal('also' in r, false)
  const dir = store(row('full', 'jade flute reed brass clay timber wine'), row('part', 'jade flute reed', 2))
  const q = 'jade flute reed brass clay timber wine'
  assert.deepEqual(find(dir, q).map(r => r.id), ['full'])
  assert.equal('also' in ask(dir, q), false)
})

test('混合档确实转给 hybrid，单个英文词不会让 related 开口', () => {
  const dir = store(row('x', 'A quiet evening at the bleachers'))
  const q = 'Where was the quiet evening at the bleachers?'
  assert.equal(ask(dir, q, { ranker: 'hybrid' }).id, 'x')
  assert.equal(ask(dir, 'bleachers').block, '')
  const family = store(row('visit', '外公帮我重新糊了风筝'))
  assert.equal(ask(family, '姥爷', { ranker: 'literal' }).block, '')
  assert.equal(ask(family, '姥爷', { ranker: 'hybrid' }).id, 'visit')
})

const maybe = (dir, text, options) => ask(dir, text, { unsure: true, ...options })
const loom = row('loom', '阿锦把织机搬到了北院', 2, '阿锦')
const stars = row('stars', 'Tessa packed binoculars for stargazing', 1, 'Tessa')
const withoutClock = block => block.replace(/^- (?:现在时间：|Current time: ).*$/gm, '')
const cases = [
  ['zh', loom, '织机', '织机搬到了北院', '【拿不准】这件旧事只沾了一点边，可能跟对方这句没关系。有关就用，没关系就当没看见，也别提。'],
  ['en', stars, 'binoculars', 'binoculars stargazing', "[Not sure] This older memory only loosely matches what was just said and may be unrelated. Use it if it fits. If not, ignore it and don't bring it up."]
]

test('拿不准只收布尔值，开启只许 related，空话、群聊和守卫之前就报错', () => {
  const dir = store(loom)
  const options = { chatKey: 'group:studio', text: '', guard: () => false }
  for (const unsure of [null, 0, 1, 'false', 'true', '', [], {}]) {
    assert.throws(() => surface(dir, { ...options, ranker, unsure }), /unsure/)
  }
  for (const other of [{}, { ranker: 'literal' }, { ranker: 'hybrid' }]) {
    assert.throws(() => surface(dir, { ...options, ...other, unsure: true }), /related/)
    for (const unsure of [false, undefined]) assert.equal(surface(dir, { ...options, ...other, unsure }).reason, 'vetoed')
  }
})

for (const [lang, item, weak, strong, line] of cases) {
  test(lang + ' 拿不准只加指定一行，默认和主动翻都不递', () => {
    const dir = store(item)
    const miss = { block: '', reason: 'no-hit' }
    assert.deepEqual(ask(dir, weak, { lang }), miss)
    assert.deepEqual(ask(dir, weak, { lang, unsure: false }), miss)
    const r = maybe(dir, weak, { lang })
    const { confirm, block, ...rest } = r
    assert.equal(typeof confirm, 'function')
    assert.deepEqual(rest, { id: item.id, reason: 'ok', unsure: true })
    assert.equal(withoutClock(block), line + '\n' + withoutClock(renderTwoPart(loadAll(dir)[0], { lang })))
    assert.deepEqual(find(dir, weak, { unsure: true }), [])
    const tool = buildTools({ mem: dir, data: dir, lang }).find(t => t.name === 'memory_recall')
    assert.equal('unsure' in tool.inputSchema.properties, false)
    assert.deepEqual(tool.run({ query: weak, ranker }).items, [])
  })

  test(lang + ' 拿不准确认只记专用键，满一天再递，当天真问仍能想起', () => {
    const dir = store(item)
    const seen = {}, now = Date.parse(at(5)), key = 'unsure:' + item.id
    const r = maybe(dir, weak, { lang, seen, now })
    const snapshot = () => fs.readdirSync(dir).map(name => [name, fs.readFileSync(path.join(dir, name))])
    const before = snapshot()
    assert.deepEqual(seen, {})
    assert.equal(r.confirm(), true)
    assert.deepEqual(seen, { [key]: now })
    assert.deepEqual(snapshot(), before)
    assert.equal(loadAll(dir)[0].recalls || 0, 0)
    assert.deepEqual(maybe(dir, weak, { seen, now: now + 86399999 }), { block: '', reason: 'recently-shown' })
    assert.equal(maybe(dir, weak, { seen, now: now + 86400000 }).unsure, true)
    const sure = maybe(dir, strong, { lang, seen, now: now + 3600000 })
    assert.equal(sure.id, item.id)
    assert.equal('unsure' in sure, false)
    assert.equal(sure.confirm(), true)
    assert.equal(loadAll(dir)[0].recalls, 1)
    assert.equal(seen[item.id], now + 3600000)
    assert.equal(maybe(dir, weak, { seen, now: now + 86400000 }).reason, 'recently-shown')
    const next = maybe(dir, weak, { seen, now: now + 90000000 })
    assert.equal(next.confirm(), true)
    assert.equal(r.confirm(), true)
    assert.equal(seen[key], now + 90000000)
  })

  test(lang + ' 拿不准也查原文，拿得准被挡不能换一件', () => {
    const dir = store(item, row('other', weak + ' workshop'))
    const now = Date.parse(at(5))
    const history = [{ content: [{ type: 'text', text: '…' + item.then.text }] }]
    assert.equal(maybe(dir, strong, { lang }).id, item.id)
    assert.deepEqual(maybe(dir, strong, { lang, history }), { block: '', reason: 'in-history' })
    assert.deepEqual(maybe(dir, strong, { lang, seen: { [item.id]: now }, now }), { block: '', reason: 'recently-shown' })
    assert.deepEqual(maybe(store(item), weak, { lang, history }), { block: '', reason: 'in-history' })
  })
}

test('拿不准只看头名，头名只中散字时不取第二名的整词', () => {
  const dir = store(row('garden', '桃花桂树梅林竹园荷塘'), row('cup', '陶瓷茶盏摆在桌上'))
  const query = '桃桂梅竹荷陶瓷'
  const { groups, ranking } = rankAll(loadAll(dir), query)
  assert.deepEqual(ranking.map(i => groups[i].records[0].row.id), ['garden', 'cup'])
  for (const text of [query, '陶', ' ', '松鼠']) {
    assert.deepEqual(maybe(dir, text), { block: '', reason: 'no-hit' })
  }
  assert.equal(maybe(dir, '陶瓷').id, 'cup')
})

test('拿不准就算对上两个整词也只递头名，不配后来那件', () => {
  const dir = store(row('one', 'cedar violin', 1, 'Sol'), row('two', 'cedar violin', 3, 'Sol'))
  const query = 'cedar violin winter concert tickets'
  assert.equal(ask(dir, query).reason, 'no-hit')
  const r = maybe(dir, query, { lang: 'en' })
  assert.equal(r.id, 'one')
  assert.equal(r.unsure, true)
  assert.equal('also' in r, false)
  assert.equal(r.block.match(/\[Then\]/g).length, 1)
  assert.deepEqual(maybe(dir, query, { history: ['cedar violin'] }), { block: '', reason: 'in-history' })
  assert.equal(maybe(dir, query, { seen: { 'unsure:one': Date.now() } }).reason, 'recently-shown')
})

test('拿不准也保留命中的后记，同组里另有过关的仍优先', () => {
  const first = { ...row('glass', '阿垣开始学吹玻璃'), later: [
    { at: at(2), thought: '试吹琥珀色的小碗' }, { at: at(3), thought: '月底收工' }
  ] }
  const r = maybe(store(first), '琥珀')
  assert.equal(r.unsure, true)
  assert.match(r.block, /试吹琥珀色的小碗/)
  assert.match(r.block, /月底收工/)
  const dir = store(first, row('glass', '琥珀吊坠改配银链'))
  const sure = maybe(dir, '琥珀吊坠')
  assert.equal('unsure' in sure, false)
  assert.match(sure.block, /配银链/)
  assert.deepEqual(maybe(dir, '琥珀吊坠', { history: ['琥珀吊坠改配银链'] }), { block: '', reason: 'in-history' })
  const duplicate = maybe(dir, '琥珀')
  assert.match(duplicate.block, /试吹琥珀色的小碗/)
  assert.doesNotMatch(duplicate.block, /配银链/)
})

test('拿不准开着也先递留的话，拿得准的配对和原来一样', () => {
  const note = row('note', '借的图纸要还')
  Object.assign(note.then, { unfinished: '还给阿锦', state: { remindWhen: ['织机'] } })
  const dir = store(loom, row('move', '阿锦把织机搬到了东院', 4, '阿锦'), note)
  for (const text of ['织机', '织机搬到了北院']) {
    const r = maybe(dir, text)
    assert.equal(r.id, note.id)
    assert.equal(r.remind, '织机')
    assert.equal('unsure' in r || 'also' in r, false)
  }
  const seen = { note: Date.now(), 'unsure:loom': Date.now(), 'unsure:move': Date.now() }
  const plain = ask(dir, '织机搬到了北院', { seen })
  const enabled = maybe(dir, '织机搬到了北院', { seen })
  assert.deepEqual(enabled.also, ['move'])
  assert.equal(withoutClock(enabled.block), withoutClock(plain.block))
  assert.deepEqual({ ...enabled, block: '', confirm: null }, { ...plain, block: '', confirm: null })
  assert.equal('unsure' in enabled, false)
})

test('拿不准不叠加线索提醒，也不占用拿得准的频控', () => {
  const dir = store(stars)
  const notes = []
  const cueGate = { allow: () => true, note: (...args) => notes.push(args) }
  const opts = { lang: 'en', cueTable: buildCueTable(loadAll(dir)), cueGate, turn: 7 }
  const weak = maybe(dir, 'binoculars', opts)
  assert.equal(weak.cue.cover, 1)
  assert.equal(weak.cue.hint, false)
  assert.equal(withoutClock(weak.block), withoutClock(maybe(dir, 'binoculars', { lang: 'en' }).block))
  assert.deepEqual(notes, [])
  const strong = maybe(dir, 'binoculars stargazing', opts)
  assert.equal(strong.cue.hint, true)
  assert.deepEqual(notes, [[strong.cue.hintKey, 7]])
  assert.equal(maybe(dir, 'binoculars', { ...opts, cueTable: buildCueTable([]), cuePrefilter: 'any' }).reason, 'no-cue')
})

test('拿不准也不递封存的，旧线索不泄露身份', () => {
  const dir = store(stars)
  const cueTable = buildCueTable(loadAll(dir))
  assert.equal(maybe(dir, 'binoculars').unsure, true)
  assert.ok(setSealed(dir, { id: stars.id }).ok)
  const r = maybe(dir, 'binoculars', { cueTable })
  assert.equal(r.reason, 'no-hit')
  assert.equal(r.block, '')
  assert.equal(r.cue.bestId, '')
  assert.equal('unsure' in r, false)
})

test('拿不准也不递已撤回的', () => {
  const dir = store(loom)
  assert.equal(maybe(dir, '织机').unsure, true)
  const file = path.join(dir, 'self-experience.jsonl')
  const original = fs.readFileSync(file)
  assert.ok(eraseExperience(dir, { id: loom.id, actor: 'self', reason: '撤回' }).ok)
  assert.equal(fs.statSync(file).size, 0)
  assert.deepEqual(maybe(dir, '织机'), { block: '', reason: 'no-hit' })
  // 撤回中途失败可能留下原文，墓碑仍应挡住它。
  fs.writeFileSync(file, original)
  assert.deepEqual(maybe(dir, '织机'), { block: '', reason: 'no-hit' })
})

test('拿不准也不进群聊', () => {
  assert.deepEqual(maybe(store(loom), '织机', { chatKey: 'group:studio' }), { block: '', reason: 'not-private' })
})

test('拿不准也尊重 guard 否决', () => {
  assert.deepEqual(maybe(store(stars), 'binoculars', { guard: () => false }), { block: '', reason: 'vetoed' })
})

test('命令行也收 related：够像才给，能带上轮话题，封存的要自己点名才翻', () => {
  const root = tmpDir('related-cli-')
  try {
    const dir = path.join(root, 'plugin-data', 'biomimetic-memory')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'self-experience.jsonl'), JSON.stringify(loom) + '\n')
    const run = (...args) => {
      const r = spawnSync(process.execPath, [CLI, 'recall', '--data', root, ...args], { encoding: 'utf8' })
      return { ...r, ids: r.status === 0 ? JSON.parse(r.stdout).items.map(x => x.id) : null }
    }
    const strong = ['--query', '织机搬到了北院', '--ranker', 'related']
    assert.deepEqual(run(...strong).ids, ['loom'])
    assert.deepEqual(run('--query', '织机', '--ranker', 'related').ids, [])
    assert.deepEqual(run('--query', '搬哪儿了', '--ranker', 'related', '--context', '织机搬到了北院').ids, ['loom'])
    assert.ok(setSealed(dir, { id: 'loom' }).ok)
    assert.deepEqual(run(...strong).ids, [])
    assert.deepEqual(run(...strong, '--sealed', 'true').ids, ['loom'])
    const bad = run('--query', '织机', '--ranker', 'nope')
    assert.notEqual(bad.status, 0)
    assert.match(bad.stdout + bad.stderr, /literal、hybrid、verified 或 related|literal, hybrid, verified or related/)
  } finally { safeRemove(root) }
})
