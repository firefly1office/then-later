// 宿主的 state.at 可以只写日子。卡片、memory、memory_recall 都说「11 月 18 日的事」，搜索也得报那天，不能报写下那天。
import assert from 'node:assert/strict'
import test from 'node:test'
import { projectRecord, searchRows } from '../packages/core/lib/search-core.js'
import { happenedOn } from '../packages/core/lib/with-person.js'

const row = (id, text, written, stateAt, more = {}) => ({
  id, source: 'chat', at: written, day: written.slice(0, 10), ...more,
  then: { text, ...more.then, state: { ...(stateAt === undefined ? {} : { at: stateAt }), ...more.state } }
})
const told = '2026-11-25T12:00:00.000+08:00' // 中午，哪个时区跑都是这一天前后，离 18 日够远
const whenOf = (r) => projectRecord(r).meta.when

test('只写了日子的 state.at：报那天，跟卡片说的是同一天；写着几点但没写时区的，也只报那天', () => {
  for (const at of ['2026-11-18', '2026-11-18T15:30', '2026-11-18 15:30', '2026-11-18T15:30:00+0800']) {
    const r = row('a', '跟阿岚在码头吃了鱼丸', told, at)
    assert.equal(happenedOn(r), '2026-11-18', at)
    assert.equal(whenOf(r), '2026-11-18', at)
    for (const [lang, line] of [['zh', '- 2026-11-18（a）'], ['en', '- 2026-11-18 (a)']]) {
      const found = searchRows([r], '鱼丸', { lang })
      assert.equal(found.items[0].records[0].when, '2026-11-18')
      assert.ok(found.text.includes(line), found.text)
      assert.ok(!found.text.includes('11-25'), found.text)
    }
  }
})

test('跟记下那刻是同一天的、写全了的、没写的、写坏的，照旧', () => {
  assert.equal(whenOf(row('a', '鱼丸', told, '2026-11-25', { day: '2026-11-25' })), told)
  assert.equal(whenOf(row('a', '鱼丸', told, '2026-11-18T15:30:00+08:00')), '2026-11-18T15:30:00+08:00')
  for (const bad of [undefined, '', '2026-02-30', '前天', '2026-11-18 晚上', 20261118, null]) assert.equal(whenOf(row('a', '鱼丸', told, bad)), told, String(bad))
  // 记下的时间写坏了，只知道是哪天的事，就报那天
  assert.equal(whenOf(row('a', '鱼丸', '坏了', '2026-11-18')), '2026-11-18')
})

test('一组里有的只写日子、有的写全：头上的起止按日子排，不编几点', () => {
  const episode = { state: { episode: '码头' } }
  const rows = [
    row('b', '鱼丸吃完去看船', told, '2026-11-19', episode),
    row('a', '鱼丸摊排队', told, '2026-11-18', episode)
  ]
  assert.match(searchRows(rows, '鱼丸').text, /【第 1 相关｜2026-11-18 至 2026-11-19】/)
  assert.match(searchRows([rows[1]], '鱼丸').text, /【第 1 相关｜2026-11-18】/)
})

test('「后来」按事情的先后：早几天的旧事今天才补记，不算后来；同一天只写了日子的取消，照样带上', () => {
  const plan = (at) => row('plan', '跟周老师说定去看灯塔', told, at)
  const off = (written, at) => row('off', '灯塔不去了', written, at, { then: { refs: ['plan'] } })
  const later = '2026-11-27T12:00:00.000+08:00'
  const after = (rows) => searchRows(rows, '周老师', { later: true, limit: 1 }).items[0].after?.map((x) => x.id + ' ' + x.when) || []
  assert.deepEqual(after([plan('2026-11-18'), off(later, '2026-11-20')]), ['off 2026-11-20'])
  assert.deepEqual(after([plan('2026-11-18'), off(later, '2026-11-02')]), [])
  assert.deepEqual(after([plan('2026-11-18T15:00:00+08:00'), off(later, '2026-11-18')]), ['off 2026-11-18'])
  assert.deepEqual(after([plan('2026-11-18'), off(later, '2026-11-18')]), ['off 2026-11-18'])
  // 名次按出处数的那条路，同一出处带上的是最晚的一条
  for (const day of ['2026-11-18T15:00:00+08:00', '2026-11-18']) {
    const found = searchRows([plan(day), off(later, '2026-11-18')], '周老师说定去看灯塔', { limitByOrigin: true, limit: 1 })
    assert.deepEqual(found.items.flatMap((x) => x.records.map((r) => r.id)).sort(), ['off', 'plan'], day)
  }
})
