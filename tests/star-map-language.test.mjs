import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpDir, safeRemove } from './_safety.mjs'
import { addExperience, markRecalled, reviseExperience } from '../packages/core/lib/self-experience.js'
import { generateStarMap, writeStarMap } from '../tools/star-map.mjs'

const english = value => assert.doesNotMatch(value, /\p{Script=Han}|[，。；：（）]/u)
test('星图中英文只换展示。空图中文原样，悬停、图例、列表和日期都有英文', t => {
  const root = tmpDir('tl-map-')
  t.after(() => safeRemove(root))
  const dir = path.join(root, 'mem')
  fs.mkdirSync(dir)
  const now = new Date(2026, 0, 2, 12, 34)
  const zh = () => generateStarMap(dir, { now, lang: 'zh' })
  const en = () => generateStarMap(dir, { now, lang: 'en' })
  const original = zh().html.replace(/<style>[^]*?<\/style>/, '')
  assert.equal(createHash('sha256').update(original).digest('hex'), '3434bae947a0f7e17ae3d8b7798645e30188a9339b174f1a4212d10dfae3ff53')
  english(en().html)
  const { id } = addExperience(dir, { text: 'Reading', thought: 'A good book', unfinished: 'Finish it' })
  addExperience(dir, { text: 'At the library', refs: [id] })
  markRecalled(dir, id)
  reviseExperience(dir, { id, thought: 'Worth reading again' })
  const { html, stats } = en()
  assert.deepEqual(stats, zh().stats)
  english(html)
  for (const text of ['lang="en"', 'Memory star map', 'Thought at the time', 'Unfinished', '1 recall', '1 later note', '1 link', 'List experiences']) assert.ok(html.includes(text), text)
  assert.match(zh().html, /当时想：A good book/)
  addExperience(dir, { text: '保留<原文>', kind: '自定类别' })
  const out = path.join(root, 'out.html')
  writeStarMap(dir, out, { lang: 'en', title: '我的星空' })
  const custom = fs.readFileSync(out, 'utf8')
  for (const word of ['保留&lt;原文&gt;', '我的星空', '自定类别']) assert.ok(custom.includes(word))
  fs.writeFileSync(path.join(dir, 'recall-events.jsonl'), 'bad\n')
  assert.throws(en, e => {
    english(e.message)
    return e.code === 'STARMAP_EVENT_CORRUPT'
  })
})

test('星图命令行的英文环境与显式覆盖，落盘回执和 JSON', async t => {
  const root = tmpDir('tl-map-cli-')
  t.after(() => safeRemove(root))
  const dir = path.join(root, 'mem')
  fs.mkdirSync(dir)
  addExperience(dir, { text: 'Reading' })
  const file = path.join(root, 'map.html')
  const argv = process.argv
  const old = process.env.THEN_LATER_LANG
  const log = console.log
  try {
    process.env.THEN_LATER_LANG = 'en'
    const script = fileURLToPath(new URL('../tools/star-map.mjs', import.meta.url))
    const lines = []
    console.log = line => lines.push(line)
    for (const [i, flags] of [[], ['--lang=zh', '--json'], ['--lang', 'en', '--json']].entries()) {
      process.argv = [process.execPath, script, '--data=' + dir, '--out=' + file, '--now=2026-01-01', ...flags]
      await import('../tools/star-map.mjs?lang-test=' + i)
      const html = fs.readFileSync(file, 'utf8')
      if (i === 1) assert.match(html, /<html lang="zh-CN">/)
      else english(html)
    }
    english(lines[0] + lines[1])
    assert.match(lines[1], /Saved/)
    assert.deepEqual(JSON.parse(lines[2]), JSON.parse(lines[3]))
  } finally {
    console.log = log
    process.argv = argv
    if (old === undefined) delete process.env.THEN_LATER_LANG
    else process.env.THEN_LATER_LANG = old
  }
})
