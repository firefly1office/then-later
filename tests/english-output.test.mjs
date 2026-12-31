// lang: 'en' 时，给模型和用户看的整段文字都是英文：存进去的全是英文，出来就不该有一个汉字，也没有全角标点。
// 不传 lang 的照旧是中文，和写明 zh 一样。工具说明和报错一直是「English（中文）」，不在这里查（见 mcp.test.mjs）。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildTools } from '../packages/core/bin/mcp.mjs'
import { createActiveMemory } from '../packages/core/lib/active-memory.js'
import { renderBook } from '../packages/core/lib/book.js'
import * as chapterEvents from '../packages/core/lib/chapter-events.js'
import { buildCueTable } from '../packages/core/lib/cue-table.js'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { NOTE as IMAGINED_NOTE } from '../packages/core/lib/imagined.js'
import { surface } from '../packages/core/lib/injection.js'
import { recap, renderRecap } from '../packages/core/lib/recap.js'
import * as exp from '../packages/core/lib/self-experience.js'
import * as selfMemory from '../packages/core/lib/self-memory.js'
import * as selfSettings from '../packages/core/lib/self-settings.js'
import { safeRemove, tmpDir } from './_safety.mjs'

const cli = path.join(fileURLToPath(new URL('../', import.meta.url)), 'adapters/cli/memory-cli.mjs')
const CHINESE = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u
const noChinese = (text, where) => {
  const at = CHINESE.exec(text)
  assert.equal(at, null, where + ' 里还有中文：' + (at ? text.slice(Math.max(0, at.index - 30), at.index + 30) : ''))
}
// 这两样不算没翻：kind 不写时库存的是「其它」，那是数据；想象抽屉那句固定说明一直是「English（中文）」
const leaveOut = (json) => json.replace(/"kind": ?"其它"/g, '').replaceAll(IMAGINED_NOTE, '')
const PRIVATE = 'local:owner'
const nextMs = () => { const t = Date.now(); while (Date.now() <= t) { /* 等到下一毫秒 */ } }

// 一份全英文的记忆：引用（含找不到的）、后记、感觉变了、想通、放下、又拾起、联想、章节、封存都有
function library(t) {
  const data = tmpDir('english-output-')
  t.after(() => safeRemove(data))
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  const add = (input) => { const row = exp.addExperience(mem, input); nextMs(); return row.id }
  const lamp = add({ text: 'Finished the lighthouse chapter', scene: 'By the window', feeling: ['calm', 'tired'], thought: 'The keeper is afraid of the dark', unfinished: 'Did the boat come back?', quote: { text: 'The lamp stayed lit', source: 'The Lighthouse' }, weight: 'important', kind: 'reading' })
  const gone = add({ text: 'A line that will be withdrawn' })
  const look = add({ text: 'Always waiting for someone else to speak first', refs: [lamp, gone], kind: 'look-back' })
  eraseExperience(mem, { id: gone, reason: 'withdrawn in a test', actor: 'self' })
  const umbrella = add({ text: 'Saw a mending stall', unfinished: 'Learn to mend an umbrella' })
  const letter = add({ text: 'Started a letter', unfinished: 'Finish the letter' })
  for (let i = 1; i <= 6; i += 1) add({ text: 'Small errand number ' + i, unfinished: 'Errand ' + i })
  exp.reviseExperience(mem, { id: lamp, thought: 'She keeps the light on for late boats', feeling: ['relieved'] })
  exp.reviseExperience(mem, { id: look, thought: 'Spoke first today', feeling: ['proud'] })
  exp.setUnfinishedState(mem, { id: lamp, choice: 'done' })
  exp.setUnfinishedState(mem, { id: umbrella, choice: 'shelved' })
  exp.setUnfinishedState(mem, { id: letter, choice: 'done' })
  nextMs()
  exp.setUnfinishedState(mem, { id: letter, choice: 'reopen' })
  exp.linkExperiences(mem, { from: lamp, to: umbrella, reason: 'Both are about waiting' })
  const chapter = chapterEvents.open(mem, { name: 'That winter', from: '2026-01-01' })
  chapterEvents.rename(mem, { id: chapter.id, name: 'The lighthouse days' })
  const sealed = add({ text: 'Something kept away' })
  exp.setSealed(mem, { id: sealed, sealed: true })
  return { data, mem, lamp, look, umbrella, sealed }
}

test('回顾：lang en 整段英文，不传跟 zh 一样', (t) => {
  const { mem } = library(t)
  const rc = recap(mem)
  const en = renderRecap(rc, { lang: 'en' })
  noChinese(en, '回顾')
  for (const part of ['Finished the lighthouse chapter', 'calm, tired', 'look-back)', 'She keeps the light on', 'relieved', 'figured out', 'set aside', 'Finish the letter', 'Errand 6', 'look-back --refs']) assert.ok(en.includes(part), part)
  noChinese(renderRecap(recap(mem, { days: 1, now: new Date(Date.now() + 9 * 86400000) }), { lang: 'en' }), '什么都没有的回顾')
  assert.equal(renderRecap(rc), renderRecap(rc, { lang: 'zh' }))
  assert.match(renderRecap(rc), /^【这几天（/)
})

test('书：lang en 整本英文，翻回那天、全量视图、空的都是；书名她起了就用她的', (t) => {
  const { mem, lamp } = library(t)
  const en = renderBook(mem, { lang: 'en' })
  noChinese(en, '书')
  for (const part of ['# Her autobiography', '## The lighthouse days', 'formerly "That winter"', '### ', ' · reading · important', '> The lamp stayed lit (The Lighthouse)', '**Later**', 'can no longer be found', 'Both are about waiting']) assert.ok(en.includes(part), part)
  noChinese(renderBook(mem, { lang: 'en', asOf: new Date().toISOString() }), '翻回那天的书')
  const all = renderBook(mem, { lang: 'en', includeSealed: true, reason: 'test:full-view' })
  noChinese(all, '连封存一起的书')
  assert.match(all, /Something kept away[^]*sealed/)
  const empty = tmpDir('english-output-'); t.after(() => safeRemove(empty))
  noChinese(renderBook(empty, { lang: 'en' }), '空的书')
  assert.match(renderBook(mem, { lang: 'en', title: 'What Lamp wrote down' }), /^# What Lamp wrote down\n/)
  const now = new Date()
  assert.equal(renderBook(mem, { now }), renderBook(mem, { now, lang: 'zh' }))
  assert.ok(renderBook(mem).includes(lamp) === false && renderBook(mem).startsWith('# 她的自传\n'))
})

test('递给模型的那一块：lang en 整段英文，连迟疑提醒和节选都是', (t) => {
  const { mem } = library(t)
  const ask = { chatKey: PRIVATE, text: 'lighthouse chapter finished' }
  const cueTable = buildCueTable(exp.loadAll(mem))
  const plain = surface(mem, { ...ask, lang: 'en' })
  assert.equal(plain.reason, 'ok')
  noChinese(plain.block, '注入块')
  const hinted = surface(mem, { ...ask, lang: 'en', cueTable })
  assert.equal(hinted.cue.hint, true)
  noChinese(hinted.block, '带迟疑提醒的注入块')
  assert.equal(hinted.block.split('\n').length, plain.block.split('\n').length + 1, '迟疑提醒只多一行')
  noChinese(surface(mem, { ...ask, lang: 'en', excerptChars: 80 }).block, '节选的注入块')
  const time = /现在时间：.*/
  assert.equal(surface(mem, { ...ask, cueTable }).block.replace(time, ''), surface(mem, { ...ask, cueTable, lang: 'zh' }).block.replace(time, ''))
  assert.match(surface(mem, ask).block, /^【当时】/)
})

test('当前回合递出来的那一句：lang en 每一种开头都是英文', async (t) => {
  const { mem } = library(t)
  const wake = createActiveMemory(mem, { chatKey: PRIVATE, allows: () => true, port: 1, lang: 'en' })
  const open = await wake({ turn: 1, trigger: 'wake' })
  assert.equal(open.reason, 'open-item')
  noChinese(open.block, '唤醒时的未完事项')
  assert.match((await createActiveMemory(mem, { chatKey: PRIVATE, allows: () => true, port: 1 })({ turn: 1, trigger: 'wake' })).block, /^我先前记下的未完事项：/)
  // 本机模型用替身：答「第一段说得上」
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const body = JSON.parse(init.body)
    const content = body.grammar ? (body.grammar.includes('AB') ? 'B' : '1') : JSON.stringify({ slot: 'x', claim: 'x', actual: 'x', verdict: '成立', passage: 1 })
    return { ok: true, text: async () => JSON.stringify({ choices: [{ message: { content }, logprobs: { content: [{ logprob: 0 }] } }] }) }
  })
  const layersSeen = new Set()
  for (const text of ['Finished the lighthouse chapter', 'The keeper is afraid of the dark', 'She keeps the light on for late boats', 'relieved', 'Spoke first today']) {
    const said = await createActiveMemory(mem, { chatKey: PRIVATE, allows: () => true, port: 1, lang: 'en' })({ turn: 1, trigger: 'message', text })
    if (!said.block) continue
    layersSeen.add(said.layer)
    noChinese(said.block, '来消息时递出的（' + said.layer + '）')
  }
  assert.ok(layersSeen.size >= 1, '至少有一句真的递出来了')
})

test('自述记忆块、设置改动：lang en 是英文，不传照旧', (t) => {
  const { mem, data } = library(t)
  const items = selfMemory.recall(mem, 'lighthouse')
  noChinese(selfMemory.renderBlock(items, { lang: 'en' }), '自述记忆块')
  assert.match(selfMemory.renderBlock(items), /^【我的记忆（我自己的，不是谁告诉我的）】\n/)
  assert.match(selfMemory.renderBlock(items, { lang: 'en', title: 'Mine' }), /^Mine\n/)
  selfSettings.save(data, { readingPerDay: 80 }, 'less is fine', { lang: 'en' })
  const row = exp.loadAll(mem).at(-1)
  assert.equal(row.source, 'own-decision')
  noChinese(row.then.text + row.kind, '改设置写进经历的那句')
})

// 每个工具的参数：读的、写的都真跑一次
const callsFor = ({ lamp, look, umbrella }) => [
  ['memory_detail', { query: 'What did the keeper fear?' }], ['memory_recall', { query: 'lighthouse chapter' }], ['memory_recall', { query: 'volcano' }],
  ['memory_recall', { query: 'lighthouse chapter', candidates: true, excerptChars: 80 }], ['memory_read', { id: lamp }], ['memory_read', { id: 'exp_nope' }], ['memory_read', { id: 'exp_nope', asOf: '2026-01-01' }], ['memory_read', { id: look }],
  ['memory_recap', {}], ['memory_chapters', {}], ['memory_book', {}], ['memory_waking', {}], ['memory_waking', {}],
  ['memory_write', { text: 'Bought a new notebook', kind: 'writing' }], ['memory_write', { text: 'Bought a new notebook', kind: 'writing' }],
  ['memory_revise', { id: lamp, thought: 'Still thinking about it' }], ['memory_unfinished', { id: umbrella, state: 'reopen' }],
  ['memory_seal', { id: umbrella, sealed: true, dryRun: true }], ['memory_link', { from: lamp, to: look, reason: 'Both in winter' }],
  ['memory_chapter', { action: 'open', name: 'Short days', from: '2026-02-01', to: '2026-02-03' }],
  ['memory_unsaid', { action: 'leave', kind: 'draft', text: 'Never mind' }], ['memory_unsaid', { action: 'list' }],
  ['memory_imagined', { action: 'leave', text: 'A house by the sea' }], ['memory_imagined', { action: 'list' }],
  ['memory_attention', { turn: 1, trigger: 'wake' }], ['memory_search', { query: 'lighthouse' }], ['memory_search', { query: 'volcano' }]
]

test('MCP：--lang en 时，工具的标题、参数说明和每个工具交回的文字都是英文', async (t) => {
  const lib = library(t)
  process.env.THEN_LATER_LOCAL_RECALL_PORT = '1'
  t.after(() => { delete process.env.THEN_LATER_LOCAL_RECALL_PORT })
  const cfg = { mem: lib.mem, data: lib.data, owner: true, imagined: true, searchExtensions: true, lang: 'en' }
  const tools = new Map(buildTools(cfg).map((tool) => [tool.name, tool]))
  for (const tool of [...tools.values(), ...buildTools({ ...cfg, imagined: false })]) {
    noChinese(tool.title, tool.name + ' 的标题')
    noChinese(JSON.stringify(tool.inputSchema), tool.name + ' 的参数说明')
  }
  const calls = callsFor(lib)
  // 本机模型的两个查询工具交回的是原文和编号，没有库写的话，要起真模型才跑得出来
  assert.deepEqual([...tools.keys()].filter((name) => !calls.some((c) => c[0] === name)), ['memory_recall_local', 'memory_recall_dual'])
  for (const [name, args] of calls) {
    const out = await tools.get(name).run(args)
    assert.notEqual(out.ok, false, name + '：' + JSON.stringify(out))
    noChinese(leaveOut(JSON.stringify(out)), name + ' ' + JSON.stringify(args))
  }
})

test('MCP：不传 lang 和写明 zh，工具表一字不差', () => {
  const cfg = { mem: '', data: '', owner: true, imagined: true, searchExtensions: true }
  const shown = (lang) => buildTools({ ...cfg, ...lang }).map(({ run, ...tool }) => tool)
  assert.deepEqual(shown({}), shown({ lang: 'zh' }))
  assert.equal(shown({})[1].title, '想起')
})

test('命令行：--lang en 时，每个命令交回的文字都是英文', (t) => {
  const lib = library(t)
  const { data, lamp, look, umbrella } = lib
  const runIn = (dir, status, ...args) => {
    const r = spawnSync(process.execPath, [cli, ...args, '--data', dir, '--lang', 'en'], { encoding: 'utf8', env: { ...process.env, THEN_LATER_LANG: 'zh' } })
    assert.equal(r.status, status, args.join(' ') + '\n' + r.stdout + r.stderr)
    noChinese(leaveOut(r.stdout), args.join(' '))
    return JSON.parse(r.stdout)
  }
  const run = (...args) => runIn(data, 0, ...args)
  run('write', '--text', 'Walked home in the rain')
  for (const args of [['recall', '--query', 'lighthouse'], ['recall', '--query', 'lighthouse', '--explain', 'true'], ['read'], ['read', '--id', lamp], ['read', '--id', 'exp_nope'], ['read', '--id', 'exp_nope', '--as-of', '2026-01-01'],
    ['detail', '--query', 'What did the keeper fear?'], ['memory-layers'], ['changed'], ['revise', '--id', look, '--thought', 'Once more'], ['unfinished', '--id', umbrella, '--state', 'reopen'],
    ['seal', '--id', umbrella, '--dry-run', 'true'], ['unseal', '--id', umbrella, '--dry-run', 'true'], ['recap'], ['link', '--from', lamp, '--to', look, '--reason', 'Same winter'], ['chapter', 'list'],
    ['chapter', 'open', '--name', 'Short days', '--from', '2026-02-01', '--to', '2026-02-03'], ['book'], ['waking'], ['memory', '--query', 'lighthouse'],
    ['unsaid', 'leave', '--text', 'Never mind', '--chat', PRIVATE], ['unsaid', 'list', '--chat', PRIVATE], ['imagined', 'leave', '--text', 'A house by the sea', '--chat', PRIVATE], ['imagined', 'list', '--chat', PRIVATE],
    ['settings', 'get'], ['settings', 'set', '--json', '{"readingPerDay":60}'], ['settings', 'get'], ['purge']]) run(...args)
  // 库里有一处引用指向撤回了的经历，不算缺；另放一处真找不到的，体检只报这一处；空目录体检另有几句话
  runIn(data, 0, 'doctor')
  const own = path.join(lib.mem, 'self-experience.jsonl'), kept = fs.readFileSync(own)
  fs.appendFileSync(own, JSON.stringify({ id: 'exp_lost1', at: '2026-01-01T00:00:00.000Z', day: '2026-01-01', then: { text: 'Cites a lost line', refs: ['exp_nowhere1'] } }) + '\n')
  assert.deepEqual(runIn(data, 1, 'doctor').checks.filter((c) => !c.ok).map((c) => c.name), ['Refs are complete'])
  fs.writeFileSync(own, kept)
  const empty = tmpDir('english-output-'); t.after(() => safeRemove(empty))
  runIn(empty, 0, 'doctor')
  const first = run('prompt', 'set', '--text', 'Speak softly').version
  assert.equal(run('prompt', 'set', '--text', 'Speak softly').noop, true)
  run('prompt', 'set', '--text', 'Speak plainly')
  run('prompt', 'revert', '--version', first)
  for (const args of [['prompt', 'get'], ['prompt', 'history'], ['recap'], ['book']]) run(...args)
  // 两条旧经历共用一个旧编号、后记挂在它上面：提醒人核对的那句也是英文
  const shared = ['exp_old1', 'exp_old2'].map((id) => ({ id, formerId: 'exp_legacy_202403011012', at: '2026-01-01T00:00:00.000Z', day: '2026-01-01', then: { text: 'An old line ' + id } }))
  fs.appendFileSync(path.join(lib.mem, 'self-experience.jsonl'), shared.map((r) => JSON.stringify(r) + '\n').join(''))
  fs.appendFileSync(path.join(lib.mem, 'later-events.jsonl'), JSON.stringify({ id: 'exp_legacy_202403011012', at: '2026-01-02T00:00:00.000Z', thought: 'Whose is this?' }) + '\n')
  assert.equal(run('read').pending.items.length, 1)
  run('purge', '--yes', 'true')
})

test('命令行：库里有坏行时，英文体检整句是英文、带着目录，中文体检照旧', (t) => {
  for (const [file, zh] of [['self-experience.jsonl', /经历文件有 1 行无法解析/], ['seal-events.jsonl', /封存日志有 1 行无法解析/], ['tombstones.jsonl', /墓碑文件有 1 行无法解析/]]) {
    const data = tmpDir('english-output-'); t.after(() => safeRemove(data))
    const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
    exp.addExperience(mem, { text: 'one good line' })
    fs.appendFileSync(path.join(mem, file), '{broken\n')
    const failed = (lang) => {
      const r = spawnSync(process.execPath, [cli, 'doctor', '--data', data, '--lang', lang], { encoding: 'utf8' })
      assert.equal(r.status, 1, file + r.stdout + r.stderr)
      return JSON.parse(r.stdout).checks.filter((c) => !c.ok).map((c) => c.detail)
    }
    const en = failed('en'), cn = failed('zh')
    assert.ok(en.length > 0 && en.length === cn.length, file)
    for (const detail of en) assert.doesNotMatch(detail, CHINESE, file)
    assert.ok(en.some((detail) => /^Invalid data rows: 1\. Run then-later doctor ".+"\. [A-Z_]+$/.test(detail) && detail.includes(mem)), file)
    assert.ok(cn.some((detail) => zh.test(detail)), file)
  }
})

test('命令行：不是数据坏了的错，英文体检照原话说，路径和原因都在', (t) => {
  const { data } = library(t)
  const nowhere = path.join(data, 'nowhere')
  const r = spawnSync(process.execPath, [cli, 'doctor', '--data', data, '--lang', 'en'], { encoding: 'utf8', env: { ...process.env, TEMP: nowhere, TMP: nowhere, TMPDIR: nowhere } })
  assert.equal(r.status, 1, r.stdout + r.stderr)
  const details = JSON.parse(r.stdout).checks.filter((c) => !c.ok).map((c) => c.detail)
  assert.ok(details.some((d) => /ENOENT.*nowhere/.test(d)), details.join('\n'))
  for (const detail of details) assert.doesNotMatch(detail, /^Operation failed/)
})

test('命令行：zh 开头的都当中文，跟 MCP 一样；别的当英文', (t) => {
  const { data } = library(t)
  const recapOf = (args, env = {}) => {
    const r = spawnSync(process.execPath, [cli, 'recap', '--data', data, ...args], { encoding: 'utf8', env: { ...process.env, THEN_LATER_LANG: '', WHALE_LANG: '', LC_ALL: 'en_US.UTF-8', ...env } })
    assert.equal(r.status, 0, r.stdout + r.stderr)
    return /这几天/.test(r.stdout) ? 'zh' : 'en'
  }
  for (const lang of ['zh', 'zh-CN', 'zh_TW', 'ZH']) {
    assert.equal(recapOf(['--lang', lang]), 'zh', lang)
    assert.equal(recapOf([], { THEN_LATER_LANG: lang }), 'zh', lang)
  }
  assert.equal(recapOf([], { LC_ALL: 'zh_CN.UTF-8' }), 'zh')
  assert.equal(recapOf(['--lang', 'en'], { THEN_LATER_LANG: 'zh' }), 'en')
  assert.equal(recapOf(['--lang', 'fr']), 'en')
  assert.equal(recapOf([]), 'en')
})
