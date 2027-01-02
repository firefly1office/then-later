// 行内的后记可以只写了时刻、没写日子（仓库自带的样例就是）。搬进事件文件以后，说的还得是同一天；
// 以前的工具会填成经历那天，那样搬到一半断了的、那样搬完了的，重跑和轮换旧备份都还得认得出是同一笔。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { loadAll, renderTwoPart } from '../packages/core/lib/self-experience.js'
import { migrate } from '../tools/migrate-later-events.mjs'
import { backup } from './_backup.mjs'
import { tmpDir } from './_safety.mjs'

const lines = (rows) => rows.map((r) => JSON.stringify(r) + '\n').join('')
const at = '2026-11-14T09:00:00.000Z'
const row = (later) => ({ id: 'a', at: '2026-11-12T09:00:00.000Z', day: '2026-11-12', then: { text: '学会一种新的折纸' }, later })
const moved = { id: 'a', at, day: '2026-11-12', thought: '急不来', reason: '' } // 以前的工具搬出来的样子

function seed(text, events) {
  const dataDir = tmpDir('no-day-'), dir = path.join(dataDir, 'plugin-data', 'biomimetic-memory')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'self-experience.jsonl'), text)
  if (events) {
    fs.writeFileSync(path.join(dir, 'later-events.jsonl'), lines(events))
    const sig = JSON.stringify({ at, day: '2026-11-12', thought: '急不来', reason: '', feeling: [] })
    fs.writeFileSync(path.join(dir, 'later-events-migration-receipt.json'), JSON.stringify({
      version: 3, events: [{ id: 'a', hash: createHash('sha256').update(sig).digest('hex'), count: events.length, others: 0 }]
    }) + '\n')
  }
  return { dataDir, dir }
}
const cards = (dir) => loadAll(dir).map((r) => renderTwoPart(r, { now: null })) // 现在时间印到秒，前后两次会对不上

test('仓库自带的样例：搬前搬后，卡片一字不差', () => {
  const { dataDir, dir } = seed(fs.readFileSync(fileURLToPath(new URL('../examples/samples/sample-experiences.jsonl', import.meta.url)), 'utf8'))
  const before = cards(dir)
  const out = migrate({ dataDir, apply: true })
  assert.deepEqual([out.ok, out.eventsCreated], [true, 1], JSON.stringify(out))
  assert.deepEqual(cards(dir), before)
})

test('以前的工具搬到一半断了：重跑认得出是同一笔，不会变成两笔', () => {
  const one = seed(lines([row([{ at, thought: '急不来' }])]), [moved])
  assert.deepEqual(((p) => [p.eventsToCreate, p.eventsMatched])(migrate({ dataDir: one.dataDir })), [0, 1])
  const out = migrate({ dataDir: one.dataDir, apply: true })
  assert.deepEqual([out.ok, out.eventsCreated, out.unsure], [true, 0, undefined], JSON.stringify(out))
  assert.deepEqual(loadAll(one.dir)[0].later.map((l) => l.thought), ['急不来'])
  // 现在要整行留着的，把上次搬进去的那份撤出来
  const two = seed(lines([row([{ at, thought: '急不来' }, { at, thought: '', feeling: ['踏实'] }])]), [moved])
  assert.equal(migrate({ dataDir: two.dataDir, apply: true }).ok, true)
  assert.deepEqual(loadAll(two.dir)[0].later.map((l) => l.thought || l.feeling[0]), ['急不来', '踏实'])
})

test('搬完以后，搬之前打的备份照常轮换：现在这样搬的、以前那样搬的都算', () => {
  for (const how of ['现在', '以前']) {
    const { dataDir, dir } = seed(lines([row([{ at, thought: '急不来' }])]))
    const out = tmpDir('no-day-packs-')
    backup({ data: dataDir, out })
    if (how === '现在') assert.equal(migrate({ dataDir, apply: true }).eventsCreated, 1)
    else {
      fs.writeFileSync(path.join(dir, 'self-experience.jsonl'), lines([(({ later, ...rest }) => rest)(row())]))
      fs.writeFileSync(path.join(dir, 'later-events.jsonl'), lines([moved]))
    }
    const now = backup({ data: dataDir, out, keep: 1 })
    assert.deepEqual([now.removed.length, now.warning], [1, undefined], how)
    // 真丢了照旧留着
    fs.writeFileSync(path.join(dir, 'later-events.jsonl'), '')
    assert.equal(backup({ data: dataDir, out, keep: 1 }).keptForEvents, 1, how)
  }
})
