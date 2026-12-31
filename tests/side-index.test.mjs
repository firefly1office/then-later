import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as exp from '../packages/core/lib/self-experience.js'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { internals as consistent } from '../packages/core/lib/consistent-read.js'
import { openIndex } from '../examples/side-index/side-index.mjs'

test('旁路索引演示在查询和重建后都打印命中的想法', async t => {
  const output = []
  t.mock.method(console, 'log', (label, hits) => output.push([label, hits]))
  await import('../examples/side-index/host.mjs')
  for (const label of ['lighthouse', '重建后']) {
    const hits = output.find(([q]) => q === label)[1]
    assert.match(String(hits), /海边写生[^]*A lighthouse at sunset/)
  }
})

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-index-test-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const dir = path.join(root, 'memory')
  const cache = path.join(root, 'cache')
  const file = path.join(cache, 'postings.bin')
  const open = () => openIndex(dir, cache, { onFallback: () => assert.fail('意外回退') })
  return { dir, cache, file, host: open(), open }
}

test('写后即查，单字、口语、跨标点、英文整词、引文和外部后记', t => {
  const { host, dir, file } = fixture(t)
  const a = host.add({ text: '白猫在灯，塔旁', feeling: ['惊喜'], quote: { text: '小船', source: '远航' } })
  assert.ok(fs.statSync(file).size)
  assert.equal(host.search('灯塔')[0].id, a.id)
  for (const q of ['猫', '猫呢？', '还记得猫吗']) {
    assert.deepEqual(host.search(q), exp.recall(dir, '猫', { minOverlap: 0, limit: 5 }))
    assert.equal(host.search(q)[0].id, a.id)
  }
  host.add({ text: '吉祥' })
  assert.deepEqual(host.search('吉他'), [])
  exp.addExperience(dir, { text: 'We started painting', thought: 'green' })
  const b = exp.addExperience(dir, { text: 'ART show' })
  assert.deepEqual(host.search('art').map(r => r.id), [b.id])
  exp.reviseExperience(dir, { id: a.id, thought: '窗外的风铃', feeling: ['安心'] })
  for (const q of ['你还记得灯塔吗？', '惊喜', '小船', '远航', 'green', '风铃', '安心']) {
    const hits = host.search(q)
    assert.equal(hits.length, 1, q)
    assert.deepEqual(hits, exp.recall(dir, q, { limit: 5 }))
  }
  host.search('灯塔')[0].then.text = '篡改'
  assert.equal(host.search('灯塔')[0].then.text, a.then.text)
})

test('应声、虚词和「酒吧」这类词不缩成一个字，跟核心照原话找的一样', t => {
  const { host, dir } = fixture(t)
  for (const text of ['酒馆的红酒很涩', '走了很远的路', '今天天气好', '对门搬走了', '网兜里有三条鱼']) host.add({ text })
  for (const q of ['酒吧', '网吧', '说说酒吧', '好吧', '走吧', '对啊', '好', '对', '还记得吗？', '说说吧', '上次呢']) {
    assert.deepEqual(host.search(q), exp.recall(dir, q, { limit: 5 }), q)
    assert.deepEqual(host.search(q), [], q)
  }
  assert.deepEqual(host.search('还记得酒吗').map(r => r.then.text), ['酒馆的红酒很涩'])
})

test('撤回和封存都不返回正文、引用或统计，旧索引和半成品一起清掉', t => {
  const { host, dir, file, cache, open } = fixture(t)
  const secret = '紫檀隐语quartz'
  const { id } = host.add({ text: secret })
  host.add({ text: '海风', refs: [id] })
  const prior = fs.readFileSync(file)
  assert.equal(prior.includes(secret), false)
  assert.equal(exp.setSealed(dir, { id }).ok, true)
  assert.deepEqual(host.search('quartz'), [])
  assert.ok(!JSON.stringify(host.search('海风')).includes(id))
  assert.equal(exp.setSealed(dir, { id, sealed: false }).ok, true)
  assert.equal(host.search('quartz')[0].id, id)
  assert.equal(eraseExperience(dir, { id, reason: '测试', actor: 'host' }).ok, true)
  fs.writeFileSync(file, prior)
  fs.writeFileSync(file + '.partial', secret)
  assert.deepEqual(open().search('紫檀'), [])
  assert.deepEqual(host.search('quartz'), [])
  assert.deepEqual(fs.readdirSync(cache), ['postings.bin'])
  const clean = fs.readFileSync(file)
  assert.ok(!clean.includes(secret) && !clean.includes('quartz'))
  fs.unlinkSync(file)
  host.sync()
  assert.deepEqual(fs.readFileSync(file), clean)
})

test('乱序取候选仍按核心权重和同刻文件序排，删掉、截断、损坏都可重建', t => {
  const { host, open, file, dir } = fixture(t)
  fs.mkdirSync(dir)
  const rows = Array.from({ length: 9 }, (_, i) => ({ id: 'r' + i, at: '2025-01-01T00:00:00Z',
    then: { text: i % 2 ? '云帆灯塔' : '灯塔云帆', thought: '' }, weight: i === 8 ? 'important' : 'normal' }))
  fs.writeFileSync(path.join(dir, 'self-experience.jsonl'), rows.map(r => JSON.stringify(r)).join('\r\n'))
  const q = '云帆 灯塔'
  const expected = exp.recall(dir, q, { limit: 5 })
  assert.equal(expected[0].id, 'r8')
  assert.deepEqual(host.search(q), expected)
  const intact = fs.readFileSync(file)
  const before = fs.statSync(file, { bigint: true })
  assert.deepEqual(open().search(q), expected)
  assert.equal(fs.statSync(file, { bigint: true }).ino, before.ino)
  for (const breakIt of [() => fs.unlinkSync(file), () => fs.truncateSync(file, 35),
    () => fs.writeFileSync(file, Buffer.alloc(intact.length))]) {
    breakIt()
    assert.deepEqual(open().search(q), expected)
    assert.deepEqual(fs.readFileSync(file), intact)
  }
})

test('同样大小的新原文替换旧库，以及原文被移走，都不能信原索引', t => {
  const { host, dir } = fixture(t)
  host.add({ text: '山谷' })
  const file = path.join(dir, 'self-experience.jsonl')
  const next = fs.readFileSync(file, 'utf8').replace('山谷', '海湾')
  fs.writeFileSync(file + '.new', next)
  fs.renameSync(file + '.new', file)
  assert.deepEqual(host.search('山谷'), [])
  assert.equal(host.search('海湾').length, 1)
  fs.unlinkSync(file)
  assert.deepEqual(host.search('海湾'), [])
})

test('建索引失败时回到核心全扫，不能用旧结果，也不重写原文', t => {
  const { dir, cache, file, host } = fixture(t)
  const { id } = host.add({ text: '紫藤' })
  let warnings = 0
  const other = openIndex(dir, cache, { onFallback: () => warnings++ })
  other.sync()
  fs.unlinkSync(file)
  fs.mkdirSync(file)
  assert.equal(exp.setSealed(dir, { id }).ok, true)
  other.add({ text: '石榴' })
  assert.deepEqual(other.search('紫藤'), [])
  assert.equal(other.search('石榴').length, 1)
  assert.equal(warnings, 3)
  assert.throws(() => other.sync())
  fs.rmdirSync(file)
  other.sync()
  assert.equal(other.search('石榴').length, 1)
  assert.equal(warnings, 3)
})

test('查完才封存也要重读，封存日志坏了不能交出缓存', t => {
  const { dir, cache, host } = fixture(t)
  const { id } = host.add({ text: '水晶' })
  t.after(() => { consistent.beforeVerify = null })
  consistent.beforeVerify = () => {
    consistent.beforeVerify = null
    assert.equal(exp.setSealed(dir, { id }).ok, true)
  }
  assert.deepEqual(host.search('水晶'), [])
  assert.equal(exp.setSealed(dir, { id, sealed: false }).ok, true)
  const other = openIndex(dir, cache)
  assert.equal(other.search('水晶').length, 1)
  fs.appendFileSync(path.join(dir, 'seal-events.jsonl'), 'bad\n')
  assert.throws(() => other.search('水晶'), /封存/)
})
