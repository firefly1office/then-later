// Run with Node 20+. Uses only the synthetic records it creates under the system temporary directory.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { searchMemory, selfExperience } from '../../packages/core/index.js'

const parent = fs.realpathSync(os.tmpdir())
const dir = fs.mkdtempSync(path.join(parent, 'then-later-evidence-'))
try {
  const first = selfExperience.addExperience(dir, { text: '九榆合唱团第六次排练的集合地是杏桥。' })
  await delay(10)
  const second = selfExperience.addExperience(dir, { text: '主办人确认改在桐苑。', refs: [first.id] })
  await delay(10)
  const last = selfExperience.addExperience(dir, { text: '这条通知已正式撤销，暂未另定。', refs: [second.id] })
  const slot = { scope: 'rehearsal', subject: '九榆合唱团第六次排练', slot: '集合地' }
  // Trusted, explicit annotations. Ordinary refs alone never assert a correction.
  const events = [
    { ...slot, id: 'A', kind: 'confirm', source: first.id, at: first.at, value: '杏桥' },
    { ...slot, id: 'B', kind: 'confirm', source: second.id, at: second.at, value: '桐苑', supersedes: ['A'] },
    { ...slot, id: 'C', kind: 'withdraw', source: last.id, at: last.at, target: 'B' }
  ]
  const opts = { allows: row => row.chatKey == null, limit: 1, maxChars: 2000 }
  const direct = searchMemory(dir, '主办人确认改在桐苑', { ...opts, basisChars: 2000 })
  assert.equal(direct.basis.delivery, 'complete')
  assert.equal(direct.basis.edges[0].to, first.id)
  console.log('更正引用的原文', direct.basis.sources[0].fields[0].text)
  for (const [i, when] of [first, second, last].entries()) {
    const query = '九榆合唱团第六次排练的集合地'
    const args = { ...opts, asOf: when.at }
    const original = searchMemory(dir, query, args)
    const { current, ...kept } = searchMemory(dir, query, { ...args,
      current: { ...slot, events, coverage: 'complete', maxChars: 4000 } })
    assert.deepEqual(kept, original)
    assert.equal(current.value ?? current.reason, ['杏桥', '桐苑', 'withdrawn'][i])
    console.log(['初次通知', '明确改址', '撤销之后'][i],
      current.status === 'known' ? current.value : '暂未另定', '·', current.evidence.map(e => e.id).join(' → '))
  }
} finally {
  if (path.dirname(dir) === parent && path.basename(dir).startsWith('then-later-evidence-')) fs.rmSync(dir, { recursive: true, force: true })
}
