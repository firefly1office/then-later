// memory_read 点名找不到时的 note 跟着 lang 走：中文原样不变，英文给英文。
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTools } from '../packages/core/bin/mcp.mjs'
import { addExperience } from '../packages/core/lib/self-experience.js'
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
