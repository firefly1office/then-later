import test from 'node:test'
import assert from 'node:assert/strict'
import { addExperience } from '../packages/core/lib/self-experience.js'
import { surface } from '../packages/core/lib/injection.js'
import { refreshVectors } from '../packages/core/lib/refresh-vectors.js'
import { searchMemory } from '../packages/core/lib/memory-search.js'
import { SMALL_TALK_LINES } from '../packages/core/lib/small-talk.js'
import { PROBE } from '../packages/core/lib/vector-file.js'
import { quietLine } from '../packages/core/lib/quiet-line.js'
import { rankAll } from '../packages/core/lib/search-core.js'
import { tmp } from './_memory-search-helpers.mjs'
import { answerQuiz } from './_vectors-helpers.mjs'

const KIND = 'quiet-test'
const all = { allows: () => true }

function embedFor(directions) {
  return async texts => texts.map(text => {
    const quiz = answerQuiz(text, { dim: 2 })
    if (quiz) return quiz
    if (text === PROBE) return [1, 0]
    if (SMALL_TALK_LINES.includes(text)) return [0, 1]
    return directions[text] || [-1, 0]
  })
}

test('一个词都没对上：过门槛才交出，带说明；只有线索过门槛标 via cue', async (t) => {
  const dir = tmp(t)
  addExperience(dir, { text: '完全无关的甲' })
  const id = addExperience(dir, { text: '对头孢过敏', recallCues: ['嗓子疼去打针'] }).id
  const embed = embedFor({ '对头孢过敏': [-1, 0], '嗓子疼去打针': [1, 0], 问句没有词: [1, 0] })
  await refreshVectors(dir, { embed, embedKind: KIND })
  const result = searchMemory(dir, '问句没有词', { ...all, vector: [1, 0], embedKind: KIND })
  assert.deepEqual(result.vectors, { used: true, wording: false })
  assert.deepEqual(result.items.map(item => [item.records[0].id, item.via]), [[id, 'cue']])
  assert.ok(result.text.startsWith('（下面几件一个词都没对上，是按意思找的，可能不是要问的那件。）\n'))
  assert.ok(!result.text.includes('嗓子疼去打针'))
  const emptyDir = tmp(t)
  addExperience(emptyDir, { text: '对头孢过敏', recallCues: ['嗓子疼去打针'] })
  const emptyEmbed = embedFor({ '对头孢过敏': [0, 1], '嗓子疼去打针': [0, 1] })
  await refreshVectors(emptyDir, { embed: emptyEmbed, embedKind: KIND })
  const empty = searchMemory(emptyDir, '问句没有词', { ...all, vector: [1, 0], embedKind: KIND })
  assert.equal(empty.status, 'none')
  assert.deepEqual(empty.items, [])
})

test('原文过门槛时按意思给，不加 cue；闲话没齐报 line 并退回字面', async (t) => {
  const dir = tmp(t)
  const id = addExperience(dir, { text: '对头孢过敏' }).id
  const embed = embedFor({ '对头孢过敏': [1, 0] })
  await refreshVectors(dir, { embed, embedKind: KIND })
  const found = searchMemory(dir, '毫无字面关系', { ...all, vector: [1, 0], embedKind: KIND })
  assert.equal(found.items[0].records[0].id, id)
  assert.equal('via' in found.items[0], false)
  const { readVectors, VECTORS_FILE } = await import('../packages/core/lib/vector-file.js')
  const fs = await import('node:fs')
  const path = await import('node:path')
  const lines = fs.readFileSync(path.join(dir, VECTORS_FILE), 'utf8').split('\n').filter(Boolean)
  fs.writeFileSync(path.join(dir, VECTORS_FILE), lines.filter(line => JSON.parse(line).type !== 'calm' || JSON.parse(line).index !== 0).join('\n') + '\n')
  const fallback = searchMemory(dir, '毫无字面关系', { ...all, vector: [1, 0], embedKind: KIND })
  assert.deepEqual(fallback.vectors, { used: false, reason: 'line' })
  assert.deepEqual(fallback.items, [])
})


test('surface 只递意思头名且过门槛的记录；不过门槛不退回字面', async (t) => {
  const dir = tmp(t)
  const id = addExperience(dir, { text: '对头孢过敏' }).id
  const embed = embedFor({ '对头孢过敏': [1, 0] })
  await refreshVectors(dir, { embed, embedKind: KIND })
  const found = surface(dir, { chatKey: 'local:owner', text: '完全换了说法', ranker: 'related', vector: [1, 0], embedKind: KIND })
  assert.equal(found.id, id)
  assert.equal(found.via, 'meaning')
  assert.deepEqual(found.vectors, { used: true, wording: false })
  assert.ok(!found.block.includes('完全换了说法'))

  const literalDir = tmp(t)
  addExperience(literalDir, { text: 'marble otter' })
  await refreshVectors(literalDir, { embed, embedKind: KIND })
  const options = { chatKey: 'local:owner', text: 'marble otter', ranker: 'related' }
  assert.equal(surface(literalDir, options).reason, 'ok')
  const stopped = surface(literalDir, { ...options, vector: [1, 0], embedKind: KIND })
  assert.equal(stopped.reason, 'no-hit')
  assert.deepEqual(stopped.vectors, { used: true })
  for (const bad of [{ ranker: 'literal', vector: [1, 0], embedKind: KIND }, { ranker: 'related', vector: [1, 0] }, { ranker: 'related', embedKind: KIND }]) {
    assert.throws(() => surface(dir, { chatKey: 'local:owner', text: '问', ...bad }), { code: 'SEARCH_ARG_INVALID' })
  }
})


test('门槛：一条取第 1 个，满 20 条取第 2 个；没线索永远过不了，闲话没齐没有门槛', () => {
  const at = '2026-01-01T00:00:00.000Z'
  const rows = Array.from({ length: 20 }, (_, i) => ({ id: 'r' + i, at, then: { text: '原文' + i, state: { at } }, later: [] }))
  const calm = SMALL_TALK_LINES.map((_, i) => i === 0 ? [1, 0] : [0, 1])
  const vectors = Object.fromEntries(rows.map((row, i) => [row.then.text, i === 0 ? [1, 0] : [-1, 0]]))
  const options = { query: [1, 0], of: (id, text) => vectors[text], calm, embedKind: KIND }
  const one = quietLine(rankAll(rows.slice(0, 1), '没有词').groups, options, 'zh')
  const twenty = quietLine(rankAll(rows, '没有词').groups, options, 'zh')
  assert.equal(one.own, 1)
  assert.equal(twenty.own, 0)
  assert.equal(one.cue, -Infinity)
  assert.equal(twenty.cue, -Infinity)
  assert.equal(quietLine(rankAll(rows, '没有词').groups, { ...options, calm: calm.slice(1) }, 'zh'), null)
})

test('给向量时，约好了又取消的一对仍按字面证据配上', async (t) => {
  const dir = tmp(t)
  const early = addExperience(dir, { text: '芦湾码头夜航班次原定八点' })
  const later = addExperience(dir, { text: '芦湾码头夜航改到九点，八点的取消了' })
  const directions = {
    [early.then.text]: [1, 0], [later.then.text]: [-1, 0], 芦湾码头夜航班次: [1, 0]
  }
  const embed = embedFor(directions)
  await refreshVectors(dir, { embed, embedKind: KIND })
  const result = surface(dir, { chatKey: 'local:owner', text: '芦湾码头夜航班次', ranker: 'related', vector: [1, 0], embedKind: KIND })
  assert.equal(result.reason, 'ok')
  assert.deepEqual(result.also, [later.id])
  assert.equal(result.via, 'meaning')
})
