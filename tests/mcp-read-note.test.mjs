// memory_read 点名找不到时的 note 跟着 lang 走：中文原样不变，英文给英文。
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTools } from '../packages/core/bin/mcp.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { addExperience, setSealed } from '../packages/core/lib/self-experience.js'
import { tmpDir, safeRemove } from './_safety.mjs'

const read = (dir, lang) => buildTools({ mem: dir, data: dir, lang }).find((x) => x.name === 'memory_read')

function store(t) {
  const dir = tmpDir()
  t.after(() => safeRemove(dir))
  return { dir, id: addExperience(dir, { text: '下午去河边看了灯塔，风很大。' }).id }
}

test('memory_read 点名的 id 找不到：note 按 lang 给，没给 lang 时走中文', (t) => {
  const { dir } = store(t)
  assert.equal(read(dir, 'zh').run({ id: 'exp_nothere' }).note, '找不到这条经历：exp_nothere')
  assert.equal(read(dir, undefined).run({ id: 'exp_nothere' }).note, '找不到这条经历：exp_nothere')
  assert.equal(read(dir, 'en').run({ id: 'exp_nothere' }).note, 'No experience found with this id: exp_nothere')
})

test('memory_read 翻回那天这条还没写：note 按 lang 给', (t) => {
  const { dir, id } = store(t)
  assert.equal(read(dir, 'zh').run({ id, asOf: '2020-01-01' }).note, '截至 2020-01-01 还没有这条经历。')
  assert.equal(read(dir, 'en').run({ id, asOf: '2020-01-01' }).note, 'There is no such experience as of 2020-01-01.')
})

test('memory_read 被条数或日期筛掉时不说 id 不存在', (t) => {
  const { dir, id } = store(t)
  for (const filter of [{ limit: 0 }, { to: '2000-01-01' }, { from: '9999-01-01' }]) {
    assert.deepEqual(read(dir, 'en').run({ id, ...filter }), { ok: true, items: [] })
  }
})

test('memory_recap 不把零天当成默认的七天', (t) => {
  const { dir } = store(t)
  const recap = buildTools({ mem: dir }).find(x => x.name === 'memory_recap')
  assert.equal(recap.run({}).recap.days, 7)
  assert.throws(() => recap.run({ days: 0 }), /days/)
})

test('memory_read 找得到时不带 note', (t) => {
  const { dir, id } = store(t)
  for (const lang of ['zh', 'en']) {
    const res = read(dir, lang).run({ id })
    assert.equal(res.items.length, 1, lang)
    assert.equal(res.note, undefined, lang)
  }
})

test('memory_read 列出场景、原话和出处，长引文标明截短，点名能读全', t => {
  const { dir, id } = store(t)
  const quote = { text: '请改走北门。', source: '门口告示' }
  const short = addExperience(dir, { text: '他说了下面这句', scene: '下雨', quote })
  const long = addExperience(dir, { text: '附原话', quote: { ...quote, text: '甲'.repeat(199) + '🌊尾句' } })
  const tool = read(dir, 'zh')
  const items = tool.run({}).items
  const item = key => items.find(x => x.id === key)
  assert.equal('quote' in item(id), false)
  assert.equal('scene' in item(id), false)
  assert.deepEqual(item(short.id).quote, quote)
  assert.equal(item(short.id).scene, '下雨')
  assert.deepEqual(item(long.id).quote, { text: '甲'.repeat(199), source: quote.source, truncated: true })
  assert.match(tool.run({ id: long.id }).items[0].view, /🌊尾句/)
})

test('醒来和回顾标出另有原话，不能从摘要或列表看到封存、撤回的内容', t => {
  const data = tmpDir()
  t.after(() => safeRemove(data))
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  const row = addExperience(mem, { text: '他说了下面这句', quote: '走北门', scene: '雨里' })
  const file = path.join(mem, 'self-experience.jsonl')
  const entry = JSON.parse(fs.readFileSync(file, 'utf8'))
  entry.at = yesterday.toISOString()
  entry.day = yesterday.toLocaleDateString('sv-SE')
  fs.writeFileSync(file, JSON.stringify(entry) + '\n')
  const hidden = () => addExperience(mem, { text: '隐去', quote: '暗号', scene: '阁楼' }).id
  setSealed(mem, { id: hidden(), sealed: true })
  assert.ok(eraseExperience(mem, { id: hidden(), actor: 'self', reason: 'test' }).ok)
  const tools = buildTools({ mem, data })
  const call = name => tools.find(tool => tool.name === name).run({})
  const recap = call('memory_recap')
  const waking = call('memory_waking')
  assert.doesNotMatch(JSON.stringify([call('memory_read'), recap, waking]), /隐去|暗号|阁楼/)
  for (const text of [recap.text, waking.block]) {
    assert.match(text, /另有引文/)
    assert.doesNotMatch(text, /场景/)
    assert.ok(text.includes(row.id))
  }
})
