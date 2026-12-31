// 出处封存或撤回以后，跟着它的事在几个入口说得要一样（两样连着用才碰得到）
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import * as exp from '../packages/core/lib/self-experience.js'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { buildWakingBlock } from '../packages/core/lib/waking.js'

const CLI = path.resolve(import.meta.dirname, '../packages/core/bin/memory-cli.mjs')
const KEY = 'private:100000000'
const setup = (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-followers-'))
  t.after(() => fs.rmSync(data, { recursive: true, force: true }))
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  fs.mkdirSync(mem, { recursive: true })
  return { data, mem }
}
const wake = (data, now) => buildWakingBlock(data, KEY, { now, strict: true })

test('封存了出处，引用它的没弄完的事，醒来也不提；件数也不露', (t) => {
  const { data, mem } = setup(t)
  const { id } = exp.addExperience(mem, { text: '写曲子的来由' })
  exp.addExperience(mem, { text: '排练计划', refs: [id], unfinished: '联系琴师' })
  exp.addExperience(mem, { text: '给盆栽换土', unfinished: '买一袋土' })
  assert.match(wake(data), /联系琴师/)
  exp.setSealed(mem, { id, sealed: true })
  const block = wake(data)
  assert.match(block, /买一袋土/)
  assert.doesNotMatch(block, /联系琴师|排练计划|还有/)
  exp.setSealed(mem, { id, sealed: false })
  assert.match(wake(data), /联系琴师/)
})

test('藏起来的不算进「还有几件」；出处好好的那些照旧在', (t) => {
  const { data, mem } = setup(t)
  const { id } = exp.addExperience(mem, { text: '写曲子的来由' })
  const fine = exp.addExperience(mem, { text: '去年的菜谱' })
  exp.addExperience(mem, { text: '排练计划', refs: [id], unfinished: '联系琴师' })
  exp.addExperience(mem, { text: '请客', refs: [fine.id], unfinished: '买两条鱼' })
  exp.addExperience(mem, { text: '给盆栽换土', unfinished: '买一袋土' })
  assert.match(wake(data), /还有 1 件/)
  exp.setSealed(mem, { id, sealed: true })
  const block = wake(data)
  assert.match(block, /买两条鱼/)
  assert.match(block, /买一袋土/)
  assert.doesNotMatch(block, /联系琴师|还有/)
})

test('同一个编号写了两行，第二行引用了封存的：第二行也不露', (t) => {
  const { data, mem } = setup(t)
  const { id } = exp.addExperience(mem, { text: '写曲子的来由' })
  const plain = exp.addExperience(mem, { text: '给盆栽换土' })
  const file = path.join(mem, 'self-experience.jsonl')
  const row = JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n').at(-1))
  assert.equal(row.id, plain.id)
  fs.appendFileSync(file, JSON.stringify({ ...row, then: { ...row.then, text: '排练计划', refs: [id] } }) + '\n')
  exp.setSealed(mem, { id, sealed: true })
  const block = wake(data, new Date(Date.now() + 86400e3))
  assert.match(block, /给盆栽换土/)
  assert.doesNotMatch(block, /排练计划/)
})

test('隔着一层的也一样，写了日子的也一样', (t) => {
  const { data, mem } = setup(t)
  const first = exp.addExperience(mem, { text: '写曲子的来由' })
  const second = exp.addExperience(mem, { text: '定了曲名', refs: [first.id] })
  exp.addExperience(mem, { text: '排练计划', refs: [second.id], unfinished: '联系琴师', remindOn: new Date().toLocaleDateString('sv-SE') })
  assert.match(wake(data), /联系琴师/)
  exp.setSealed(mem, { id: first.id, sealed: true })
  assert.doesNotMatch(wake(data), /联系琴师|排练计划|定了曲名|还有/)
})

test('昨天写的，出处封存以后，第二天醒来不摆', (t) => {
  const { data, mem } = setup(t)
  const { id } = exp.addExperience(mem, { text: '写曲子的来由' })
  exp.addExperience(mem, { text: '排练计划', refs: [id] })
  const tomorrow = new Date(Date.now() + 86400e3)
  assert.match(wake(data, tomorrow), /排练计划/)
  exp.setSealed(mem, { id, sealed: true })
  assert.doesNotMatch(wake(data, tomorrow), /排练计划|写曲子/)
})

test('出处整条撤回：醒来不提跟着它的事，自检也不说「只恢复了部分文件」', (t) => {
  const { data, mem } = setup(t)
  const { id } = exp.addExperience(mem, { text: '写曲子的来由' })
  exp.addExperience(mem, { text: '排练计划', refs: [id], unfinished: '联系琴师' })
  const refs = () => {
    const out = spawnSync(process.execPath, [CLI, 'doctor', '--data', data], { encoding: 'utf8' })
    return JSON.parse(out.stdout).checks.find((c) => c.name === '出处完整')
  }
  assert.equal(refs().ok, true)
  eraseExperience(mem, { id, reason: '考题', actor: 'owner' })
  assert.doesNotMatch(wake(data), /联系琴师|排练计划/)
  assert.equal(refs().ok, true, refs().detail)
  // 真缺了的照旧要报
  const file = path.join(mem, 'self-experience.jsonl')
  const row = JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n').at(-1))
  fs.appendFileSync(file, JSON.stringify({ ...row, id: 'exp_lostref00001', then: { ...row.then, refs: ['exp_nosuch000001'] } }) + '\n')
  assert.equal(refs().ok, false)
  assert.match(refs().detail, /1 处/)
})

test('命令行点名一件、一条都不要（--limit 0），不能说找不到', (t) => {
  const { data, mem } = setup(t)
  const { id } = exp.addExperience(mem, { text: '写曲子的来由' })
  const read = (...more) => JSON.parse(spawnSync(process.execPath, [CLI, 'read', '--data', data, ...more], { encoding: 'utf8' }).stdout)
  const none = read('--id', id, '--limit', '0')
  assert.equal(none.ok, true)
  assert.equal(none.items.length, 0)
  assert.equal(none.note, undefined)
  assert.match(read('--id', 'exp_nosuch000001', '--limit', '0').note, /找不到/)
})
