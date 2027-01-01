import test from 'node:test'
import assert from 'node:assert/strict'
import { searchMemory } from '../packages/core/lib/memory-search.js'
import { refreshVectors } from '../packages/core/lib/refresh-vectors.js'
import { setSealed } from '../packages/core/lib/self-experience.js'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { SMALL_TALK_LINES } from '../packages/core/lib/small-talk.js'
import { PROBE } from '../packages/core/lib/vector-file.js'
import { rec, iso, tmp, writeStore } from './_memory-search-helpers.mjs'
import { answerQuiz, vectorLines } from './_vectors-helpers.mjs'

const KIND = 'visibility-cues'
const VISIBLE = '共同可见原文'
const HIDDEN = '隐藏原文'
const CUE = '隐藏线索'
const target = rec('target', VISIBLE, { min: 0, then: { state: { at: iso(0), personId: '甲' } } })
const hidden = rec('hidden', HIDDEN, { min: 100, then: { state: { at: iso(100), personId: '乙', recallCues: [CUE] } } })
const embed = async texts => texts.map(text => {
  const quiz = answerQuiz(text, { dim: 2 })
  if (quiz) return quiz
  if (text === PROBE) return [1, 0]
  if (SMALL_TALK_LINES.includes(text)) return [0, 1]
  if (text === VISIBLE) return [1, 0]
  return [0, 1]
})
const find = (dir, vector, more = {}) => searchMemory(dir, '完全换一句话', { allows: () => true, vector, embedKind: KIND, ...more })

for (const scenario of ['seal', 'withdraw', 'asOf', 'personId', 'allows']) {
  test(scenario + '：看不见的线索找不到它，也不改变别人的门槛', async (t) => {
    const A = writeStore(tmp(t), { exp: [target, hidden] })
    const B = writeStore(tmp(t), { exp: [target] })
    await refreshVectors(A, { embed, embedKind: KIND })
    await refreshVectors(B, { embed, embedKind: KIND })
    assert.deepEqual(find(A, [0, 1]).items.map(item => item.records[0].id), ['hidden'], '阳性：线索和原文可见时能按意思找到')
    const options = scenario === 'asOf' ? { asOf: iso(50) }
      : scenario === 'personId' ? { personId: '甲' }
      : scenario === 'allows' ? { allows: row => row.id !== 'hidden' } : {}
    if (scenario === 'seal') assert.equal(setSealed(A, { id: 'hidden' }).ok, true)
    if (scenario === 'withdraw') {
      assert.equal(eraseExperience(A, { id: 'hidden', actor: 'self', reason: '测试' }).ok, true)
      assert.equal(vectorLines(A).filter(row => row.id === 'hidden').length, 0)
      assert.equal(vectorLines(A, { calm: true }).filter(row => row.type === 'calm').length, 200)
    }
    const a = find(A, [0.5, Math.sqrt(0.75)], options)
    const b = find(B, [0.5, Math.sqrt(0.75)], options)
    assert.deepEqual(a, b)
    assert.deepEqual(a.items.map(item => item.records[0].id), ['target'], '可见目标仍过自己的门槛')
  })
}
