import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tmpDir, safeRemove } from './_safety.mjs'
import { runDoctor, renderReport, main } from '../tools/doctor.mjs'
import { main as cli } from '../packages/core/bin/cli.mjs'
import { record } from '../packages/core/lib/audit.js'
import { eraseExperience } from '../packages/core/lib/erase.js'

function setup(t) {
  const dir = tmpDir('tl-doctor-')
  t.after(() => safeRemove(dir))
  return dir
}

test('中文空库逐字不变，英文不影响报告字段', t => {
  const dir = setup(t)
  const report = runDoctor(dir)
  const original = JSON.stringify(report)
  assert.equal(renderReport(report, { lang: 'zh' }), [
    '体检：' + dir,
    '✓ 数据目录：' + dir + '（能读，0 个条目）',
    '✓ 文件存在：还没有 self-experience.jsonl（全新目录，还没有任何记忆）；还没出现：later、seal、recall、unfinished、link、chapter、fact（这类事件一次都没发生过，不是丢了）',
    '✓ 行数：还没有经历（全新目录）',
    '✓ 坏行：没有坏行（0 个文件读完了）',
    '✓ 封存一致性：没有封存事件（没有经历被封存过）',
    '✓ 身份与升级诊断：经历坏行 0 / 坏墓碑 0 / retired 0',
    '✓ 迁移状态：没有 memory.sqlite，目录里也还没有数据（全新目录）',
    '✓ 文件分类：目录是空的', '', '共 8 项，全部通过。'
  ].join('\n'))
  assert.doesNotMatch(renderReport(report, { lang: 'en' }), /\p{Script=Han}|undefined/u)
  assert.equal(JSON.stringify(report), original)
})

test('一次撤回只计一个当前 id，旧 id 重新出现仍报错', t => {
  const dir = setup(t)
  const file = path.join(dir, 'self-experience.jsonl')
  const row = { id: 'a', formerId: 'old', then: { text: 'private' }, day: '2026-01-01', at: '2026-01-01T12:00:00Z' }
  fs.writeFileSync(file, JSON.stringify(row) + '\n')
  eraseExperience(dir, { id: 'a', reason: 'test', actor: 'owner' })
  const report = runDoctor(dir)
  assert.match(report.checks[4].detail, /；1 条经历已整条撤回（墓碑在）$/)
  assert.match(renderReport(report, { lang: 'en' }), /1 experience withdrawn/)
  fs.writeFileSync(file, JSON.stringify({ ...row, id: 'old', formerId: undefined }) + '\n')
  assert.match(renderReport(runDoctor(dir), { lang: 'en' }), /✗ Seal consistency: Withdrawn IDs.*old/)
})

test('统一入口和工具入口的语言、缺目录、帮助、坏行和 JSON', async t => {
  const dir = setup(t)
  const run = async (argv, code = 0, tool = false) => {
    const { log, error } = console
    const old = process.exitCode
    const lines = []
    console.log = console.error = line => lines.push(line)
    try {
      if (tool) main(argv)
      else await cli(['doctor', ...argv])
      assert.equal(process.exitCode, code, lines.join('\n'))
      return lines.join('\n')
    } finally {
      console.log = log
      console.error = error
      process.exitCode = old
    }
  }
  const saved = process.env.THEN_LATER_LANG
  t.after(() => { if (saved === undefined) delete process.env.THEN_LATER_LANG
    else process.env.THEN_LATER_LANG = saved })
  process.env.THEN_LATER_LANG = 'en'
  for (const result of [await run([dir]), await run(['--lang', 'en'], 2), await run(['--help']), await run(['--bad'], 2, true)]) {
    assert.doesNotMatch(result, /\p{Script=Han}/u)
  }
  assert.match(await run([dir, '--lang=zh']), /^体检：/)
  const oldEnv = process.env
  try {
    process.env = { ...oldEnv, THEN_LATER_DATA_DIR: dir, WHALE_DATA_DIR: path.join(dir, 'other') }
    const conflict = await run([], 2, true)
    assert.doesNotMatch(conflict, /\p{Script=Han}/u)
    assert.ok(conflict.includes('(' + dir + ')') && conflict.includes(path.join(dir, 'other')))
    assert.match(await run([], 2, true), /WHALE_DATA_DIR/)
  } finally {
    process.env = oldEnv
  }
  process.env.THEN_LATER_LANG = 'zh'
  fs.writeFileSync(path.join(dir, 'self-experience.jsonl'), Buffer.from([255, 10]))
  fs.writeFileSync(path.join(dir, 'manifest.json'), '{}')
  const result = await run(['--lang', 'en', dir], 1)
  assert.doesNotMatch(result, /\p{Script=Han}|undefined/u)
  assert.match(result, /Invalid UTF-8/)
  assert.match(result, /manifest.json/)
  assert.equal(result, await run(['--data=' + dir, '--lang=en'], 1, true))
  const json = async lang => {
    const { at, ...rest } = JSON.parse(await run([dir, '--lang', lang, '--json'], 1))
    return rest
  }
  assert.deepEqual(await json('en'), await json('zh'))
})

test('断链、旧副本和向量提醒都来自同一次体检，不回显审计正文', t => {
  const dir = setup(t)
  const file = path.join(dir, 'audit.jsonl')
  record(dir, { actor: 'reader', action: 'read', ids: ['one'], note: '不应显示' })
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('reader', 'another'))
  fs.writeFileSync(path.join(dir, 'meaning-vectors.v1.jsonl'), '{}')
  fs.writeFileSync(path.join(dir, '.memory.sqlite.migrating-123-abcdef12'), 'private')
  const report = runDoctor(dir)
  assert.equal(report.ok, false)
  const text = renderReport(report, { lang: 'en' })
  assert.doesNotMatch(text, /\p{Script=Han}|private|undefined/u)
  assert.match(text, /audit chain broken at line 1/)
  assert.match(text, /Notice: .*withdrawn text/)
  assert.match(text, /Notice: .*no final newline/)
  assert.match(renderReport(report, { lang: 'zh' }), /audit.jsonl 第 1 行审计链断了：内容和封印对不上：这一行被改过/)
})
