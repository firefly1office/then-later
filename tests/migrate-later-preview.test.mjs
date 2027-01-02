// 搬后记的预演要跟真做说的是同一回事；--data 填错了层，不能报「成功、0 条」。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { migrate } from '../tools/migrate-later-events.mjs'
import { tmpDir } from './_safety.mjs'

const at = '2026-11-03T10:00:00.000Z', day = '2026-11-03'
const note = (thought, extra) => ({ at, day, thought, reason: '', ...extra })
const lines = (rows) => rows.map((r) => JSON.stringify(r) + '\n').join('')

// inline：行里写着的；moved：上次断在半路时已经搬进事件文件的，回执里记着
function seed(inline, moved) {
  const dataDir = tmpDir('preview-'), dir = path.join(dataDir, 'plugin-data', 'biomimetic-memory')
  const file = path.join(dir, 'self-experience.jsonl'), events = path.join(dir, 'later-events.jsonl')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(file, lines([{ id: 'a', at, day, then: { text: '约好周六去看灯塔' }, later: inline }]))
  if (moved.length) {
    const rows = moved.map((n) => ({ id: 'a', ...n }))
    fs.writeFileSync(events, lines(rows))
    const sha = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex')
    fs.writeFileSync(path.join(dir, 'later-events-migration-receipt.json'),
      JSON.stringify({ version: 2, sourceHash: sha(file), eventsHash: sha(events), events: rows }) + '\n')
  }
  return { dataDir, dir }
}

const one = note('改成周日了'), two = note('取消了'), felt = note('', { feeling: ['松了口气'] })
for (const [name, inline, moved, want] of [
  ['从没搬过', [one, two], [], [2, 0, undefined]],
  ['断在半路，两笔都已经搬进去了', [one, two], [one, two], [0, 2, undefined]],
  ['断在半路，只搬进去一笔', [one, two], [one], [1, 1, undefined]],
  ['整行要留着，上次搬进去的两笔得撤出来', [one, felt, two], [one, two], [0, 0, 2]],
  ['没有要搬的', [], [], [0, 0, undefined]]
]) {
  test('预演跟真做报的数一样：' + name, () => {
    const { dataDir, dir } = seed(inline, moved)
    const before = fs.readdirSync(dir).map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')])
    const dry = migrate({ dataDir })
    assert.deepEqual([dry.ok, dry.eventsToCreate, dry.eventsMatched ?? 0, dry.eventsToRemove], [true, ...want], JSON.stringify(dry))
    assert.deepEqual(fs.readdirSync(dir).map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]), before, '预演不动文件')
    const out = migrate({ dataDir, apply: true })
    assert.deepEqual([out.ok, out.eventsCreated, out.eventsMatched ?? 0, out.eventsRemoved], [true, ...want], JSON.stringify(out))
  })
}

test('--data 填错了层或打错了字：不报成功，认得出就说该填哪一层', () => {
  const { dataDir, dir } = seed([one], [])
  for (const [wrong, right] of [[dir, dataDir], [path.dirname(dir), dataDir], [path.join(dataDir, '没有这个'), dataDir], [path.join(tmpDir('none-'), '没有这个'), undefined]]) for (const apply of [false, true]) {
    const out = migrate({ dataDir: wrong, apply })
    assert.equal(out.ok, false, wrong)
    assert.ok(out.error.includes(path.join(wrong, 'plugin-data')), out.error)
    assert.equal(out.error.includes('看着是'), Boolean(right), out.error)
    if (right) assert.ok(out.error.includes('看着是 ' + right + '。'), out.error)
  }
  const outer = tmpDir('outer-')
  fs.renameSync(dataDir, path.join(outer, 'data'))
  assert.ok(migrate({ dataDir: outer }).error.includes('看着是 ' + path.join(outer, 'data') + '。'), '少填了一层 data')
  const tool = fileURLToPath(new URL('../tools/migrate-later-events.mjs', import.meta.url))
  assert.equal(spawnSync(process.execPath, [tool, '--data', outer, '--apply'], { encoding: 'utf8' }).status, 1)
  assert.deepEqual(fs.readdirSync(outer), ['data'], '不顺手建目录')
})

test('记忆目录在、只是一件都还没写：照旧算空库', () => {
  const dataDir = tmpDir('empty-')
  fs.mkdirSync(path.join(dataDir, 'plugin-data', 'biomimetic-memory'), { recursive: true })
  assert.deepEqual([migrate({ dataDir }).ok, migrate({ dataDir, apply: true }).eventsCreated], [true, 0])
})
