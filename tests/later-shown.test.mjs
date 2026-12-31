// 约好的事后来取消了：短的那几处（memory、醒来、自动递的未完事项）也得把后来那笔一起递，不能只剩前半句
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as core from '../packages/core/index.js'

const { selfExperience: exp, selfMemory: memory, waking, activeMemory } = core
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

test('想过好几次的：摆最近一次，说清一共几次；只写了感觉的那笔不算', t => {
  const { data, dir } = vault(t, ['小林说可能要改天。', OFF, ''])
  const want = '（后来想过 2 次，最近一次：' + OFF + '）'
  assert.ok(memory.renderBlock(memory.recall(dir, '')).includes(want))
  assert.equal(waking.buildWakingBlock(data, 'private_1', { now: NOW }).split(want).length, 3)
  assert.match(memory.renderBlock(memory.recall(dir, ''), { lang: 'en' }), /\(2 later thoughts, latest: /)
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

test('自动递的：标了想象的后来不当真事带出来；后来那笔带换行也顶不到行首', async t => {
  const label = '（想象）'
  const imagined = await wake(vault(t, [label + '灯会改到了月亮上。']).dir)
  assert.ok(!imagined.block.includes('月亮上'), imagined.block)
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
