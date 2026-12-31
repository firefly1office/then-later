// Run after install.ps1 -WithPackages, only on Node supported by the desk.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { selfExperience as exp } from 'then-later'
import { workspace } from 'whale-desk'
import { saveDraft, readDraft } from 'whale-drafts'
import { scoreTurn, recordWrite } from 'whale-emotion-intake'
import { createLearner } from 'then-later-learning'
import { evaluateEmotion, projectEmotion } from '../packages/emotion/index.js'

const mem = fs.mkdtempSync(path.resolve('sample-'))
const original = exp.addExperience(mem, { text: '纸船的帆还空着', unfinished: '补帆' })
const other = exp.addExperience(mem, { text: '船底已经涂好了' })
const text = exp.loadAll(mem).find(row => row.id === original.id).then.text

const state = { items: {}, receipts: {}, nextSeq: 1 }
const { response } = workspace.create(state, { title: '河流', text, operationId: 'test-paper-1' })
assert.ok(response.ok)
assert.equal(workspace.read(state, { itemId: response.itemId }, { readHead: new Map() }).text, text)
console.log('desk: create/read')

const key = { scopeKey: 'demo:river', itemId: original.id }
assert.ok(saveDraft(mem, { ...key, text, baseRevision: 0 }).ok)
assert.equal(readDraft(mem, key).text, text)
assert.equal(saveDraft(mem, { ...key, text: '重画', baseRevision: 0 }).ok, false)
console.log('drafts: save/read/conflict')

const { write } = scoreTurn({ otherText: text, selfText: '我也有点闷' })
assert.equal(write.source, 'self_felt')
assert.equal(recordWrite({ intakeLog: [] }, { write, now: 1000000 }).intakeLog.length, 1)
console.log('intake: score/record')

const learner = createLearner({
  owner: { account: 'boat', chatKey: 'demo:river', person: 'maker' },
  read: () => exp.loadAll(mem), mode: 'recommend'
})
const ask = () => learner.ask({ question: '接着做纸船', goal: 'resume',
  items: [{ id: other.id, score: 1 }, { id: original.id, score: 0.97 }] })
assert.ok(ask().items.some(row => row.id === original.id))
assert.ok(exp.setSealed(mem, { id: original.id }).ok)
assert.ok(!ask().items.some(row => row.id === original.id))
console.log('learning: read/seal')

// Source-only module imports the adjacent packages/core directly. Supply a fixed appraisal.
const input = { characterId: 'boat', scope: 'demo:river', personId: 'maker',
  turn: { id: 'paper', text, at: 1000000 }, history: [], memories: [] }
const generate = () => ({ interpretations: [{ kind: 'ordinary', certainty: 'high', meaning: '纸船还没涂完。', emotions: [],
  basis: [{ source: 'current', quote: text }] }], selected: 0, selfFeelings: [],
  relationship: { kind: 'none', target: 'person', basis: [] } })
assert.equal((await evaluateEmotion({ enabled: true, dir: mem, input, generate })).status, 'recorded')
assert.equal(projectEmotion(mem, input, { now: 1001000 }).events, 1)
assert.deepEqual(exp.loadAll(mem).map(row => row.id), [other.id])
console.log('emotion source: record/project')
try {
  await import('whale-emotion-lab')
  console.log('emotion standalone: importable, recheck the source-only note')
} catch (error) {
  assert.equal(error.code, 'ERR_MODULE_NOT_FOUND')
  assert.match(error.url, /\/core\/lib\/file-lock\.js$/)
  console.log('UNSUPPORTED emotion standalone: requires adjacent core/lib/file-lock.js')
}
