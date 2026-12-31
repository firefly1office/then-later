import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tmpDir, safeRemove } from './_safety.mjs'
import { createServer } from '../packages/core/bin/mcp.mjs'
import { searchMemory } from '../packages/core/lib/memory-search.js'
import { renderTwoPart, setSealed } from '../packages/core/lib/self-experience.js'
import { eraseExperience } from '../packages/core/lib/erase.js'

function fixture(t) {
  const data = tmpDir()
  t.after(() => safeRemove(data))
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  const client = options => {
    const handle = createServer({ data, mem, ...options })
    let id = 0
    return (name, args) => {
      const { result } = handle({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } })
      const answer = result.structuredContent
      assert.equal(answer.ok, true, answer.error)
      assert.deepEqual(JSON.parse(result.content[0].text), JSON.parse(JSON.stringify(answer)))
      return answer
    }
  }
  return { data, mem, client }
}

// 旧 CLI 在 import 时读 argv。按 cli-newcomer 的做法在同一进程重载，避免再起一份 Node。
let sequence = 0
async function readCli(data, ...args) {
  const saved = { argv: process.argv, exit: process.exit, exitCode: process.exitCode }
  const log = console.log
  const lines = []
  try {
    process.argv = [...saved.argv.slice(0, 2), 'read', '--data', data, ...args]
    process.exit = code => assert.fail('CLI exited with ' + code + ' ' + lines.join(' '))
    console.log = line => lines.push(line)
    await import('../packages/core/bin/memory-cli.mjs?seams4=' + ++sequence)
  } finally {
    Object.assign(process, saved)
    console.log = log
  }
  assert.equal(lines.length, 1)
  return JSON.parse(lines[0])
}

test('49.4 记下东门，改北门再改西门，两档按编号看每次想法、理由和感受，搜索仍不按理由找', t => {
  const { mem, client } = fixture(t)
  const call = client({ profile: 'compact' })
  const { id } = call('memory_write', { text: '去花园走东门', feeling: ['期待'] })
  const changes = [
    { thought: '改走北门', reason: '紫藤桥临时封闭', feeling: ['忐忑', '困惑'] },
    { thought: '改走西门', reason: '收到了新的路线图', feeling: ['安心'] }
  ]
  const times = changes.map(note => call('memory_revise', { id, ...note }).at)
  for (const [profile, lang] of [['compact', 'zh'], ['full', 'en']]) {
    const read = args => client({ profile, lang, readonly: true })('memory_read', args).items[0]
    const item = read({ id })
    assert.deepEqual(item.later, ['改走北门', '改走西门'])
    assert.deepEqual(item.feeling, ['期待'])
    assert.deepEqual(item.feelingNow, ['安心'])
    assert.deepEqual(item.laterDetails, changes.map((note, index) => ({ ...note, at: times[index], day: item.laterDays[index] })))
    assert.match(item.view, /改走北门.*紫藤桥临时封闭.*忐忑.*困惑.*改走西门.*新的路线图.*安心/s)
    assert.match(item.view, lang === 'zh' ? /理由/ : /Reason/)
    assert.doesNotMatch(item.view, /这里没列出的|are in .read./)
    const list = read({})
    assert.equal('laterDetails' in list, false)
    assert.doesNotMatch(JSON.stringify(list), /紫藤桥|忐忑/)
  }
  const search = q => searchMemory(mem, q, { allows: () => true })
  assert.equal(search('紫藤桥').status, 'none')
  assert.match(search('忐忑').text, /忐忑/)
})

test('49.4 旧 CLI 和 MCP 都按 asOf 截断，封存按现在算，只有 CLI 明说要看才给，撤回后消失', async t => {
  const { data, mem, client } = fixture(t)
  const id = 'exp_route', old = 'old_route'
  const at = '2026-03-03T12:00:00Z', day = '2026-03-03'
  const inline = { at, day, thought: '改在桥头碰面', reason: '雨停了\n路好走', feeling: ['轻松'] }
  const next = { at: '2026-03-04T12:00:00Z', day: '2026-03-04', thought: '明天再说' }
  fs.mkdirSync(mem, { recursive: true })
  fs.writeFileSync(path.join(mem, 'self-experience.jsonl'), JSON.stringify({
    id, formerId: old, at, day, then: { text: '去花园' }, later: [{ ...inline, extra: '旧行的额外资料' }]
  }) + '\n')
  fs.writeFileSync(path.join(mem, 'later-events.jsonl'), JSON.stringify({ ...next, id: old }) + '\n')
  const call = client({ lang: 'zh' })
  const mcp = args => call('memory_read', { id: old, ...args })
  const cli = (...args) => readCli(data, '--id', old, '--lang', 'en', ...args)
  const current = (await cli()).items[0]
  assert.deepEqual(current.laterDetails, [inline, { ...next, reason: '', feeling: [] }])
  assert.deepEqual(current.laterDetails, mcp().items[0].laterDetails)
  assert.match(current.view, /Reason.*雨停了\n  路好走.*轻松.*明天再说/s)
  for (const response of [mcp({ asOf: at }), await cli('--as-of', at)]) {
    assert.deepEqual(response.items[0].laterDetails, [inline])
    assert.doesNotMatch(JSON.stringify(response), /明天再说|额外资料/)
  }
  assert.equal(call('memory_seal', { id, sealed: true, note: '封存备注' }).sealed, true)
  for (const response of [mcp(), mcp({ asOf: at }), await cli(), await cli('--as-of', at)]) {
    assert.deepEqual(response.items, [])
    assert.doesNotMatch(JSON.stringify(response), /雨停了|轻松|明天再说|封存备注/)
  }
  const explicit = await cli('--as-of', at, '--sealed', 'true')
  assert.deepEqual(explicit.items[0].laterDetails, [inline])
  assert.doesNotMatch(JSON.stringify(explicit), /封存备注|明天再说/)
  assert.ok(setSealed(mem, { id, sealed: false }).ok)
  assert.deepEqual(mcp().items[0].laterDetails, current.laterDetails)
  assert.ok(eraseExperience(mem, { id, actor: 'self', reason: 'test' }).ok)
  assert.deepEqual(mcp().items, [])
  assert.deepEqual((await cli()).items, [])
})

test('49.4 旧行夹带指向另一条的后记，点名不能带出封存内容', t => {
  const { mem, client } = fixture(t)
  const records = [
    { id: 'a', then: { text: '花园' }, later: [
      { id: 'b', thought: '隐去', reason: '封存理由词', feeling: ['不应显示'] },
      { id: 'a', sealed: true, thought: '隐去', reason: '封存理由词' },
      { id: 'a', thought: '自己的后记', reason: '自己的理由' }
    ] },
    { id: 'b', then: { text: '另一件事' }, sealed: true }
  ]
  fs.mkdirSync(mem, { recursive: true })
  fs.writeFileSync(path.join(mem, 'self-experience.jsonl'), records.map(row => JSON.stringify(row)).join('\n') + '\n')
  const result = client({})('memory_read', { id: 'a' })
  assert.equal(result.items[0].text, '花园')
  assert.deepEqual(result.items[0].later, ['自己的后记'])
  assert.equal(result.items[0].laterDetails[0].reason, '自己的理由')
  assert.doesNotMatch(JSON.stringify(result), /隐去|封存理由词|不应显示/)
})

test('只写了感受的那笔不多出一行空的「后来你想过」，感受的叫法跟别处一样', () => {
  const entry = { id: 'exp_a', day: '2026-03-01', then: { text: '灯塔' }, later: [
    { day: '2026-03-02', thought: '', feeling: ['松了口气'] }, { day: '2026-03-03', thought: '还是想去', reason: '天晴了', feeling: ['期待'] }] }
  const zh = renderTwoPart(entry, { allLater: true }), en = renderTwoPart(entry, { allLater: true, lang: 'en' })
  assert.match(zh, /- 后来再想起的感觉：松了口气（2026-03-02）\n- 后来你想过：还是想去（2026-03-03）\n- 改意的理由：天晴了\n- 后来再想起的感觉：期待（2026-03-03）/)
  assert.doesNotMatch(zh, /后来你想过：（/)
  assert.doesNotMatch(en, /Later you thought: \(/)
})
