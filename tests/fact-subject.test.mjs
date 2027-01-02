// 没写主语的事实是谁的：卡上有 personId 就是那个人说的，不能念成「你」——她会以为自己叫林舟。
import assert from 'node:assert/strict'
import test from 'node:test'
import { extractFacts, renderFact } from '../packages/core/lib/fact-card.js'
import { renderFactsLine } from '../packages/core/lib/fact-store.js'

const line = (text, meta, opts) => renderFactsLine(extractFacts(text, meta), opts)

test('主语空着、有 personId：说的是对方，两个口念得一样', () => {
  const who = { personId: '林舟' }
  assert.equal(line('我叫林舟', who), '（你还记得：他叫林舟。）')
  assert.equal(line('我最喜欢绿豆糕', who), '（你还记得：他喜欢绿豆糕。）')
  assert.equal(line('我现在住在泉州', who), '（你还记得：他在泉州。）')
  assert.match(renderFact(extractFacts('我最喜欢绿豆糕', who)[0]), /^他的/)
  assert.equal(line('我最喜欢绿豆糕', who, { lang: 'en' }), '(You remember: they — like: 绿豆糕.)')
})

test('两样都没有的照旧念「你」；写了主语的照主语', () => {
  assert.equal(line('我最喜欢绿豆糕', {}), '（你还记得：你喜欢绿豆糕。）')
  assert.equal(line('我最喜欢绿豆糕', {}, { lang: 'en' }), '(You remember: you — like: 绿豆糕.)')
  const fact = { kind: 'like', value: '绿豆糕', personId: 'p1' }
  assert.equal(renderFactsLine([{ ...fact, subject: '阿柚' }]), '（你还记得：阿柚喜欢绿豆糕。）')
  // 主语写明是她自己的，有没有 personId 都是她自己
  assert.equal(renderFactsLine([{ ...fact, subject: '我' }]), '（你还记得：你喜欢绿豆糕。）')
})
