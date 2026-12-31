import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { before, after, vault } from './pair.mjs'

test('宿主存过旧 JSON，升级后能读旧字段，当前决定须重查', t => {
  const { data, mem } = vault(t)
  const a = before.selfExperience.addExperience(mem, { text: '同舟灯会周六开幕' })
  before.selfExperience.addExperience(mem, { text: '还有两只纸船' })
  assert.ok(before.selfExperience.reviseExperience(mem, { id: a.id, thought: '在河东见' }).ok)
  const host = path.join(data, 'host.json')
  const read = api => [api.loadExperiences(mem), api.recall(mem, '')]
  fs.writeFileSync(host, JSON.stringify(read(before.selfMemory)))
  const cached = JSON.parse(fs.readFileSync(host))
  const fresh = read(after.selfMemory)
  for (const [i, rows] of fresh.entries()) {
    assert.equal(rows.length, 2)
    assert.deepEqual(JSON.parse(JSON.stringify(rows)), rows)
    for (const row of rows) {
      const old = cached[i].find(r => r.id === row.id)
      assert.ok(old)
      for (const [k, v] of Object.entries(old)) assert.deepEqual(row[k], v, k)
      t.diagnostic([i, row.id === a.id ? '有后记' : '无后记', '整值相等', JSON.stringify(old) === JSON.stringify(row)].join(' '))
    }
    assert.match(after.selfMemory.renderBlock(cached[i]), /同舟灯会/)
  }
  assert.ok(after.selfExperience.reviseExperience(mem, { id: a.id, thought: '灯会取消了' }).ok)
  for (const [i, rows] of read(after.selfMemory).entries()) {
    assert.doesNotMatch(after.selfMemory.renderBlock(cached[i]), /取消/)
    assert.match(after.selfMemory.renderBlock(rows), /灯会取消了/)
  }
})

test('主条仍可见，同文来源已封存，不能只按主编号筛宿主缓存', t => {
  const { mem } = vault(t)
  const text = '下周去纸船展'
  const source = after.selfExperience.addExperience(mem, { text }, { now: new Date('2025-01-01T12:00:00Z') })
  const main = after.selfExperience.addExperience(mem, { text }, { now: new Date('2025-01-02T12:00:00Z') })
  assert.ok(after.selfExperience.reviseExperience(mem, { id: source.id, thought: '红枫取消' }).ok)
  const recall = () => after.selfMemory.recall(mem, text)
  const cached = JSON.parse(JSON.stringify(recall()))
  assert.equal(cached[0].id, main.id)
  assert.match(after.selfMemory.renderBlock(cached), /红枫/)
  assert.ok(after.selfExperience.setSealed(mem, { id: source.id }).ok)
  const latest = recall()
  assert.equal(latest[0].id, main.id)
  assert.doesNotMatch(after.selfMemory.renderBlock(latest), /红枫/)
})
