import test from 'node:test'
import assert from 'node:assert/strict'
import { evidencePolicy, searchMemory } from '../packages/core/index.js'
import { rec, tmp, writeStore } from './_memory-search-helpers.mjs'

const { resolveSlot } = evidencePolicy
const date = d => new Date(Date.UTC(2026, 7, d, 12)).toISOString()
const slot = { scope: '甲', subject: '九榆合唱团第六次排练', slot: '集合地' }
const query = '九榆合唱团第六次排练的集合地'
const q = { ...slot, knownAt: date(5), coverage: 'complete' }
const a = { ...slot, id: 'A', at: date(1), source: 'exp_A', kind: 'confirm', value: '杏桥' }
const b = { ...slot, id: 'B', at: date(2), source: 'exp_B', kind: 'confirm', value: '桐苑' }
const c = { ...slot, id: 'C', at: date(3), source: 'exp_C', kind: 'confirm', value: '竹廊' }
const n = { ...slot, id: 'N', at: date(2), source: 'exp_N', kind: 'withdraw', target: 'A' }
const p = { ...slot, id: 'P', at: date(2), source: 'exp_P', kind: 'proposal', value: '南门' }
const b2 = { ...b, supersedes: ['A'] }
const originals = {
  A: query + '是杏桥。', B: '主办人确认改在桐苑。', C: '最终定在竹廊。',
  N: '这条通知已正式撤销，暂未另定。', P: '要不要去南门？'
}
const store = (t, events, otherRoom = '') => writeStore(tmp(t), { exp: events.map(e => ({
  ...rec(e.source, originals[e.id], { then: { state: null } }),
  at: e.at, day: e.at.slice(0, 10), chatKey: e.id === otherRoom ? '乙' : '甲'
})) })
const opts = { allows: r => r.chatKey === '甲', asOf: q.knownAt, limit: 1, maxChars: 2000 }
const view = (dir, events, options = {}, more = {}) => searchMemory(dir, query, { ...opts, ...options,
  current: { ...slot, coverage: 'complete', chatKey: '甲', maxChars: 4000, events, ...more } })

test('过期提议不能改变明确撤销的原因', t => {
  const events = [a, n, { ...p, validUntil: date(3) }]
  const dir = store(t, events)
  for (const list of [events, [...events].reverse(), [a, n, p], [a, n]]) {
    for (const result of [resolveSlot(list, q), view(dir, list).current]) {
      assert.equal(result.status, 'unknown')
      assert.equal(result.reason, 'withdrawn')
      assert.ok(!('value' in result))
    }
  }
})

test('已获知的预告在生效前被取代，立即生效的更正仍有效', t => {
  const events = [{ ...a, validFrom: date(4) }, b2]
  const dir = store(t, events)
  for (const d of [2, 3, 4, 5]) {
    const asOf = date(d)
    for (const result of [resolveSlot(events, { ...q, knownAt: asOf }), view(dir, events, { asOf }).current]) {
      assert.equal(result.status, 'known')
      assert.equal(result.value, b.value)
      assert.deepEqual(result.evidence.map(r => r.state), ['ended', 'active'])
    }
  }
  assert.equal(view(dir, events, { asOf: date(1) }).current.status, 'unknown')
})

test('没有证据、不完整、否定、提议、冲突、同值互证和明确取代分别处理', () => {
  const deny = { ...b, kind: 'deny', value: a.value }
  assert.equal(resolveSlot([], q).reason, 'missing')
  assert.equal(resolveSlot([a], { ...q, coverage: 'partial' }).reason, 'incomplete')
  assert.equal(resolveSlot([p], q).reason, 'proposal')
  assert.equal(resolveSlot([deny], q).reason, 'denied')
  assert.equal(resolveSlot([a, deny], q).status, 'conflict')
  assert.equal(resolveSlot([a, { ...deny, value: '南门' }], q).value, '杏桥')
  assert.equal(resolveSlot([a, b], q).status, 'conflict')
  assert.equal(resolveSlot([a, { ...b, at: a.at }], q).status, 'conflict')
  assert.equal(resolveSlot([a, { ...b, value: a.value }], q).evidence.length, 2)
  for (const wrong of [{ scope: '乙' }, { subject: '另一场' }, { slot: '终点' }]) {
    assert.deepEqual(resolveSlot([a, { ...b2, ...wrong }], q), resolveSlot([a], q))
  }
  assert.equal(resolveSlot([a, b, { ...c, supersedes: ['A', 'B'] }], q).value, '竹廊')
  const fork = [a, b2, { ...c, supersedes: ['A'] }]
  assert.equal(resolveSlot(fork, q).status, 'conflict')
  assert.deepEqual(resolveSlot(fork, q), resolveSlot([...fork].reverse(), q))
})

test('取代关系必须有来源、无环、无歧义；不暴露丢失的编号', () => {
  for (const events of [[a, a], [{ ...a, at: '2026-02-30T10:00:00Z' }], [{ ...a, value: 2 }],
    [{ ...a, source: '' }], [{ ...b, kind: 'proposal', supersedes: ['A'] }],
    [a, { ...b2, supersedes: ['A', 'A'] }], [{ ...n, validUntil: date(3) }]]) {
    assert.deepEqual(resolveSlot(events, q), { status: 'unknown', reason: 'invalid', evidence: [] })
  }
  for (const events of [[b2], [{ ...a, supersedes: ['A'] }],
    [{ ...a, supersedes: ['B'] }, { ...b2, at: a.at }], [a, { ...n, target: 'absent' }]]) {
    assert.deepEqual(resolveSlot(events, q), { status: 'unknown', reason: 'unresolved', evidence: [] })
  }
})

test('先检查已知的取代关系，错开生效时间不能让循环伪装成有效确认', t => {
  const first = { ...a, supersedes: ['B'] }
  const second = { ...b2, at: a.at, validFrom: date(2) }
  const loop = [first, second]
  const three = [first, { ...second, supersedes: ['C'] }, { ...c, at: a.at, validFrom: date(3), supersedes: ['A'] }]
  const invalid = { status: 'unknown', reason: 'unresolved', evidence: [] }
  for (const events of [loop, three, [...three].reverse()]) {
    const dir = store(t, events)
    for (const validAt of [date(1), date(2), date(5)]) {
      assert.deepEqual(resolveSlot(events, { ...q, validAt }), invalid)
      assert.deepEqual(view(dir, events, {}, { validAt }).current, invalid)
    }
  }
  // 还不知道的预告不影响历史。已经知道、但未生效的合法预告不会提前取代旧值。
  assert.deepEqual(resolveSlot([a, { ...b2, at: date(6), supersedes: ['B'] }], q), resolveSlot([a], q))
  assert.equal(resolveSlot([a, second], { ...q, validAt: date(1) }).value, a.value)
})

test('已知时间与生效时间各自截断，过期和撤销不自动复活旧值', () => {
  const late = { ...b2, at: date(4), validFrom: date(2), validUntil: date(5) }
  const events = [a, late]
  assert.deepEqual(resolveSlot(events, { ...q, knownAt: date(3) }), resolveSlot([a], q))
  assert.equal(resolveSlot(events, { ...q, validAt: date(1) }).value, '杏桥')
  assert.equal(resolveSlot(events, { ...q, validAt: date(2) }).value, '桐苑')
  assert.equal(resolveSlot(events, q).reason, 'expired')
  const ended = resolveSlot([a, b2, { ...n, at: date(3), target: 'B' }], q)
  assert.equal(ended.reason, 'withdrawn')
  assert.doesNotMatch(JSON.stringify(ended), /桐苑|杏桥/)
  const planned = [{ ...b2, validFrom: date(4) }, { ...n, at: date(3), target: 'B' }]
  // 预告从未生效，因而不会结束最初的有效确认。
  assert.equal(resolveSlot([a, ...planned], q).value, '杏桥')
})

test('主查询结果不变，补充中可复核各来源，隐去的会话与物理缺席同答复', t => {
  const events = [a, b2, { ...c, supersedes: ['B'] }]
  const dir = store(t, events)
  const { current, ...main } = view(dir, events)
  assert.deepEqual(main, searchMemory(dir, query, opts))
  assert.equal(main.items[0].records[0].id, a.source)
  assert.equal(current.value, c.value)
  assert.deepEqual(current.evidence.map(e => e.id), ['A', 'B', 'C'])
  assert.equal(current.sources[0].inText, true)
  assert.equal(current.sources[2].fields[0].text, originals.C)
  const hidden = store(t, [a, b2], 'B')
  const justA = store(t, [a])
  for (const asOf of [a.at, q.knownAt]) {
    assert.deepEqual(view(hidden, [a, b2], { asOf }), view(justA, [a], { asOf }))
    assert.deepEqual(view(hidden, [a, b2], { asOf, allows: () => true }).current, view(justA, [a], { asOf }).current)
  }
  assert.deepEqual(view(dir, events, { asOf: a.at }), view(justA, [a], { asOf: a.at }))
  assert.equal(view(dir, events, {}, { maxChars: 128 }).current.reason, 'budget')
  assert.equal(view(dir, events, {}, { coverage: 'partial' }).current.reason, 'incomplete')
  assert.equal(view(dir, [a, { ...b2, value: '并未写下的地址' }]).current.reason, 'unresolved')
  assert.equal(view(dir, [b2]).current.reason, 'missing')
  assert.throws(() => view(dir, events, { asOf: '2026-08-05' }), { code: 'SEARCH_ARG_INVALID' })
  assert.throws(() => view(dir, events, {}, { maxChars: 8001 }), { code: 'SEARCH_ARG_INVALID' })
})
