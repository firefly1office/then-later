// 约好的事后来取消了：短的那几处（memory、醒来、自动递的未完事项）也得把后来那笔一起递，不能只剩前半句
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as core from '../packages/core/index.js'
import { searchMemory, searchablePassages } from '../packages/core/lib/memory-search.js'

const { selfExperience: exp, selfMemory: memory, waking, activeMemory, memoryLayers, recap, factStore, book } = core
const NOW = new Date(2026, 2, 5, 9)
const ID = 'exp_later_a1'
const PLAN = '跟小林说好周六去看灯会。'
const OPEN = '周六跟小林去看灯会'
const OFF = '小林家里有事，周六的灯会取消了。'

function vault(t, notes = [OFF], extra = {}) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'later-shown-'))
  t.after(() => fs.rmSync(data, { recursive: true, force: true }))
  const dir = path.join(data, 'plugin-data', 'biomimetic-memory')
  fs.mkdirSync(dir, { recursive: true })
  const later = notes.map((thought, i) => ({ at: `2026-03-04T1${i}:00:00+08:00`, day: '2026-03-04', thought, ...(thought ? {} : { feeling: ['松了口气'] }) }))
  fs.writeFileSync(path.join(dir, 'self-experience.jsonl'),
    JSON.stringify({ id: ID, at: '2026-03-04T09:00:00+08:00', day: '2026-03-04', kind: '其它', then: { text: PLAN, unfinished: OPEN, ...extra }, later }) + '\n')
  return { data, dir }
}
const wake = (dir, lang) => activeMemory.createActiveMemory(dir, { chatKey: 'private_1', allows: () => true, port: 1, now: () => NOW.getTime(), lang })({ turn: 1, trigger: 'wake' })

test('memory：靠后来那笔找到的，后来那笔也摆出来', t => {
  const { dir } = vault(t)
  const block = memory.renderBlock(memory.recall(dir, '小林家里有事取消'))
  assert.ok(block.includes(PLAN) && block.includes('（后来想：' + OFF + '）'), block)
  assert.match(memory.renderBlock(memory.recall(dir, ''), { lang: 'en' }), /\(thought later: 小林家里有事，周六的灯会取消了。\)/)
})

test('想过好几次的：摆得下就都摆，后来补的闲话盖不住「取消了」；只写了感觉的那笔不算', t => {
  const { data, dir } = vault(t, ['小林说可能要改天。', '取消了', '照片存进相册了。', ''])
  const want = '（后来想：小林说可能要改天。取消了；照片存进相册了。）'
  assert.ok(memory.renderBlock(memory.recall(dir, '取消')).includes(want), memory.renderBlock(memory.recall(dir, '取消')))
  assert.equal(waking.buildWakingBlock(data, 'private_1', { now: NOW }).split(want).length, 3)
  assert.match(memory.renderBlock(memory.recall(dir, ''), { lang: 'en' }), /\(thought later: 小林说可能要改天。 取消了; 照片存进相册了。\)/)
  const many = vault(t, ['一'.repeat(50), '二'.repeat(50), '三'.repeat(50)])
  assert.ok(memory.renderBlock(memory.recall(many.dir, '')).includes('（后来想过 3 次，最近 2 次：' + '二'.repeat(50) + '；' + '三'.repeat(50) + '）'))
  assert.match(memory.renderBlock(memory.recall(many.dir, ''), { lang: 'en' }), /\(3 later thoughts, latest 2: 二/)
})

test('只在想通、先放下时顺手写了一句「取消了」的，也带出来；又拾起来的不带', t => {
  const { data, dir } = vault(t, [])
  exp.setUnfinishedState(dir, { id: ID, choice: 'done', note: '取消了，不用去' })
  for (const block of [memory.renderBlock(memory.recall(dir, '')), waking.buildWakingBlock(data, 'private_1', { now: NOW })]) assert.ok(block.includes(PLAN + '（后来想：取消了，不用去）'), block)
  assert.match(exp.renderTwoPart(exp.loadAll(dir)[0]), /想通了（.*），写了一句「取消了，不用去」/)
  assert.match(exp.renderTwoPart(exp.loadAll(dir)[0], { lang: 'en' }), /, with a note: "取消了，不用去"/)
  assert.match(book.renderBook(dir), /想通了（.*），写了一句「取消了，不用去」/)
  exp.setUnfinishedState(dir, { id: ID, choice: 'reopen', note: '又想去了' })
  assert.doesNotMatch(memory.renderBlock(memory.recall(dir, '')), /后来想/)
})

test('回顾：早就写过「取消了」、还没结掉的，列进没弄完的时候跟着说', t => {
  const { dir } = vault(t)
  const rc = recap.recap(dir, { days: 3, now: new Date(2026, 2, 20, 9) })
  assert.equal(rc.revised.length, 0)
  assert.ok(recap.renderRecap(rc).includes(OPEN) && recap.renderRecap(rc).includes('（后来想：' + OFF + '）'))
  assert.equal('laterNotes' in recap.recap(vault(t, []).dir, { days: 3, now: new Date(2026, 2, 20, 9) }).stillOpen[0], false)
})

test('事实那一行不念已经被换掉的旧值，旧的再多也挤不掉现在的', () => {
  const card = (value, extra = {}) => ({ kind: 'place', value, subject: '小禾', ...extra })
  const old = ['南城', '西城', '东城'].map(v => card(v, { supersededBy: 'x' }))
  const line = factStore.renderFactsLine([...old, card('北城')])
  assert.ok(line.includes('北城') && !/南城|西城|东城/.test(line), line)
  assert.equal(factStore.renderFactsLine(old), '')
})

test('memory：放不下后来那笔就整条不递，每一档字数都不只剩前半句', t => {
  const { dir } = vault(t)
  exp.addExperience(dir, { text: '灯会的票根夹在本子里。' })
  const items = memory.recall(dir, '')
  let whole = 0
  for (let maxChars = 1; maxChars <= 200; maxChars++) {
    const block = memory.renderBlock(items, { maxChars })
    assert.ok(block.length <= maxChars && block.isWellFormed(), maxChars + ' 字')
    if (!block.includes('跟小林')) continue
    assert.ok(block.includes(OFF.slice(0, -1)), maxChars + ' 字：' + block)
    whole++
  }
  assert.ok(whole > 50)
})

test('memory：后来有两笔，字数紧时先省前一笔，最近那笔「取消」不丢', t => {
  for (const speaker of [undefined, 'user']) for (const n of [1, 8, 15, 20, 43]) {
    const { dir } = vault(t, ['暂'.repeat(n), '取消'], { state: { speaker } })
    const items = memory.recall(dir, '')
    for (const [lang, room] of [['zh', 76], ['en', 160]]) {
      const block = memory.renderBlock(items, { lang, maxChars: room })
      assert.ok(block.includes('跟小林') && block.includes('取消'), lang + n + (speaker || '') + '：' + block)
    }
  }
})

test('memory：原话很长、字数又紧时，缩短原话也要带上「取消了」，不整条丢掉', t => {
  const { dir } = vault(t, ['取消了'])
  exp.addExperience(dir, { text: '灯笼会的安排：' + '先到渡口集合再一起走过去，'.repeat(6) })
  exp.reviseExperience(dir, { id: exp.loadAll(dir).at(-1).id, thought: '改期了' })
  const items = memory.recall(dir, '灯笼会')
  const block = memory.renderBlock(items, { maxChars: 80 })
  assert.match(block, /灯笼会的安排.*…（后来想：改期了）/)
  assert.ok(block.length <= 80)
})

test('memory：取消之后又写了几笔闲话，缩短原话时后来几笔一笔不少，不然整条不递', t => {
  const { dir } = vault(t, ['取消了', '伞还在我这儿', '灯挂到十五', '石阶在修'], { text: PLAN + '她负责带伞，我负责占位子，到时候在渡口的石阶那儿碰头，人多就去桥东头。' })
  const items = memory.recall(dir, '')
  let short = 0
  for (let maxChars = 1; maxChars <= 320; maxChars++) {
    const block = memory.renderBlock(items, { maxChars }), cut = /跟小林.*…（/.test(block)
    if (cut) { short++; assert.ok(['取消了', '伞还在', '灯挂到', '石阶'].every((s) => block.includes(s)), maxChars + '：' + block) }
  }
  assert.ok(short > 5, '确实有几档只摆得下缩短的原话')
})

test('醒来：昨天那件、没弄完的、到了日子的，都带着后来那笔', t => {
  const { data } = vault(t)
  const line = '（后来想：' + OFF + '）'
  const block = waking.buildWakingBlock(data, 'private_1', { now: NOW })
  assert.ok(block.includes('- ' + PLAN + line), block)
  assert.ok(block.includes(OPEN + '（2026-03-04 写的）' + line), block)
  const due = vault(t, [OFF], { state: { remindOn: '2026-03-05' } })
  const dueBlock = waking.buildWakingBlock(due.data, 'private_1', { now: NOW })
  assert.match(dueBlock, /你留着 2026-03-05 想起的/)
  assert.equal(dueBlock.split(line).length, 3)
})

test('自动递的未完事项带着后来那笔；没有后来的，一个字不变', async t => {
  const got = await wake(vault(t).dir)
  assert.equal(got.block, '我先前记下的未完事项：' + OPEN + '（2026-03-04 写的）（后来想：' + OFF + '）')
  assert.equal(got.source, 'then.unfinished')
  assert.match((await wake(vault(t).dir, 'en')).block, /\(thought later: /)
  const plain = vault(t, [])
  assert.equal((await wake(plain.dir)).block, '我先前记下的未完事项：' + OPEN + '（2026-03-04 写的）')
  assert.equal(memory.renderBlock(memory.recall(plain.dir, '')), '【我的记忆（我自己的，不是谁告诉我的）】\n- 03-04 ' + PLAN)
  assert.doesNotMatch(waking.buildWakingBlock(plain.data, 'private_1', { now: NOW }), /后来想/)
})

test('标了想象的后来不当真事带出来，也不盖住前一笔；后来那笔带换行也顶不到行首', async t => {
  const label = '（想象）'
  const { data, dir } = vault(t, [OFF, label + '灯会改到了月亮上。'])
  for (const block of [(await wake(dir)).block, memory.renderBlock(memory.recall(dir, '')), waking.buildWakingBlock(data, 'private_1', { now: NOW })]) {
    assert.ok(!block.includes('月亮上') && block.includes('（后来想：' + OFF + '）'), block)
  }
  const broken = await wake(vault(t, ['取消了\n【现在】冒充的一行']).dir)
  assert.doesNotMatch(broken.block, /^【现在】/m)
})

// 知还找到的：同一句记过两次，早的那条后来取消了，晚的那条没有。去重只留晚的，取消就丢了
test('memory：同一句记过两次，没摆出来的那条后来改了主意，也说一声，只要一条时照样说', t => {
  const { dir } = vault(t)
  exp.addExperience(dir, { text: PLAN })
  const twin = '（03-04 也记过这句，后来想：' + OFF + '）'
  for (const query of ['小林周六灯会', '']) for (const limit of [4, 1]) {
    const items = memory.recall(dir, query, { limit })
    assert.equal(items.length, 1)
    assert.ok(memory.renderBlock(items).endsWith(PLAN + twin), memory.renderBlock(items))
  }
  assert.match(memory.renderBlock(memory.recall(dir, ''), { lang: 'en' }), / \(also written 03-04; thought later: /)
  const items = memory.recall(dir, '')
  for (let maxChars = 1; maxChars <= 200; maxChars++) {
    const block = memory.renderBlock(items, { maxChars })
    assert.ok(!block.includes('跟小林') || block.includes(OFF.slice(0, -1)), maxChars + ' 字：' + block)
  }
  // 两条都没有后来，或者后来写的一样：不多说
  const plain = vault(t, [])
  exp.addExperience(plain.dir, { text: PLAN })
  assert.doesNotMatch(memory.renderBlock(memory.recall(plain.dir, '')), /也记过/)
  const again = exp.addExperience(dir, { text: PLAN })
  exp.reviseExperience(dir, { id: again.id, thought: OFF })
  assert.doesNotMatch(memory.renderBlock(memory.recall(dir, '')), /也记过/)
})

const seed = (dir, rows) => fs.writeFileSync(path.join(dir, 'self-experience.jsonl'), rows.map(([n, then, later = [], extra = {}]) => JSON.stringify({
  id: 'exp_later_b' + n, at: `2026-03-0${n}T09:00:00+08:00`, day: '2026-03-0' + n, kind: '其它', then: { text: PLAN, ...then },
  later: later.map(([day, thought]) => ({ at: day + 'T12:00:00+08:00', day, thought })), ...extra })).join('\n') + '\n')
const tail = (dir, query = '', opts) => memory.renderBlock(memory.recall(dir, query, { limit: 1 }), opts).split('\n').slice(1).join('\n')

test('同一句记过三次：附的是最近改的那一笔，不是日子最近的那一条', t => {
  const { dir } = vault(t)
  seed(dir, [[1, {}, [['2026-03-05', '取消了。']]], [2, {}, [['2026-03-02', '照常。']]], [3, {}, [['2026-03-03', '照常。']]]])
  assert.equal(tail(dir), '- 03-03 ' + PLAN + '（后来想：照常。）（03-01 也记过这句，更晚又想：取消了。）')
})

test('同一句记过两次、各改过主意：哪个主意在后，说得出来', t => {
  const { dir } = vault(t), [off, on] = ['取消了。', '照常。']
  seed(dir, [[1, {}, [['2026-03-05', off]]], [2, {}, [['2026-03-04', on]]]])
  const offLast = tail(dir), en = (query) => memory.renderBlock(memory.recall(dir, query, { limit: 1 }), { lang: 'en' })
  assert.match(offLast, /（后来想：照常。）（03-01 也记过这句，更晚又想：取消了。）$/)
  assert.match(en(''), /\(thought later: 照常。\) \(also written 03-01; thought even later: 取消了。\)$/)
  seed(dir, [[1, {}, [['2026-03-04', off]]], [2, {}, [['2026-03-05', on]]]])
  assert.match(tail(dir), /（后来想：照常。）（03-01 也记过这句，更早想过：取消了。）$/)
  assert.match(en(''), / \(also written 03-01; thought earlier: 取消了。\)$/)
  assert.deepEqual(memory.recall(dir, '')[0].sameTextLater, { id: 'exp_later_b1', day: '2026-03-01', laterNotes: [off], newer: false })
  const many = Array.from({ length: 3 }, (_, i) => ['2026-03-0' + (i + 2), String(i).repeat(60)])
  seed(dir, [[1, {}, many], [2, {}, [['2026-03-05', on]]]])
  assert.match(tail(dir), /也记过这句，更早想过 3 次，最近一次：2{60}）$/)
  assert.match(en(''), /; 3 earlier thoughts, latest: 2{60}\)$/)
  // 同一刻写的分不出先后，不乱说
  seed(dir, [[1, {}, [['2026-03-05', off]]], [2, {}, [['2026-03-05', on]]]])
  assert.match(tail(dir), /也记过这句，后来想：取消了。）$/)
  assert.equal('newer' in memory.recall(dir, '')[0].sameTextLater, false)
})

test('开头四百字一样、后面不一样的，不算同一句', t => {
  const { dir } = vault(t), same = '同'.repeat(400)
  seed(dir, [[1, { text: same + '甲场' }, [['2026-03-01', '甲场取消了。']]], [2, { text: same + '乙场', thought: '只查乙场' }]])
  assert.doesNotMatch(tail(dir, '只查乙场'), /甲场|也记过/)
})

test('另一条的日子坏了就不报日子；封存了那条，它的后来也不再带', t => {
  const { dir } = vault(t)
  seed(dir, [[1, {}, [['2026-03-01', OFF]], { day: '2026-99-88' }], [4, { thought: '本次' }]])
  const [item] = memory.recall(dir, '本次')
  assert.ok(memory.renderBlock([item]).endsWith('（另有一次 也记过这句，后来想：' + OFF + '）'))
  assert.equal(item.sameTextLater.id, 'exp_later_b1')
  assert.equal(exp.setSealed(dir, { id: 'exp_later_b1', sealed: true }).ok, true)
  assert.doesNotMatch(tail(dir, '本次'), /取消|也记过/)
})

test('后来那笔很长、取消写在末尾：几处都看得见末尾，也不多占行', async t => {
  const long = '原来打算去的。\n\n\n' + '路'.repeat(200) + '最后取消了'
  const { data, dir } = vault(t, [long])
  const blocks = [tail(dir), waking.buildWakingBlock(data, 'private_1', { now: NOW }), (await wake(dir)).block]
  for (const block of blocks) assert.match(block, /原来打算去的。 路+……路+最后取消了）/)
  assert.equal(blocks[2].split('\n').length, 1)
})

test('后来那笔太长、中间省掉的：后半截从一小句的开头起，「没有取消」不会剩下「取消」', async t => {
  const front = '灯会的事来回商量了好几遍', back = '，他说路上滑也不要紧，慢慢走就是了，到了先去桥头找个地方坐下来，等天黑透了再看那一排船'
  for (const [said, gap] of [['我们谁也没有取消', '，'], ['他说了一句 我没有取消', '。'], ['we have not cancelled it', '. ']]) for (let pad = 0; pad < 12; pad++) {
    const long = front + '，又绕回来'.repeat(14) + gap + said + back + '啊'.repeat(pad)
    const { dir } = vault(t, [long]), block = tail(dir)
    const kept = block.split('……')[1]
    assert.ok(kept.startsWith(said.split(' 我')[0]) || kept.startsWith('我没有取消') || !/取消|cancelled/.test(kept), block)
    assert.ok(block.length < 175, String(block.length))
  }
})

test('最近一笔是一大段闲话，前面那句短的「取消了」照样看得见', async t => {
  const chat = '照片洗出来了，' + '她翻着看了好一会儿，说那盏兔子灯最好看，'.repeat(8) + '改天再送一份过去。'
  const { data, dir } = vault(t, ['取消了', chat])
  for (const block of [tail(dir), waking.buildWakingBlock(data, 'private_1', { now: NOW }), (await wake(dir)).block]) {
    assert.match(block, /（后来想：取消了；照片洗出来了，[^）]*……[^）]*改天再送一份过去。）/)
  }
  // 再早还有的，照实说一共几次
  assert.match(tail(vault(t, ['长'.repeat(80), '取消了', chat]).dir), /（后来想过 3 次，最近 2 次：取消了；照片/)
  // 前一笔也长的，让不出位子，照旧只摆最近一笔，次数说清
  assert.match(tail(vault(t, ['长'.repeat(80), chat]).dir), /（后来想过 2 次，最近一次：照片洗出来了，/)
})

test('摆得下才算说全：截短了的原话、当时想、没弄完的事，都带省略号', t => {
  const text = '跟小林说好周六去看灯会，' + '路线他来定，'.repeat(12) + '后来他说不去了', open = '周六去看灯会，' + '票他来买，'.repeat(12) + '不去的话提前说'
  const { data, dir } = vault(t, [], { text, thought: '想'.repeat(41), unfinished: open })
  const cut = (s, n) => s.slice(0, n) + '…'
  assert.equal(tail(dir), '- 03-04 ' + cut(text, 70) + '（当时想：' + cut('想'.repeat(41), 40) + '）')
  fs.writeFileSync(path.join(dir, 'notes-to-tomorrow.jsonl'), JSON.stringify({ at: '2026-03-04T23:00:00+08:00', day: '2026-03-04', text: '留'.repeat(121) }) + '\n')
  const block = waking.buildWakingBlock(data, 'private_1', { now: NOW })
  assert.ok(block.includes(cut(text, 60)) && block.includes(cut(open, 50)) && block.includes(cut('留'.repeat(121), 120)), block)
  // 刚好摆得下的，一个字不多
  const whole = vault(t, [], { text: '灯'.repeat(70), thought: '想'.repeat(40), unfinished: '' })
  assert.equal(tail(whole.dir), '- 03-04 ' + '灯'.repeat(70) + '（当时想：' + '想'.repeat(40) + '）')
})

test('默认字数装不下全部时，先省「当时想」；太长的那条让开，后面短的照样递', t => {
  const { dir } = vault(t), note = '取消'.repeat(30), text = '约'.repeat(70)
  seed(dir, [[1, { text }, [['2026-03-01', note + '甲']]], [2, { text, thought: '想'.repeat(40) }, [['2026-03-02', note + '乙']]]])
  for (const [lang, thought] of [['zh', true], ['en', false]]) {
    const block = memory.renderBlock(memory.recall(dir, ''), { lang })
    assert.ok(block.length <= 320 && block.includes(text) && block.includes(note + '甲') && block.includes(note + '乙'), block)
    assert.equal(block.includes('想想'), thought, block)
  }
  const small = { text: '买茶', at: '2026-03-01' }
  const block = memory.renderBlock([memory.recall(dir, '')[0], small], { maxChars: 60 })
  assert.ok(block.includes('买茶') && block.endsWith('\n…') && !block.includes('约约'), block)
})

test('宿主自己拼的条目：缺的、写坏的栏不让它出错，也不盖掉已有的后来', () => {
  const item = { text: PLAN, at: '2026-03-04', later: '取消了' }
  for (const extra of [{}, { laterNotes: 7 }, { laterNotes: [] }, { laterNotes: null }, { laterNotes: [null, ' '] }, { sameTextLater: 7 }, { sameTextLater: { laterNotes: null } }]) {
    assert.ok(memory.renderBlock([{ ...item, ...extra }]).endsWith('- 03-04 ' + PLAN + '（后来想：取消了）'), JSON.stringify(extra))
  }
  assert.equal(memory.renderBlock([item], { maxChars: 0 }), '')
  const full = memory.renderBlock([item])
  assert.equal(memory.renderBlock([item, { text: '买茶' }], { maxChars: full.length }), full)
})

test('没有后来的条目，返回的栏跟以前一样', t => {
  const { dir } = vault(t, [])
  assert.deepEqual(Object.keys(memory.recall(dir, '')[0]), ['id', 'at', 'kind', 'text', 'thought', 'later', 'origin', 'author'])
})

test('自动递的，来消息那一路也带后来那笔；递的就是它时不重复', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  let target = ''
  globalThis.fetch = async (_url, { body }) => {
    const b = JSON.parse(body), q = JSON.parse(b.messages[1].content)
    let content = b.grammar?.includes('AB') ? 'B' : '1'
    if (!b.grammar) {
      const hit = (q.可引用字段 || q.记录).find(x => x.at(-1).includes(target))
      content = JSON.stringify({ answer: target, slot: '计划', claim: '去看灯会', actual: target, verdict: '成立', passage: hit[0] })
    }
    return Response.json({ choices: [{ message: { content }, logprobs: { content: [{ logprob: 0 }] } }] })
  }
  const { dir } = vault(t)
  seed(dir, [[4, { thought: '十分期待' }, [['2026-03-04', '再等等'], ['2026-03-05', '取消了']]]])
  const file = path.join(dir, 'self-experience.jsonl'), row = JSON.parse(fs.readFileSync(file, 'utf8'))
  row.later[1].feeling = ['松了口气']
  fs.writeFileSync(file, JSON.stringify(row) + '\n')
  for (const [text, needle, source] of [['小林灯会', '说好周六去看灯会', 'then.text'], ['后来怎么想', '再等等', 'later[0].thought'],
    ['后来怎么想', '取消了', 'later[1].thought'], ['后来什么感受', '松了口气', 'later[1].feeling[0]']]) {
    target = needle
    const ask = activeMemory.createActiveMemory(dir, { chatKey: 'private_1', allows: () => true, port: 1, now: () => NOW.getTime(),
      embed: async texts => texts.map(x => x === text || x.includes(needle) ? [1, 0] : [0, 1]) })
    const got = await ask({ turn: 1, trigger: 'message', text })
    assert.equal(got.source, source)
    assert.equal(got.block.split('取消了').length, 2, got.block)
  }
})

test('开头 400 字一样、后头不同的两件事都摆，取消了的那件带着后来那笔', t => {
  const { dir } = vault(t, [])
  const head = '开幕预约' + '松'.repeat(396)
  const off = exp.addExperience(dir, { text: head + '甲场' }).id
  exp.addExperience(dir, { text: head + '乙场' })
  exp.reviseExperience(dir, { id: off, thought: '甲场取消了' })
  const hits = memory.recall(dir, '开幕预约')
  assert.equal(hits.length, 2)
  assert.match(memory.renderBlock(hits), /甲场取消了/)
  exp.addExperience(dir, { text: head + '乙场' })
  assert.equal(memory.recall(dir, '开幕预约').length, 2, '一字不差的还是只摆一条')
})

test('最近一笔只写了感受：点开那条时，想法那行说真写过的那笔，一笔都没写就不摆空话', t => {
  const { dir } = vault(t, ['改到周日了', ''])
  const view = exp.renderTwoPart(exp.currentView(dir, ID))
  assert.match(view, /改到周日了/)
  assert.match(view, /松了口气/)
  const bare = vault(t, [''])
  const only = exp.renderTwoPart(exp.currentView(bare.dir, ID))
  assert.match(only, /松了口气/)
  assert.doesNotMatch(only, /undefined|你想过：|后来你想过/)
})

test('字数很紧时，放得下最近那句「取消」就不能只剩省略号', t => {
  const { dir } = vault(t, ['中间说过一些别的话，长长的，跟结果没什么关系，再多写几个字凑长一点', '取消'], { unfinished: undefined })
  const hits = memory.recall(dir, '')
  for (let maxChars = 320; maxChars >= 74; maxChars--) assert.match(memory.renderBlock(hits, { maxChars }), /取消）/, String(maxChars))
})

// 点细节、主动搜、分层读以前只看后来的想法。「取消了」写在想通、先放下的那句备注里，这几处就只剩约好
const CLOSED = '取消了，不用去'
function closed(t, { choice = 'done', note = CLOSED, notes = [], extra } = {}) {
  const made = vault(t, notes, extra)
  assert.equal(exp.setUnfinishedState(made.dir, { id: ID, choice, note }).ok, true)
  return made
}
const look = (dir, query, options) => searchMemory(dir, query, { allows: () => true, ...options })
const evidenceOf = (dir, query, options) => core.recallDetail(dir, query, options).candidates[0].evidence
const layersOf = (dir, layer = 'all') => memoryLayers.readLayers(dir, { layer, includeDay: true })[0]?.fields ?? []

test('点细节、主动搜、分层读：结掉时写的那句「取消了」都带上，写着是哪天的', t => {
  for (const choice of ['done', 'shelved']) {
    const { dir } = closed(t, { choice })
    const { at, day } = exp.loadAll(dir)[0].unfinishedState
    assert.deepEqual(evidenceOf(dir, '周六去看灯会').slice(1), [{ field: 'later.thought', at, day, text: CLOSED }])
    const found = look(dir, '灯会')
    assert.match(found.text, new RegExp('后来（' + day + ' \\d\\d:\\d\\d(?: UTC)?）想的：' + CLOSED))   // 机器在 UTC 时会写明时区
    assert.deepEqual(found.items[0].records[0].fields.at(-1), { kind: 'laterThought', text: CLOSED, laterIndex: 0, laterAt: at })
    assert.match(look(dir, '灯会', { lang: 'en' }).text, /Later \(.*\) thought: 取消了，不用去/)
    for (const layer of ['later', 'reflective', 'all']) {
      assert.deepEqual(layersOf(dir, layer).at(-1), { layer: layer === 'later' ? 'later' : 'reflective', source: 'unfinishedState.note', text: CLOSED, at, day })
    }
    assert.deepEqual([layersOf(dir, 'then'), layersOf(dir, 'working')], [[], []])
    const [event] = memoryLayers.visibleEvents(dir)
    assert.deepEqual([event.then.unfinished, event.later, event.unfinishedState.choice, event.unfinishedState.note], ['', [], choice, CLOSED])
  }
})

test('只在结掉时那句备注里写过的词，主动搜也找得到', t => {
  const { dir } = closed(t, { note: '作罢了，船停航' })
  assert.match(look(dir, '船停航').text, /周六去看灯会[^]*作罢了，船停航/)
  assert.deepEqual(searchablePassages(dir).map(p => p.text), [PLAN, '作罢了，船停航'])
})

test('备注没写、又拾起来了、那时候还没结、标了想象的，这几处都跟以前一样', t => {
  const plain = vault(t, []).dir
  const same = (dir, options) => {
    assert.deepEqual(evidenceOf(dir, '周六去看灯会', options), evidenceOf(plain, '周六去看灯会'))
    assert.deepEqual(look(dir, '灯会', options), look(plain, '灯会'))
    assert.deepEqual(memoryLayers.readLayers(dir, { layer: 'later', ...options }), [])
  }
  same(closed(t, { note: '' }).dir)
  same(closed(t, { note: '（想象）灯会挪到了月亮上' }).dir)
  const again = closed(t).dir
  same(again, { asOf: '2026-03-04' })
  exp.setUnfinishedState(again, { id: ID, choice: 'reopen', note: '又想去了' })
  same(again)
  assert.equal('unfinishedState' in memoryLayers.visibleEvents(again)[0], false)
})

test('结掉以后又补了想法的，照日子排；原来那几笔的编号不挪', t => {
  const { dir } = closed(t, { notes: ['小林说可能要改天。'] })
  const file = path.join(dir, 'self-experience.jsonl'), row = JSON.parse(fs.readFileSync(file, 'utf8'))
  row.later.push({ at: '2099-01-01T09:00:00+08:00', day: '2099-01-01', thought: '照片存进相册了。' })
  fs.writeFileSync(file, JSON.stringify(row) + '\n')
  const order = ['小林说可能要改天。', CLOSED, '照片存进相册了。']
  assert.deepEqual(look(dir, '灯会').items[0].records[0].fields.filter(f => f.kind === 'laterThought').map(f => [f.laterIndex, f.text]), order.map((text, i) => [i, text]))
  assert.deepEqual(layersOf(dir, 'later').map(f => [f.source, f.text]),
    [['later[0].thought', order[0]], ['unfinishedState.note', order[1]], ['later[1].thought', order[2]]])
  // 点细节：最近一笔想法和结掉时那句都附，谁也不挤掉谁
  assert.deepEqual(evidenceOf(dir, '周六去看灯会').slice(1).map(e => e.text), order.slice(1))
  const moved = closed(t, { notes: ['改到周日了。'], note: '去过了' }).dir
  assert.deepEqual(evidenceOf(moved, '周六去看灯会').slice(1).map(e => e.text), ['改到周日了。', '去过了'])
  // 就是在那句里找到的，不再附一遍
  const umbrella = closed(t, { extra: { text: '去店里取东西。' }, note: '雨伞是绿色的' }).dir
  assert.deepEqual(evidenceOf(umbrella, '雨伞是什么颜色？').map(e => e.text), ['雨伞是绿色的'])
})

// 先放下时写了改期，过几天随手一句「好了」，或者什么都没写，就结掉了
const MOVED = '老周住院了，改到三月'
function twice(t, states) {
  const made = vault(t, [])
  fs.writeFileSync(path.join(made.dir, 'unfinished-events.jsonl'), states.map(([choice, day, note]) => JSON.stringify({ id: ID, at: '2026-03-' + day + 'T12:00:00+08:00', day: '2026-03-' + day, choice, note })).join('\n') + '\n')
  return made
}

test('先放下时写过一句，结掉时只写「好了」、或者没写：前一句照样跟着，各是哪天的写清楚', async t => {
  for (const last of ['好了', '']) {
    const { data, dir } = twice(t, [['shelved', '04', MOVED], ['done', '05', last]])
    const want = [['unfinishedState.earlier[0].note', MOVED, '2026-03-04'], ...(last ? [['unfinishedState.note', last, '2026-03-05']] : [])]
    assert.deepEqual(layersOf(dir, 'later').map(f => [f.source, f.text, f.day]), want)
    assert.deepEqual(evidenceOf(dir, '周六去看灯会').slice(1).map(e => [e.text, e.day]), want.map(([, text, day]) => [text, day]))
    assert.match(look(dir, '灯会').text, /后来（2026-03-04 12:00(?: \+08:00)?）想的：老周住院了，改到三月/)
    assert.match(look(dir, '住院').text, /说好周六去看灯会/)
    const hint = '（后来想：' + [MOVED, last].filter(Boolean).join('；') + '）'
    for (const block of [memory.renderBlock(memory.recall(dir, '')), waking.buildWakingBlock(data, 'private_1', { now: NOW })]) assert.ok(block.includes(PLAN + hint), block)
    const [row] = exp.loadAll(dir), tail = (last ? '，写了一句「好了」' : '') + '；之前还写过「' + MOVED + '」（2026-03-04）'
    assert.ok(exp.renderTwoPart(row).includes('放下过，后来想通了（2026-03-05）' + tail), exp.renderTwoPart(row))
    assert.ok(book.renderBook(dir).includes('想通了（2026-03-05）' + tail), book.renderBook(dir))
    for (const text of [exp.renderTwoPart(row, { lang: 'en' }), book.renderBook(dir, { lang: 'en' })]) assert.ok(text.includes('; written before that: "' + MOVED + '" (2026-03-04)'), text)
    assert.deepEqual(row.unfinishedState.earlier, [{ at: '2026-03-04T12:00:00+08:00', day: '2026-03-04', choice: 'shelved', note: MOVED }])
  }
})

test('又拾起来以前写的不带；那时候还没写的不带；前面没写过的，跟以前一个字不差', t => {
  const again = twice(t, [['shelved', '02', MOVED], ['reopen', '03', '又想去了'], ['done', '05', '去过了']]).dir
  assert.deepEqual(layersOf(again, 'later').map(f => f.text), ['去过了'])
  const { dir } = twice(t, [['shelved', '04', MOVED], ['done', '06', '好了']])
  assert.deepEqual(memoryLayers.readLayers(dir, { layer: 'later', asOf: '2026-03-05' })[0].fields.map(f => [f.source, f.text]), [['unfinishedState.note', MOVED]])
  for (const states of [[['shelved', '04', ''], ['done', '05', '好了']], [['done', '05', '好了']]]) {
    const made = twice(t, states).dir, [{ unfinishedState }] = exp.loadAll(made)
    assert.deepEqual(Object.keys(unfinishedState), ['id', 'at', 'day', 'choice', 'note', 'history'])
    assert.match(book.renderBook(made), /想通了（2026-03-05），写了一句「好了」\n/)
  }
})

test('回顾：有了决定的那件，写过的那句「取消了」跟着说；没写过的不多一栏', t => {
  const settled = (dir, lang) => { const rc = recap.recap(dir, { days: 3, now: new Date(2026, 2, 6, 9) }); return [rc.settled[0], recap.renderRecap(rc, { lang })] }
  const [item, text] = settled(twice(t, [['shelved', '04', MOVED], ['done', '05', '取消了']]).dir)
  assert.deepEqual(item.laterNotes, [MOVED, '取消了'])
  assert.ok(text.includes('「' + OPEN + '」想通了（2026-03-05，' + ID + '）（2026-03-04 写的）（后来想：' + MOVED + '；取消了）'), text)
  assert.match(settled(twice(t, [['done', '05', '取消了']]).dir, 'en')[1], /figured out \(2026-03-05, exp_later_a1\).*\(thought later: 取消了\)/)
  assert.equal('laterNotes' in settled(twice(t, [['done', '05', '']]).dir)[0], false)
})

test('点细节：结掉时写过一句的，原话里的值不再当成定论', t => {
  const ask = dir => core.recallDetail(dir, '雨伞是什么颜色？')
  const umbrella = { text: '雨伞是蓝色的', unfinished: '去店里取雨伞' }
  assert.deepEqual([ask(vault(t, [], umbrella).dir)].map(r => [r.status, r.value]), [['supported', '蓝色']])
  const answer = ask(closed(t, { extra: umbrella, note: '取回来一看是绿的' }).dir)
  assert.deepEqual([answer.status, answer.value, answer.candidates[0].evidence.at(-1).text], ['related', null, '取回来一看是绿的'])
})

test('自动递的，来消息那一路也带结掉时那句；递的就是那句时不重复', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  let target = ''
  globalThis.fetch = async (_url, { body }) => {
    const b = JSON.parse(body), q = JSON.parse(b.messages[1].content)
    let content = b.grammar?.includes('AB') ? 'B' : '1'
    if (!b.grammar) {
      const hit = (q.可引用字段 || q.记录).find(x => x.at(-1).includes(target))
      content = JSON.stringify({ answer: target, slot: '计划', claim: '去看灯会', actual: target, verdict: '成立', passage: hit[0] })
    }
    return Response.json({ choices: [{ message: { content }, logprobs: { content: [{ logprob: 0 }] } }] })
  }
  const { dir } = closed(t, { notes: ['再等等'] })
  const earlier = twice(t, [['shelved', '04', MOVED], ['done', '05', CLOSED]]).dir
  for (const [dir0, text, needle, source] of [[dir, '小林灯会', '说好周六去看灯会', 'then.text'], [dir, '后来怎么想', CLOSED, 'unfinishedState.note'],
    [earlier, '小林灯会', '说好周六去看灯会', 'then.text'], [earlier, '后来怎么想', CLOSED, 'unfinishedState.note'], [earlier, '住院', MOVED, 'unfinishedState.earlier[0].note']]) {
    target = needle
    const ask = activeMemory.createActiveMemory(dir0, { chatKey: 'private_1', allows: () => true, port: 1, now: () => NOW.getTime(),
      embed: async texts => texts.map(x => x === text || x.includes(needle) ? [1, 0] : [0, 1]) })
    const got = await ask({ turn: 1, trigger: 'message', text })
    assert.equal(got.source, source)
    if (needle !== MOVED) assert.equal(got.block.split(CLOSED).length, 2, got.block)
    if (dir0 === earlier && needle !== CLOSED) assert.ok(got.block.includes(MOVED) && got.block.includes(CLOSED), got.block)
  }
})
