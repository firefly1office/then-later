import assert from 'node:assert/strict'
import { cancel, done, dream, original, pending, transfer, twin } from './scenario.mjs'

// 只比较同一件事的同一种说法。历史原话可以保留，摘要可以少给，不要求文本或排序相同。
const text = x => typeof x === 'string' ? x : JSON.stringify(x) || ''
export function publicView(value, label) {
  assert.doesNotMatch(text(value), /雪松密笺|云杉密笺|山桃旧信|琥珀飞岛/, label)
  return value
}

export function drawer(value) {
  assert.equal(value.imagined, true)
  assert.equal(value.items[0].imagined, true)
  assert.ok(value.items[0].text.includes(dream))
}

export function chapters(list, f) {
  const chapter = list.find(row => row.id === f.chapter)
  assert.equal(chapter?.name, '海风新章')
  // names 里保留旧名是历史，不能当作仍在叫旧名。
}

export function byId(row, f) {
  assert.ok(row)
  publicView(row, row.id)
  const expected = new Map([[f.id, original], [f.first, twin], [f.second, twin],
    [f.closed, '灯会的比赛'], [f.open, '灯会画展']])
  assert.equal(row.then?.text ?? row.text, expected.get(row.id))
  if (row.id === f.closed) assert.equal(row.unfinishedState?.choice, 'done')
  if (row.id === f.open) assert.notEqual(row.unfinishedState?.choice, 'done')
  const notes = row.id === f.id ? [cancel] : row.id === f.first ? [transfer] : []
  for (const list of [row.later, row.laterDetails]) {
    if (Array.isArray(list)) assert.deepEqual(list.map(l => typeof l === 'string' ? l : l.thought), notes)
  }
  if (row.chapters?.length) chapters(row.chapters, f)
}

export function recap(value, f) {
  publicView(value, 'recap')
  const rc = value.recap ?? value
  assert.ok(rc.settled.some(x => x.id === f.closed && x.choice === 'done'))
  assert.ok(rc.stillOpen.some(x => x.id === f.open))
  assert.ok(!rc.stillOpen.some(x => x.id === f.closed))
  for (const line of rc.revised) {
    assert.equal(line.thought, line.id === f.id ? cancel : line.id === f.first ? transfer : undefined)
  }
}

export function reminder(value, label) {
  const block = text(publicView(value, label))
  assert.ok(block.includes(pending), label)
  assert.ok(!block.includes(done), label)
}

export function recall(value, f, label) {
  publicView(value, label)
  for (const row of value.items || []) {
    if (row.id === f.id || row.id === f.first) {
      assert.doesNotMatch(row.text, /还没有文字后记|没有后记/, label)
      assert.ok(!row.text.includes(row.id === f.id ? transfer : cancel), label)
    }
    if (row.id === f.closed) assert.doesNotMatch(row.text, /又决定接着想|先放下|还没想通/, label)
    if (row.id === f.open) assert.doesNotMatch(row.text, /后来想通了|先放下/, label)
    if (row.id === f.second) assert.ok(!row.text.includes(transfer) || /同一句|另一次/.test(row.text), label)
    assert.doesNotMatch(row.text, /你把那段日子叫做「铜铃旧章」/, label)
  }
}
