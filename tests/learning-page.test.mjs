// examples/playground.html：双击就能开的那一页。它得跟包里的代码一字不差，浏览器里补的两样也得算得对
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { build, bundle } from '../packages/learning/playground/build.mjs'
import { createHash as pageHash, randomUUID } from '../packages/learning/playground/crypto.js'

const page = readFileSync(new URL('../packages/learning/examples/playground.html', import.meta.url), 'utf8').replaceAll('\r\n', '\n')

test('页面是用现在的代码拼的；改了代码没重拼会在这里报出来', () => {
  assert.equal(page, build(), '跑一遍 node packages/learning/playground/build.mjs')
})

test('页面不许自己去取任何东西，脚本只认这一段', () => {
  const [, policy] = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)
  const [, script] = page.match(/<script>([\s\S]*?)<\/script>/)
  assert.match(policy, /^default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-[^']+'; base-uri 'none'; form-action 'none'$/)
  assert.ok(policy.includes(createHash('sha256').update(script).digest('base64')))
  assert.doesNotMatch(page, /<(?:link|img|iframe)\b|\ssrc=|\bfetch\(|XMLHttpRequest|WebSocket|localStorage|indexedDB/)
})

test('补的散列跟 Node 自带的一样，编号不重', () => {
  for (let n = 0; n < 200; n++) {
    const text = Array.from({ length: n }, (_, i) => 'a灯🐚\n'.charAt((i * 7 + n) % 4)).join('').toWellFormed()
    assert.equal(pageHash('sha256').update(text).digest('hex'), createHash('sha256').update(text).digest('hex'), String(n))
  }
  assert.equal(new Set(Array.from({ length: 500 }, randomUUID)).size, 500)
})

test('拼出来的那份跟包里的一样学，一样撤', () => {
  const { createLearner } = new Function(bundle('lib/learner.js'))()
  const memories = [0, 1, 2, 3].flatMap((i) => {
    const pair = [{ id: 'done-' + i, then: { text: `第${i}盏灯的底面收好了` } }, { id: 'open-' + i, then: { text: `第${i}盏灯的侧面还空着`, unfinished: '补上' } }]
    return (i % 2 ? pair : pair.reverse()).map((x, k) => ({ ...x, at: new Date(Date.UTC(2026, 0, 1, 0, i * 2 + k)).toISOString() }))
  })
  const learner = createLearner({ owner: { account: 'a', chatKey: 'c', person: 'p' }, read: () => memories, mode: 'recommend' })
  const ask = (i) => learner.ask({ question: `接着做第${i}盏灯`, goal: 'resume', items: [{ id: 'done-' + i, score: 1 }, { id: 'open-' + i, score: 0.97 }] })
  const receipts = []
  for (const i of [0, 1, 2]) receipts.push(learner.result({ forId: ask(i).id, target: 'open-' + i }).id)
  const after = ask(3)
  assert.deepEqual([after.changed, after.items[0].id, after.basis.length], [true, 'open-3', 3])
  learner.takeBack(receipts[1])
  assert.equal(ask(3).items[0].id, 'done-3')
})
