import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

test('contrast 评审写入 contrast 阶段', () => {
  const source = fs.readFileSync(new URL('../tools/eval-local-recall.mjs', import.meta.url), 'utf8')
  assert.ok(source.includes("stages[review === 'contrast' ? 'contrast' : review === 'premise' ? 'premise' : 'grounded']"))
})
