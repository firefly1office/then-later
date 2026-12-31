// 旧格式把后记夹在经历那一行里。写了别条编号的、标了封存的，默认哪个口子都不给，说的得一样。
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as exp from '../packages/core/lib/self-experience.js'
import { searchMemory } from '../packages/core/lib/memory-search.js'
import * as selfMemory from '../packages/core/lib/self-memory.js'
import { buildWakingBlock } from '../packages/core/lib/waking.js'
import { recap } from '../packages/core/lib/recap.js'
import { buildTools } from '../packages/core/bin/mcp.mjs'

const sqlite = process.getBuiltinModule?.('node:sqlite')
const migrate = (dir) => execFileSync(process.execPath, [fileURLToPath(new URL('../tools/migrate-storage.mjs', import.meta.url)), dir, '--write'], { stdio: 'pipe' })
const HIDDEN = /紫罗兰|老槐树/
const at = '2026-03-01T08:00:00.000Z'

function seed(t) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-own-notes-'))
  t.after(() => fs.rmSync(data, { recursive: true, force: true }))
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  fs.mkdirSync(mem, { recursive: true })
  const rows = [
    { id: 'exp_paper', at, day: '2026-03-01', kind: '小事', then: { text: '纸船小店开张', unfinished: '去纸船小店看看' }, later: [
      { id: 'exp_book', at, day: '2026-03-01', thought: '紫罗兰卡片' },
      { at, day: '2026-03-01', thought: '老槐树书签', sealed: true },
      { id: 'exp_paper', at, day: '2026-03-01', thought: '灯塔停业' },
      { at, day: '2026-03-01', thought: '改走河边' }
    ] },
    { id: 'exp_book', at, day: '2026-03-01', kind: '小事', then: { text: '另一件事' }, sealed: true }
  ]
  fs.writeFileSync(path.join(mem, 'self-experience.jsonl'), rows.map((r) => JSON.stringify(r) + '\n').join(''))
  return { data, mem }
}

async function everyDoor({ data, mem }) {
  const tools = buildTools({ data, mem, lang: 'zh', profile: 'full', owner: true })
  const call = async (name, args) => JSON.stringify(await tools.find((x) => x.name === 'memory_' + name).run(args))
  const listed = []
  for await (const row of exp.iterate(mem)) listed.push(row)
  const now = new Date('2026-03-02T09:00:00+08:00')
  const out = {
    全读: exp.loadAll(mem), 翻回那天: exp.loadAll(mem, { asOf: '2026-03-01T23:00:00Z' }), 点名: exp.currentView(mem, 'exp_paper'), 逐条: listed,
    自述: selfMemory.renderBlock(selfMemory.recall(mem, '纸船小店')), 回顾: recap(mem, { days: 7, now }),
    醒来: buildWakingBlock(data, 'local:owner', { now, strict: true }), 按编号: await call('read', { id: 'exp_paper' }), 按时间: await call('read', {}), 想起: await call('recall', { query: '纸船小店' })
  }
  for (const query of ['纸船小店', '紫罗兰', '老槐树', '灯塔停业']) {
    out['搜' + query] = searchMemory(mem, query, { allows: () => true })
    out['工具搜' + query] = await call('search', { query })
  }
  return out
}

for (const migrated of [false, true]) {
  test('错放的、封存的行内后记，默认各处都不给，自己的那两笔照给：' + (migrated ? '迁过' : '没迁'), { skip: migrated && !sqlite }, async (t) => {
    const f = seed(t)
    if (migrated) migrate(f.mem)
    const doors = await everyDoor(f)
    for (const [name, value] of Object.entries(doors)) assert.doesNotMatch(JSON.stringify(value), HIDDEN, name)
    for (const name of ['全读', '翻回那天', '点名', '逐条', '自述', '按编号', '按时间', '搜灯塔停业']) assert.match(JSON.stringify(doors[name]), /灯塔停业/, name)
    assert.match(JSON.stringify(doors['点名']), /改走河边/, '没写编号的算这一条的')
    const full = exp.loadAll(f.mem, { includeSealed: true, reason: 'test' }).find((r) => r.id === 'exp_paper')
    assert.equal(full.later.length, 4, '全量查看不少一笔')
  })
}

test('迁过的目录边翻边写：追加正文和后记不打断，封存照旧要从头来', { skip: !sqlite }, async (t) => {
  const f = seed(t)
  exp.addExperience(f.mem, { text: '第三件' })
  migrate(f.mem)
  const rows = exp.iterate(f.mem)[Symbol.asyncIterator]()
  const first = (await rows.next()).value
  exp.addExperience(f.mem, { text: '翻到一半又记了一件' })
  exp.reviseExperience(f.mem, { id: first.id, thought: '翻到一半又想了想' })
  assert.equal((await rows.next()).done, false)
  await rows.return?.()

  const again = exp.iterate(f.mem)[Symbol.asyncIterator]()
  const one = (await again.next()).value
  exp.setSealed(f.mem, { id: one.id, sealed: true })
  await assert.rejects(async () => { while (!(await again.next()).done); }, { code: 'MEMORY_CHANGED' })
})
