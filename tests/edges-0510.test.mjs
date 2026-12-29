// 0.51 发版前复核收掉的几条：都是这一版改动里带进来、会碰到老用户的。每条一个用例，全部用临时目录和虚构数据。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { safeRemove, tmpDir } from './_safety.mjs'
import * as exp from '../packages/core/lib/self-experience.js'
import * as archive from '../packages/core/lib/archive.js'
import * as facts from '../packages/core/lib/fact-key.js'
import { eraseExperience, internals as eraseInternals } from '../packages/core/lib/erase.js'
import { restoreCheck, main as restoreMain } from '../packages/core/lib/ops/restore-check.js'
import { tornWithdrawal } from '../packages/core/lib/withdrawal-plan.js'
import { buildWakingBlock } from '../packages/core/lib/waking.js'
import { memoryLayers, searchMemory } from '../packages/core/index.js'
import { createActiveMemory } from '../packages/core/lib/active-memory.js'
import { createServer } from '../packages/core/bin/mcp.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const cliFile = path.join(root, 'packages/core/bin/cli.mjs')
const RECORDS = 'self-experience.jsonl'
const AT = '2026-12-01T04:00:00.000Z'
const sqlite = typeof process.getBuiltinModule === 'function' ? process.getBuiltinModule('node:sqlite') : null

const line = (x) => JSON.stringify(x) + '\n'
const row = (id, text = id, rest = {}) => ({ id, at: AT, day: '2026-12-01', then: { text }, ...rest })
const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null)
const erase = (mem, id) => eraseExperience(mem, { id, actor: 'test', reason: '模拟撤回', now: AT })

function place(t) {
  const work = tmpDir('whale-edges-0510-')
  t.after(() => safeRemove(work))
  const data = path.join(work, 'data')
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  fs.mkdirSync(mem, { recursive: true })
  return { work, data, mem, file: path.join(mem, RECORDS), pack: () => archive.exportArchive(mem, path.join(work, 'out')).dir }
}
function cli(work, args, lang = 'zh', more = {}) {
  const env = { ...process.env, THEN_LATER_LANG: lang, THEN_LATER_DATA_DIR: '', WHALE_DATA_DIR: '', ...more }
  const r = spawnSync(process.execPath, [cliFile, ...args], { cwd: work, encoding: 'utf8', env, timeout: 60_000 })
  let json
  try { json = JSON.parse(r.stdout) } catch { /* 不是 JSON 就看 stderr */ }
  return { status: r.status, json, text: r.stdout + r.stderr }
}

// ---- 撤回 ----

test('撤回到一半，同步软件换上一份一样长、顺序不同的文件：停下来，别的行不动', (t) => {
  const { mem, file } = place(t)
  const a = line(row('A', '赤石')), b = line(row('B', '青石'))
  fs.writeFileSync(file, a + b)
  eraseInternals.beforeDelete = () => fs.writeFileSync(file, b + a)
  t.after(() => { eraseInternals.beforeDelete = null })
  assert.throws(() => erase(mem, 'A'), { code: 'CONCURRENT_WRITE' })
  assert.equal(read(file), b + a, '换上来的那份一个字节都没动')
})

// ---- 写到一半的半行 ----

const torn = (text, keys, ids) => tornWithdrawal({ row: null, text }, keys, new Set(ids))
test('半行认主：只认最外层写全了的归属字段', () => {
  assert.equal(torn('{"id":"old1","then":{"text":"剩下的', ['id'], ['old1']), true)
  assert.equal(torn('{"id":"old10","then":{"text":"剩下的', ['id'], ['old1']), false, 'old10 不是 old1')
  assert.equal(torn('{"id":"old1', ['id'], ['old1']), false, '编号只写了一截，可能是 old10')
  assert.equal(torn('{"id":"B","then":{"text":"说起 old1', ['id'], ['old1']), false, '正文里提到的不算')
  assert.equal(torn('{"expId":"B","note":"另查 old1"', ['expId'], ['old1']), false, '备注里提到的不算')
  assert.equal(torn('{"id":"B","then":{"id":"old1","text":"x', ['id'], ['old1']), false, '里层的同名字段不算')
  assert.equal(torn('{"id":"old1","then":{"te{"id":"kept","then":{"text":"别人的"}}', ['id'], ['old1']), false, '两行粘在一起，删掉会连别人的一起丢')
  assert.equal(torn('{"id":"old1","then":{"text":"剩下的\0\0\0', ['id'], ['old1']), true, '断过电的盘，末尾补着一串 0')
  assert.equal(torn('null', ['id'], ['null']), false)
})

test('恢复：别人的半行不因编号像、备注里提到就被删', (t) => {
  for (const id of ['old1', 'old10', 'ok']) {
    const { work, mem, file, pack } = place(t)
    fs.writeFileSync(file, line(row('old1')) + line(row('kept')))
    assert.equal(erase(mem, 'old1').ok, true)
    fs.appendFileSync(file, '{"id":"' + id + '","then":{"text":"仅剩的文字')
    const into = path.join(work, 'copy')
    assert.equal(archive.importArchive(pack(), into).ok, true)
    assert.equal(read(path.join(into, RECORDS)).includes('仅剩的文字'), id !== 'old1', id)
  }
})

test('恢复：B 的事实坏了一行，备注里写着撤回过的编号，不能删掉它再放行旧值', (t) => {
  const { work, mem, file, pack } = place(t)
  const both = line(row('A1')) + line(row('B'))
  fs.writeFileSync(file, both)
  erase(mem, 'A1')
  fs.writeFileSync(file, both)
  const log = path.join(mem, 'fact-events.jsonl')
  facts.setFact(mem, { expId: 'B', key: '站台.方向', value: '北' })
  facts.setFact(mem, { expId: 'B', key: '站台.方向', value: '南', note: '另查 A1' })
  fs.writeFileSync(log, read(log).trimEnd().slice(0, -1))
  const into = path.join(work, 'copy')
  let value
  try {
    archive.importArchive(pack(), into)
    value = facts.currentFacts(into).map((r) => r.value)
  } catch (error) { value = error.code }
  assert.notDeepEqual(value, ['北'], '不能把改过的旧值当成现在的')
})

test('恢复：末尾没写完的半行照原样放回，不补换行', (t) => {
  for (const log of [RECORDS, 'later-events.jsonl']) {
    const { work, mem, file, pack } = place(t)
    const full = line(row('gone')) + line(row('stay'))
    fs.writeFileSync(file, full)
    erase(mem, 'gone')
    fs.writeFileSync(file, full) // 旧备份又把撤回过的带了回来
    if (log !== RECORDS) fs.writeFileSync(path.join(mem, log), line({ id: 'gone', thought: '撤回的后记', day: '2026-12-01' }))
    fs.appendFileSync(path.join(mem, log), '{"id":"different","' + (log === RECORDS ? 'then":{"text' : 'thought') + '":"尾行')
    const from = pack()
    const into = path.join(work, 'copy')
    assert.equal(archive.importArchive(from, into).ok, true)
    const back = read(path.join(into, log))
    assert.ok(back.endsWith('"尾行'), log)
    assert.ok(!back.includes('撤回的后记') && !back.includes('"gone"'), log)
    assert.notEqual(restoreCheck({ from }).verdict, '不可恢复', log)
  }
})

test('恢复：和日志同名的是个目录，当作没有这份日志，两种恢复都行', (t) => {
  for (const name of ['autobiography.jsonl', 'unsaid-events.jsonl']) {
    const { work, mem, file, pack } = place(t)
    fs.writeFileSync(file, line(row('a')))
    fs.mkdirSync(path.join(mem, name))
    fs.writeFileSync(path.join(mem, name, 'x'), '用户自己的')
    const from = pack()
    assert.equal(archive.importArchive(from, path.join(work, 'copy')).ok, true, name)
    assert.equal(archive.importArchive(from, mem, { force: true }).ok, true, name)
  }
})

test('恢复演练：包坏了就退 1，中文英文一样', (t) => {
  const { mem, file, pack } = place(t)
  fs.writeFileSync(file, line(row('a')))
  const from = pack()
  fs.rmSync(path.join(from, RECORDS))
  const { log } = console
  const before = { lang: process.env.THEN_LATER_LANG, code: process.exitCode }
  t.after(() => {
    console.log = log
    process.exitCode = before.code
    if (before.lang === undefined) delete process.env.THEN_LATER_LANG
    else process.env.THEN_LATER_LANG = before.lang
  })
  const codes = ['zh', 'en'].map((lang) => {
    process.env.THEN_LATER_LANG = lang
    console.log = () => {}
    try { restoreMain(['--from', from]); return process.exitCode } finally { console.log = log; process.exitCode = before.code }
  })
  assert.deepEqual(codes, [1, 1])
})

test('恢复演练：英文从头到尾只有英文，好坏和中文说的一样；直接调库不传 lang 还是中文', (t) => {
  const add = (name, bytes) => (mem) => fs.appendFileSync(path.join(mem, name), bytes)
  const damage = {
    '没坏': () => {},
    '末尾断了半行': add(RECORDS, '{"id":"b","then":{"text":"写到一'),
    '坏字节': add(RECORDS, Buffer.concat([Buffer.from('{"id":"c","at":"' + AT + '","then":{"text":"'), Buffer.from([0xff]), Buffer.from('"}}\n')])),
    '后记有坏行': add('later-events.jsonl', '坏了\n'),
    '事实有坏行': add('fact-events.jsonl', '坏了\n'),
    '封存日志有坏行': add('seal-events.jsonl', '坏了\n'),
    '设置读不成': add('self-settings.json', '{"a":'),
    '主文件丢了': (mem) => { add('later-events.jsonl', line({ id: 'a', thought: '后来', day: '2026-12-01' }))(mem); fs.rmSync(path.join(mem, RECORDS)) },
    '只有清单动过': (mem, from) => { const f = path.join(from, 'manifest.json'); fs.writeFileSync(f, read(f) + '\n'); fs.writeFileSync(path.join(from, 'extra.txt'), 'x') },
    '包里少了文件': (mem, from) => fs.rmSync(path.join(from, RECORDS))
  }
  for (const [name, spoil] of Object.entries(damage)) {
    const { data, mem, file, pack } = place(t)
    fs.writeFileSync(file, line(row('a', '去海边')))
    let from
    if (spoil.length < 2) { spoil(mem); from = pack() } else { from = pack(); spoil(mem, from) }
    fs.mkdirSync(data + '-other')
    for (const original of [undefined, data, data + '-other']) {
      const zh = restoreCheck({ from, data: original })
      const en = restoreCheck({ from, data: original, lang: 'en' })
      const said = JSON.stringify({ ...en, from: '' })
      assert.doesNotMatch(said, /\p{Script=Han}|[，。；：（）、]|undefined/u, name)
      assert.match(zh.verdict, /恢复/, name)
      assert.equal(en.verdict === 'Cannot restore', zh.verdict === '不可恢复', name)
      assert.deepEqual(en.checks.map((c) => [c.ok, c.fatal]), zh.checks.map((c) => [c.ok, c.fatal]), name)
      assert.deepEqual([en.ok, en.diffs?.length, en.notes?.length], [zh.ok, zh.diffs?.length, zh.notes?.length], name)
    }
  }
  const { work, data, mem, pack } = place(t)
  exp.addExperience(mem, { text: '去海边' })
  const from = pack()
  const drill = () => { const r = cli(work, ['restore-check', '--from', from, '--data', data], 'en'); return [r.status, r.json.verdict] }
  assert.deepEqual(drill(), [0, 'Can be restored, and matches the original data'])
  exp.addExperience(mem, { text: '备份以后又写的' })
  assert.deepEqual(drill(), [2, 'Can be restored, but differs from the original data'])
})

test('恢复演练：库里的封存核不了，英文也说得出原因，不只给一个代号', { skip: !sqlite && '这个 Node 没有 node:sqlite' }, (t) => {
  const { mem, pack } = place(t)
  const { id } = exp.addExperience(mem, { text: '去海边' })
  exp.setSealed(mem, { id })
  const moved = spawnSync(process.execPath, [path.join(root, 'tools/migrate-storage.mjs'), mem, '--write'], { encoding: 'utf8', timeout: 60_000 })
  assert.equal(moved.status, 0, moved.stdout + moved.stderr)
  fs.writeFileSync(path.join(mem, 'seal-events.jsonl'), '') // 断电时库落了盘，JSONL 没落全
  const from = pack()
  const [zh, en] = ['zh', 'en'].map((lang) => restoreCheck({ from, lang }))
  assert.deepEqual([zh.verdict, en.verdict], ['不可恢复', 'Cannot restore'])
  const why = (r) => r.checks.find((c) => !c.ok).detail
  assert.match(why(zh), /seal-events\.jsonl 没有的封存历史/)
  assert.match(why(en), /holds seal events that seal-events\.jsonl lacks/)
  assert.doesNotMatch(JSON.stringify({ ...en, from: '' }), /\p{Script=Han}/u)
})

test('恢复：迁移以后又写过，库比 JSONL 旧。照样能恢复，库不签，回执说清楚', { skip: !sqlite && '这个 Node 没有 node:sqlite' }, (t) => {
  const { work, mem, pack } = place(t)
  const { id } = exp.addExperience(mem, { text: '去海边', unfinished: '买船票' })
  const moved = spawnSync(process.execPath, [path.join(root, 'tools/migrate-storage.mjs'), mem, '--write'], { encoding: 'utf8', timeout: 60_000 })
  assert.equal(moved.status, 0, moved.stdout + moved.stderr)
  assert.equal(exp.setUnfinishedState(mem, { id, choice: 'done' }).ok, true)
  const from = pack()
  const copy = path.join(work, 'copy')
  for (const [target, options] of [[copy, { into: copy }], [mem, { force: true }]]) {
    const got = archive.importArchive(from, mem, options)
    assert.deepEqual([got.ok, got.needsResign], [true, true])
    assert.match(got.warning, /JSONL/)
    assert.equal(exp.loadAll(target)[0].unfinishedState.choice, 'done')
    assert.throws(() => exp.loadAll(target, { backend: 'sqlite' }), '落后的库不能装作是新的')
  }
})

// ---- 醒来和搜索 ----

test('醒来块：没写日期的宿主行，不会因为要标日期就跑进别的聊天', (t) => {
  const { data, file } = place(t)
  fs.writeFileSync(file, line({ id: 'exp_red', at: AT, chatKey: 'private_9#p_red', author: 'legacy', source: 'chat', then: { text: '红本专用留言', state: { speaker: 'user' } } }))
  const block = buildWakingBlock(data, 'private_9#p_blue', { now: new Date(2026, 11, 2, 12), strict: true })
  assert.ok(!String(block).includes('红本'), block)
})

test('搜索：没写想法的旧经历，正文末字和感受首字不拼成一个词；一栏里本来有的照样搜得到', (t) => {
  const { mem, file } = place(t)
  fs.writeFileSync(file, line(row('split', '盒盖忽然弹开', { then: { text: '盒盖忽然弹开', feeling: ['心慌'] } })) +
    line(row('real', '今天很开心')))
  const ids = (q) => exp.recall(mem, q, { limit: 5 }).map((r) => r.id)
  assert.deepEqual(ids('开心'), ['real'])
  assert.ok(ids('心慌').includes('split'))
})

test('搜索：allows 写成了异步函数要报错，不能当成全都放行', async (t) => {
  const { mem, file } = place(t)
  fs.writeFileSync(file, line(row('a', '别的聊天里的事')))
  assert.throws(() => searchMemory(mem, '聊天', { allows: async () => false }), { code: 'SEARCH_ALLOWS_INVALID' })
  assert.throws(() => memoryLayers.readLayers(mem, { allows: async () => false }), { code: 'SEARCH_ALLOWS_INVALID' })
  assert.throws(() => memoryLayers.visibleEvents(mem, { allows: () => Promise.reject(new Error('没人接')) }), { code: 'SEARCH_ALLOWS_INVALID' })
  await new Promise((done) => setTimeout(done, 5)) // 没接住的 rejection 会在这儿冒出来
})

test('分层读取：旧后记没写时间，at 照旧给经历的时间，day 不冒充', (t) => {
  const { mem, file } = place(t)
  fs.writeFileSync(file, line(row('a', '到站', { later: [{ thought: '后来想通了' }] })))
  const [field] = memoryLayers.readLayers(mem, { layer: 'later', includeDay: true })[0].fields
  assert.deepEqual([field.text, field.at, field.day], ['后来想通了', AT, ''])
})

test('来源给什么存什么：数字不转成文字', (t) => {
  const { mem } = place(t)
  exp.addExperience(mem, { text: '群里说起的', source: 42 })
  assert.equal(JSON.parse(read(path.join(mem, RECORDS))).source, 42)
})

test('主动记忆：直接交给数组的 map，下标不当取消信号', async (t) => {
  const { mem } = place(t)
  exp.addExperience(mem, { text: '纸灯的侧面还空着', unfinished: '补上那一笔' })
  const onEvent = createActiveMemory(mem, { chatKey: 'local:a', allows: () => true, port: 18888 })
  const [first] = await Promise.all([{ trigger: 'wake', turn: 1 }].map(onEvent))
  assert.match(first.block, /补上那一笔/)
})

// ---- 命令行和 MCP ----

test('命令行：路径里有全角括号，报错里的路径不能拆丢一截', (t) => {
  const { work, data, mem, file } = place(t)
  fs.writeFileSync(file, line(row('a')))
  const from = archive.exportArchive(mem, path.join(work, 'out')).dir
  const into = '数据（2025）/plugin-data/biomimetic-memory'
  for (const lang of ['zh', 'en']) {
    const r = cli(work, ['import', '--from', from, '--data', data, '--into', into], lang)
    assert.notEqual(r.status, 0)
    assert.ok(r.text.includes('数据（2025）'), r.text)
    assert.ok(!fs.existsSync(path.join(work, '数据（2025）')))
  }
})

test('命令行：另存时现库的层级填错了，先指出对的那一层，不把撤回过的带进新库', (t) => {
  const { work, data, mem, file } = place(t)
  fs.writeFileSync(file, line(row('gone', '撤回的粉塔')) + line(row('stay', '公开的蓝塔')))
  const from = archive.exportArchive(mem, path.join(work, 'out')).dir
  assert.equal(erase(mem, 'gone').ok, true)
  const save = (args, lang, more) => cli(work, ['import', '--from', from, '--into', 'copy', ...args], lang, more)
  // 多填到记忆目录、多填到 plugin-data、少填一层 data；写在 --data 里和写在环境变量里都一样
  for (const wrong of [mem, path.dirname(mem), work]) {
    for (const [r, where] of [[save(['--data', wrong]), '--data 要填'], [save([], 'en', { THEN_LATER_DATA_DIR: wrong }), 'THEN_LATER_DATA_DIR needs']]) {
      assert.notEqual(r.status, 0, wrong)
      assert.ok(r.json.error.startsWith(where) && r.json.error.includes('--data "' + data + '"'), r.json.error)
      assert.ok(!fs.existsSync(path.join(work, 'copy')))
    }
  }
  const unplugged = path.join(work, '没插的盘')
  fs.symlinkSync(path.join(work, '不在的地方'), unplugged, 'junction')
  const off = save(['--data', unplugged])
  assert.notEqual(off.status, 0)
  assert.match(off.json.error, /链接断开/, '够不着的数据根不猜层级')
  const right = save(['--data', data])
  assert.equal(right.status, 0, right.text)
  assert.equal(right.json.warning, undefined, '找到了现库，就不说没找到')
  const copy = read(path.join(work, 'copy', 'plugin-data', 'biomimetic-memory', RECORDS))
  assert.deepEqual([copy.includes('蓝塔'), copy.includes('粉塔')], [true, false])
})

test('命令行：另存时那里真的没有现库，照样恢复，提醒里写明找的是哪儿', (t) => {
  const { work, mem, file } = place(t)
  fs.writeFileSync(file, line(row('a')))
  const from = archive.exportArchive(mem, path.join(work, 'out')).dir
  const nowhere = path.join(work, 'old', 'root')
  for (const lang of ['zh', 'en']) {
    const r = cli(work, ['import', '--from', from, '--data', nowhere, '--into', 'copy-' + lang], lang)
    assert.equal(r.status, 0, r.text)
    assert.ok(r.json.warning.includes(path.join(nowhere, 'plugin-data', 'biomimetic-memory')), r.json.warning)
    assert.match(r.json.warning, lang === 'zh' ? /没在这里找到现在的库.*看得见/ : /^No current library was found at .* visible again/)
  }
})

test('体检：填的就是记忆目录，主文件丢了要说丢了，不往里另找一个库', (t) => {
  const { work, mem, file } = place(t)
  const { id } = exp.addExperience(mem, { text: '只有外层有这条' })
  exp.reviseExperience(mem, { id, thought: '还要再看' })
  fs.rmSync(file)
  exp.addExperience(path.join(mem, 'plugin-data', 'biomimetic-memory'), { text: '误写到内层的另一条' })
  const r = cli(work, ['doctor', mem, '--json'])
  assert.equal(path.resolve(r.json.dir), path.resolve(mem))
  assert.equal(r.json.ok, false)
})

test('MCP：醒来那次带着很长的上文，不拦', async (t) => {
  const { data, mem } = place(t)
  const before = process.env.THEN_LATER_LOCAL_RECALL_PORT
  process.env.THEN_LATER_LOCAL_RECALL_PORT = '18888' // 醒来那次不连它，只是没填就没有这个工具
  t.after(() => { if (before === undefined) delete process.env.THEN_LATER_LOCAL_RECALL_PORT; else process.env.THEN_LATER_LOCAL_RECALL_PORT = before })
  exp.addExperience(mem, { text: '纸灯的侧面还空着', unfinished: '补上那一笔' })
  const handle = createServer({ mem, data, owner: true, lang: 'zh' })
  const call = (args) => handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'memory_attention', arguments: args } })
  const long = '很长的上文'.repeat(400)
  const wake = await call({ trigger: 'wake', turn: 1, context: long })
  assert.match(wake.result.structuredContent.block ?? '', /补上那一笔/, JSON.stringify(wake).slice(0, 300))
  const spoken = await call({ trigger: 'message', turn: 2, text: long })
  assert.equal(spoken.result.isError, true, '真要拿去查的长文字照旧拦')
})
