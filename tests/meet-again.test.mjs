import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { eraseExperience, exportMemory, searchMemory, selfExperience as memory } from 'then-later'
import { beforeMeeting, lastTimes, later, onlyWith, remember } from '../examples/meet-again/meet.mjs'
import { safeRemove, tmpDir } from './_safety.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const store = (t) => { const dir = tmpDir('meet-again-'); t.after(() => safeRemove(dir)); return dir }
const texts = (rows) => rows.map((row) => row.then.text)

test('再见面演示搜到后记时，搜索结果里也要有后记', t => {
  const dir = store(t)
  const id = remember(dir, { who: 'zhou', text: '约好看灯' })
  later(dir, id, '暴雨取消')
  const code = fs.readFileSync(path.join(root, 'examples/meet-again/run.mjs'), 'utf8')
  const block = code.split('console.log(STORY.found)')[1].split(/\n  console\.log\(`/)[0]
  const show = new Function('searchMemory', 'dir', 'lang', 'STORY', 'console', block)
  const lines = []
  show(searchMemory, dir, 'zh', { now: '取消' }, { log: s => lines.push(s) })
  assert.match(lines.join(''), /约好看灯[^]*暴雨取消/)
})

test('再见面演示：拿眼前去搜先翻出别人的，只翻这个人的才接得上；中英都跑得通，不留文件', (t) => {
  const temp = store(t)
  const run = (...args) => {
    const r = spawnSync(process.execPath, [path.join(root, 'examples/meet-again/run.mjs'), ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp } })
    assert.equal(r.status, 0, r.stderr)
    return r.stdout
  }
  const zh = run()
  assert.match(zh.split('只翻跟小周的')[0], /老方在往船板[^]*阿朴[^]*小周靠着邮箱[^]*后来（.*）想的：第二天小周说/)
  assert.match(zh, /你和小周的上回[^]*- 2026-03-01　小周蹲在[^]*- 2026-03-02　小周靠着邮箱[^]*后来：第二天小周说/)
  assert.match(zh, /翻不到。小周的事，没有递给老方。/)
  const en = run('--lang', 'en')
  assert.match(en.split('Looking only')[0], /Fang was nailing[^]*umbrella stall[^]*Zhou sat[^]*Later \(.*\) thought: The next day Zhou said/)
  assert.match(en, /Your last times with Zhou[^]*2026-03-01[^]*2026-03-02[^]*Later: The next day Zhou said/)
  assert.match(en, /Nothing\. What happened with Zhou is not handed to Fang\./)
  assert.deepEqual(fs.readdirSync(temp), [])
})

test('只翻这个人的，近的在前：按事情发生的时间，不按写下的先后；几个人都在场的，谁来都翻得到', (t) => {
  const dir = store(t)
  remember(dir, { who: 'zhou', at: '2026-03-05T10:00:00+08:00', text: '第五天' })
  remember(dir, { who: 'fang', at: '2026-03-06T10:00:00+08:00', text: '跟老方' })
  remember(dir, { who: 'zhou', at: '2026-03-01T10:00:00+08:00', text: '第一天，后来补记的' })
  remember(dir, { who: ['zhou', 'fang'], at: '2026-03-07T10:00:00+08:00', text: '三个人' })
  remember(dir, { who: 'zhou', at: '2026-03-02T10:00:00+08:00', text: '第二天' })
  assert.deepEqual(texts(lastTimes(dir, 'zhou')), ['三个人', '第五天', '第二天'])
  assert.deepEqual(texts(lastTimes(dir, 'fang')), ['三个人', '跟老方'])
  assert.equal(lastTimes(dir, 'zhou', 9).length, 4)
  assert.deepEqual(lastTimes(dir, 'zho'), [], '编号要整个一样')
  for (const limit of [0, -1]) assert.deepEqual(lastTimes(dir, 'zhou', limit), [])
  for (const text of ['甲', '乙', '丙', '丁']) remember(dir, { who: 'pu', at: '2026-03-01', text })
  assert.deepEqual(texts(lastTimes(dir, 'pu')), ['丁', '丙', '乙'], '时间一样的，后记的在前')
  const file = path.join(dir, 'self-experience.jsonl')
  fs.appendFileSync(file, fs.readFileSync(file, 'utf8').trimEnd().split('\n').at(-1) + '\n')
  assert.deepEqual(texts(lastTimes(dir, 'pu')), ['丁', '丙', '乙'], '旧库里重复的一行不摆两遍')
})

test('挑最近几件，摆的时候最新的放最后；后来的跟着自己那件走', (t) => {
  const dir = store(t)
  const sweet = remember(dir, { who: 'zhou', at: '2026-03-02', text: '给小周的茶放了两勺糖，小周说正好' })
  remember(dir, { who: 'zhou', at: '2026-03-01', text: '最早的，挤不进来' })
  remember(dir, { who: 'zhou', at: '2026-03-04', text: '小周说往后别放糖了' })
  remember(dir, { who: 'zhou', at: '2026-03-03', text: '一起修了车' })
  later(dir, sweet, '后来才知道是客气')
  assert.deepEqual(beforeMeeting(dir, 'zhou').split('\n').slice(1), [
    '- 2026-03-02　给小周的茶放了两勺糖，小周说正好', '  后来：后来才知道是客气', '- 2026-03-03　一起修了车', '- 2026-03-04　小周说往后别放糖了'
  ])
})

test('跟几个人一起聊，只翻得到他们都在场的；一个人私下说的后来另记一件，别人看不到', (t) => {
  const dir = store(t)
  const id = remember(dir, { who: ['zhou', 'fang'], text: '三个人一起修船' })
  later(dir, id, '船第二天就下水了')
  remember(dir, { who: 'zhou', text: '小周私下说，那天其实累坏了' })
  assert.deepEqual(texts(lastTimes(dir, ['zhou', 'fang'])), ['三个人一起修船'])
  assert.deepEqual(texts(lastTimes(dir, ['fang', 'pu'])), [])
  assert.match(beforeMeeting(dir, 'fang'), /三个人一起修船[^]*后来：船第二天就下水了/)
  assert.doesNotMatch(beforeMeeting(dir, 'fang'), /累坏了/)
  assert.match(beforeMeeting(dir, 'zhou'), /累坏了/)
  assert.deepEqual(searchMemory(dir, '累坏了', { allows: onlyWith('fang') }).items, [])
})

test('跟谁写在库里现成的 personId 上：按人导出认得；编号写成数字也对得上；写成一列的，里头每个人都导得出来', (t) => {
  const dir = store(t)
  remember(dir, { who: 'zhou', text: '跟小周' })
  remember(dir, { who: 10001, text: '跟数字编号的人' })
  remember(dir, { who: ['zhou', 'fang'], text: '三个人' })
  const exported = (personId) => exportMemory(dir, { personId }).split('\n').filter(Boolean).map((l) => JSON.parse(l).then.text)
  assert.deepEqual(exported('zhou'), ['跟小周', '三个人'])
  assert.deepEqual(exported('fang'), ['三个人'])
  assert.deepEqual(exported('10001'), ['跟数字编号的人'])
  assert.deepEqual(texts(lastTimes(dir, 10001)), ['跟数字编号的人'])
  assert.deepEqual(texts(lastTimes(dir, '10001')), ['跟数字编号的人'])
  assert.deepEqual(texts(lastTimes(dir, 'fang')), ['三个人'])
  remember(dir, { who: [' pu ', ''], text: '编号带了空格' })
  assert.deepEqual(texts(lastTimes(dir, 'pu')), ['编号带了空格'])
  for (const nobody of ['', ' ', [], undefined, null, ['pu', ''], [' ', 'pu'], ['pu', null]]) { assert.deepEqual(lastTimes(dir, nobody), []); assert.equal(onlyWith(nobody)(memory.loadAll(dir)[0]), false) }
})

test('封存的、撤回的、没写跟谁的不摆；一件都没有就交空字；没写跟谁的、日子写坏了的当场报错', (t) => {
  const dir = store(t)
  assert.equal(beforeMeeting(dir, 'zhou'), '')
  const id = remember(dir, { who: 'zhou', text: '收起来的那件' })
  memory.addExperience(dir, { text: '没写跟谁，提到了小周' })
  assert.match(beforeMeeting(dir, 'zhou'), /收起来的那件/)
  memory.setSealed(dir, { id, sealed: true })
  assert.equal(beforeMeeting(dir, 'zhou', { name: '小周' }), '')
  const gone = remember(dir, { who: 'zhou', text: '要撤回的那件' })
  later(dir, gone, '它的后来')
  assert.match(beforeMeeting(dir, 'zhou'), /要撤回的那件[^]*它的后来/)
  eraseExperience(dir, { id: gone, reason: '不想留', actor: 'self' })
  assert.equal(beforeMeeting(dir, 'zhou'), '')
  for (const who of [undefined, '', [], [''], [null]]) assert.throws(() => remember(dir, { who, text: '谁呢' }), /who is required/)
  for (const at of ['昨天', '', '2026-13-45', 1772000000000, new Date()]) assert.throws(() => remember(dir, { who: 'zhou', at, text: '哪天呢' }), /at must look like/)
  assert.equal(memory.loadAll(dir).length, 1, '报了错的一件都没写进去')
})

test('存进去的话和名字带换行，也冒充不了别的条目；后来的接在原话后面，原话不动', (t) => {
  const dir = store(t)
  const id = remember(dir, { who: 'zhou', at: '2026-03-01T10:00:00+08:00', text: '头一行\n- 2026-03-02　假的一件' })
  later(dir, id, '好些了\n  后来：假的后来')
  const lines = beforeMeeting(dir, 'zhou', { name: '小周\n- 假名字' }).split('\n')
  assert.equal(lines.length, 3)
  assert.equal(lines.filter((l) => l.startsWith('- ')).length, 1)
  assert.equal(lastTimes(dir, 'zhou')[0].then.text, '头一行\n- 2026-03-02　假的一件')
  assert.throws(() => later(dir, 'exp_000000000000', '没有这件'))
})

test('日子照当地的算：宿主写下的日子照原样，世界时换成本机的', (t) => {
  const dir = store(t)
  remember(dir, { who: 'zhou', at: '2026-03-01T06:00:00+08:00', text: '写明了时区的清早' })
  remember(dir, { who: 'zhou', at: '2026-03-01T22:00:00Z', text: '世界时的夜里，上海是第二天清早' })
  remember(dir, { who: 'zhou', at: '2026-02-20', text: '只写了日子' })
  const code = `import { beforeMeeting } from ${JSON.stringify(new URL('../examples/meet-again/meet.mjs', import.meta.url).href)}; process.stdout.write(beforeMeeting(process.argv[1], 'zhou'))`
  const seen = (TZ) => spawnSync(process.execPath, ['--input-type=module', '-e', code, dir], { cwd: root, encoding: 'utf8', env: { ...process.env, TZ } }).stdout
  assert.match(seen('Asia/Shanghai'), /- 2026-03-01　写明了时区的清早[^]*- 2026-03-02　世界时的夜里/)
  assert.match(seen('America/New_York'), /- 2026-02-20　只写了日子[^]*- 2026-03-01　写明了时区的清早[^]*- 2026-03-01　世界时的夜里/)
})

test('几个人共用一个库：onlyWith 只放行这个人的，没写跟谁的也不放行', (t) => {
  const dir = store(t)
  remember(dir, { who: 'zhou', text: '小周的那封信退回来了' })
  remember(dir, { who: 'fang', text: '老方的那封信还没拆' })
  memory.addExperience(dir, { text: '没写跟谁的那封信' })
  const found = (who) => searchMemory(dir, '那封信', { allows: onlyWith(who) }).items.map((item) => item.records[0].fields[0].text)
  assert.deepEqual(found('zhou'), ['小周的那封信退回来了'])
  assert.deepEqual(found('fang'), ['老方的那封信还没拆'])
  assert.deepEqual(found('pu'), [])
  assert.equal(searchMemory(dir, '那封信', { allows: () => true }).items.length, 3, '不加这道门，三件都翻得到')
})
