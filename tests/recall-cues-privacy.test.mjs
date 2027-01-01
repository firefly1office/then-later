import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { addExperience, renderTwoPart } from '../packages/core/lib/self-experience.js'
import { surface } from '../packages/core/lib/injection.js'
import { searchMemory } from '../packages/core/lib/memory-search.js'
import { buildTools } from '../packages/core/bin/mcp.mjs'
import { recap, renderRecap } from '../packages/core/lib/recap.js'
import { renderBook } from '../packages/core/lib/book.js'
import { exportArchive } from '../packages/core/lib/archive.js'
import { tmp } from './_memory-search-helpers.mjs'

const SECRET = '紫隼暗号绝不显示'
const ORIGINAL = '对头孢过敏'
const CLI = fileURLToPath(new URL('../packages/core/bin/memory-cli.mjs', import.meta.url))
const json = value => JSON.stringify(value)

test('暗号全出口：阳性结果含这条原文，任何展示和回执都不含线索', (t) => {
  const root = tmp(t), dir = path.join(root, 'plugin-data', 'biomimetic-memory')
  fs.mkdirSync(dir, { recursive: true })
  const row = addExperience(dir, { text: ORIGINAL, unfinished: '记住不能用头孢', recallCues: [SECRET] })
  const cited = addExperience(dir, { text: '后来核对过敏药', refs: [row.id], recallCues: [SECRET + '二'] })
  const outputs = new Map()
  const put = (name, value, positive = ORIGINAL) => {
    const text = json(value)
    assert.ok(text.includes(positive), name + '：阳性对照没有递出这条')
    assert.ok(!text.includes(SECRET), name + '：泄露了线索')
    outputs.set(name, text)
  }
  put('surface.block', surface(dir, { chatKey: 'local:owner', text: ORIGINAL }).block)
  put('renderTwoPart', renderTwoPart(row))
  const tools = buildTools({ mem: dir, data: root, lang: 'zh', similarCheck: false })
  for (const [name, args] of [
    ['memory_recall', { query: ORIGINAL }], ['memory_search', { query: ORIGINAL }], ['memory_read', { id: row.id }],
    ['memory_detail', { query: ORIGINAL }], ['memory_waking', { peek: true }], ['memory_recap', { days: 7 }], ['memory_book', {}]
  ]) {
    const tool = tools.find(x => x.name === name)
    const result = tool.run(args)
    put(name, result, name === 'memory_waking' ? '记住不能用头孢' : ORIGINAL)
  }
  put('recap', renderRecap(recap(dir, { days: 7 })))
  put('book', renderBook(dir))
  put('basis', searchMemory(dir, '后来核对过敏药', { allows: () => true, basisChars: 2000 }))
  const at = new Date(Date.now() + 60000).toISOString()
  const slot = { scope: '药', subject: '过敏药', slot: '核对' }
  put('current', searchMemory(dir, '后来核对过敏药', { allows: () => true, asOf: at,
    current: { ...slot, coverage: 'complete', maxChars: 2000, events: [{ ...slot, at: cited.at, source: cited.id, id: 'event', kind: 'confirm', value: '后来核对过敏药' }] } }))
  const write = tools.find(x => x.name === 'memory_write').run({ text: '另一件', recallCues: [SECRET] })
  assert.equal(write.ok, true)
  assert.ok(!json(write).includes(SECRET))

  const run = (...args) => {
    const result = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, THEN_LATER_LANG: 'zh' } })
    assert.equal(result.status, 0, args.join(' ') + '\n' + result.stdout + result.stderr)
    return result.stdout
  }
  put('CLI write 回执', run('write', '--data', root, '--text', '命令行另一件', '--recall-cues', SECRET), '命令行另一件'.slice(0, 0) || 'ok')
  for (const [name, args, positive] of [
    ['CLI recall', ['recall', '--data', root, '--query', ORIGINAL], ORIGINAL],
    ['CLI read', ['read', '--data', root, '--id', row.id], ORIGINAL],
    ['CLI detail', ['detail', '--data', root, '--query', ORIGINAL], ORIGINAL],
    ['CLI waking', ['waking', '--data', root, '--peek', 'true'], '记住不能用头孢'],
    ['CLI recap', ['recap', '--data', root, '--days', '7'], ORIGINAL],
    ['CLI book', ['book', '--data', root], ORIGINAL]
  ]) put(name, run(...args), positive)
  put('CLI help', run('--help'), '--recall-cues')
  const help = run('--help')
  assert.ok(help.includes('--recall-cues') && !help.includes(SECRET))

  const out = path.join(root, 'archive')
  const pack = exportArchive(dir, out).dir
  assert.ok(json(fs.readFileSync(path.join(pack, 'self-experience.jsonl'), 'utf8')).includes(SECRET), '完整导出应原样带线索')
})

test('MCP 两档都收线索且不回显', (t) => {
  const dir = tmp(t)
  for (const profile of ['full', 'compact']) {
    const tool = buildTools({ mem: dir, data: dir, lang: 'en', profile, similarCheck: false }).find(x => x.name === 'memory_write')
    const description = tool.inputSchema.properties.recallCues.description
    assert.match(description, /never shown as things that happened/)
    const receipt = tool.run({ text: 'penicillin allergy', recallCues: [SECRET] })
    assert.equal(receipt.ok, true)
    assert.ok(!json(receipt).includes(SECRET))
  }
})
