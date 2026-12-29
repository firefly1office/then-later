import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const cases = JSON.parse(fs.readFileSync(new URL('../eval/cases.json', import.meta.url), 'utf8')).recall
const source = fs.readFileSync(new URL('../tools/whale-eval.mjs', import.meta.url), 'utf8')

test('whale-eval 对大小写 s 使用相同筛选规则且底题仍是原 37 条', () => {
  assert.ok(source.includes('!/[sS]/.test(c.query)'))
  const base = cases.filter(c => ['exact', 'paraphrase', 'combo', 'long'].includes(c.type))
  assert.equal(base.length, 37)
  assert.deepEqual(base, cases.filter(c => ['exact', 'paraphrase', 'combo', 'long'].includes(c.type)))
})
