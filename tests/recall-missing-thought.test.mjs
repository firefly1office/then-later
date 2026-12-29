import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tmpDir, safeRemove } from './_safety.mjs'
import { recall } from '../packages/core/lib/self-experience.js'

test('没写想法的经历，搜 undefined 不会冒出来；正文里真有这个词的照样搜得到', (t) => {
  const dir = tmpDir('whale-nothought-')
  t.after(() => safeRemove(dir))
  const row = (id, text) => JSON.stringify({ id, at: '2026-05-01T08:00:00.000Z', day: '2026-05-01', then: { text } })
  fs.writeFileSync(path.join(dir, 'self-experience.jsonl'), row('exp_a', '在窗边看雨') + '\n' + row('exp_b', 'the variable was undefined all along') + '\n')
  for (const how of [{}, { mode: 'loose' }, { gate: 'legacy' }]) {
    assert.deepEqual(recall(dir, 'undefined', how).map((r) => r.id), ['exp_b'], JSON.stringify(how))
    assert.deepEqual(recall(dir, '窗边', how).map((r) => r.id), ['exp_a'], JSON.stringify(how))
  }
})
