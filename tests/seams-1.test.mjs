// 同一份虚构记忆，从迁移前的提示走到下一次读库。迁移工具在同一进程的工作线程里运行。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { Worker } from 'node:worker_threads'
import { tmpDir, safeRemove } from './_safety.mjs'
import { addExperience, currentView, loadAll } from '../packages/core/lib/self-experience.js'
import { openDatabase, RECORDS_FILE, sqliteAvailable } from '../packages/core/lib/sqlite-store.js'
import { surface } from '../packages/core/lib/injection.js'
import { save } from '../packages/core/lib/self-settings.js'
import { backup } from '../packages/core/lib/ops/backup.js'
import { runDoctor, renderReport } from '../packages/core/lib/ops/doctor.js'
import { restoreCheck } from '../packages/core/lib/ops/restore-check.js'
import { importArchive } from '../packages/core/lib/archive.js'

const sqlite = { backend: 'sqlite' }
const sq = sqliteAvailable() ? test : test.skip
const text = '青瓷风筝'
function fixture(t) {
  const root = tmpDir('tl-seams-1-')
  t.after(() => safeRemove(root))
  const data = path.join(root, 'data')
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  const { id } = addExperience(mem, { text })
  return { root, data, mem, id }
}

function migrate(mem, ...flags) {
  return new Promise((resolve, reject) => {
    const cli = new Worker(new URL('../tools/migrate-storage.mjs', import.meta.url), {
      argv: [mem, ...flags], stdout: true, stderr: true
    })
    let out = '', err = ''
    cli.stdout.setEncoding('utf8').on('data', s => { out += s })
    cli.stderr.setEncoding('utf8').on('data', s => { err += s })
    cli.once('error', reject)
    cli.once('exit', code => code ? reject(new Error(out + err)) : resolve(out))
  })
}

sq('迁移前提示默认只写文件，显式双写能复读，再默认写一次会让库过期', async t => {
  const { mem } = fixture(t)
  const dry = await migrate(mem)
  assert.ok(!fs.existsSync(path.join(mem, 'memory.sqlite')))
  const run = await migrate(mem, '--write')
  const checked = await migrate(mem, '--verify-only')
  assert.match(checked, /逐条对拍通过/)
  assert.doesNotMatch(checked, /STORAGE_STALE/)
  addExperience(mem, { text: '带上线轴' }, sqlite)
  assert.deepEqual(loadAll(mem, sqlite), loadAll(mem))
  addExperience(mem, { text: '换一张蓝纸' })
  assert.equal(loadAll(mem).length, 3)
  assert.throws(() => loadAll(mem, sqlite), { code: 'STORAGE_STALE' })
  for (const output of [dry, run]) {
    const before = output.split('源文件：记录')[0]
    assert.match(before, /默认.*只写 JSONL/)
    assert.match(before, /SQLite.*过期.*STORAGE_STALE/)
    assert.match(before, /backend: 'sqlite'/)
  }
})

const guide = name => fs.readFileSync(new URL('../docs/' + name, import.meta.url), 'utf8')

test('两种语言都撤下按条数推荐提速的说法，旧报告注明测量的版本与接口', () => {
  assert.doesNotMatch(guide('storage-backend-zh.md'), /十万条以上|大库、写入|好处在写入/)
  assert.doesNotMatch(guide('en/storage-backend.md'), /faster writes at|Large directories, writes|benefits are writes/)
  const report = guide('reports/storage-backend-zh.md').split('\n# ')[0]
  assert.match(report, /0\.23\.0/)
  assert.match(report, /addExperience/)
})

for (const entry of ['selfSettings.save', 'surface().confirm()']) {
  sq(entry + ' 实际追加后，文件有变化，SQLite 拒读，两份指南都要提醒', async t => {
    const { data, mem, id } = fixture(t)
    await migrate(mem, '--write')
    if (entry === 'selfSettings.save') {
      assert.equal(save(data, { note: '先读两页' }).experienceNotWritten, undefined)
      assert.equal(loadAll(mem).length, 2)
    } else {
      const hit = surface(mem, { chatKey: 'local:owner', text })
      assert.equal(hit.id, id)
      assert.equal(currentView(mem, id, sqlite).recalls ?? 0, 0)
      assert.equal(hit.confirm(), true)
      assert.equal(currentView(mem, id).recalls, 1)
    }
    assert.throws(() => loadAll(mem, sqlite), { code: 'STORAGE_STALE' })
    for (const name of ['storage-backend-zh.md', 'en/storage-backend.md']) {
      assert.ok(guide(name).includes(entry), name + ' 缺少 ' + entry)
    }
  })
}

sq('向量配置相同，MCP 启动提示按目录是否已迁移区分搜索方式', async t => {
  const { data, mem } = fixture(t)
  const start = lang => new Promise((resolve, reject) => {
    const cli = new Worker(new URL('../packages/core/bin/mcp.mjs', import.meta.url), {
      argv: ['--data', data, '--lang', lang], stdout: true, stderr: true,
      env: { THEN_LATER_EMBED_PORT: '11434', THEN_LATER_EMBED_MODEL: 'fixture' }
    })
    let log = ''
    cli.stderr.setEncoding('utf8').on('data', s => { log += s })
    cli.once('error', reject)
    cli.once('exit', code => code ? reject(new Error(log)) : resolve(log))
  })
  assert.match(await start('zh'), /也按意思找/)
  await migrate(mem, '--write')
  for (const lang of ['zh', 'en']) {
    const log = await start(lang)
    assert.match(log, lang === 'zh' ? /只按字面找.*SQLite/ : /wording only.*SQLite/i)
    assert.doesNotMatch(log, /也按意思找|fixture/)
  }
})

sq('迁移状态按原件核对内容、顺序和缺行，只有默认读被拦才失败', async t => {
  const { mem } = fixture(t)
  addExperience(mem, { text: '另一只风筝' })
  await migrate(mem, '--write')
  const file = path.join(mem, RECORDS_FILE)
  const original = fs.readFileSync(file, 'utf8')
  const check = (ok, zh, en) => {
    const report = runDoctor(mem)
    const status = report.checks.find(c => c.name === '迁移状态')
    assert.equal(status.ok, ok, status.detail)
    assert.match(status.detail, zh)
    assert.match(renderReport(report, { lang: 'en' }), en)
    assert.doesNotMatch(status.detail, /风筝/)
  }
  check(true, /一致|对得上/, /matches JSONL/)
  const changeDb = (from, to) => {
    const db = openDatabase(mem)
    try { db.prepare('UPDATE records SET json = replace(json, ?, ?)').run(from, to) } finally { db.close() }
  }
  changeDb('青瓷', '白瓷')
  check(true, /内容或顺序不同.*按文件/, /content or order.*file reads/i)
  changeDb('白瓷', '青瓷')
  for (const changed of [original.replace('青瓷', '白瓷'), original.trim().split('\n').reverse().join('\n') + '\n']) {
    fs.writeFileSync(file, changed)
    check(true, /内容或顺序不同.*按文件/, /content or order.*file reads/i)
  }
  fs.writeFileSync(file, original)
  check(true, /一致.*STORAGE_STALE/, /matches JSONL.*STORAGE_STALE/)
  addExperience(mem, { text: '追加的风筝' })
  check(true, /追加.*按文件/, /appended.*file reads/i)
  fs.truncateSync(file)
  check(false, /缺.*2 条.*默认读.*拦/, /missing 2.*default reads.*blocked/i)
  fs.writeFileSync(file, original + 'broken\n')
  check(false, /STORAGE_SOURCE_UNVERIFIABLE/, /STORAGE_SOURCE_UNVERIFIABLE/)
})

sq('旧编号统一成现在的、同一时刻换个时区写，都不算缺；真少一笔照拦', async t => {
  const { mem } = fixture(t)
  const rows = (name, list) => fs.writeFileSync(path.join(mem, name), list.map(x => JSON.stringify(x) + '\n').join(''))
  const notes = ['第一笔', '第二笔'].map(thought => ({ id: 'old_a', at: '2026-02-03T04:00:00.000Z', day: '2026-02-03', thought, reason: '' }))
  rows(RECORDS_FILE, [{ id: 'exp_a', formerId: 'old_a', at: '2026-02-01T04:00:00.000Z', day: '2026-02-01', then: { text: '纸船小店' }, later: [] }])
  rows('later-events.jsonl', notes)
  await migrate(mem, '--write')
  const read = () => currentView(mem, 'exp_a').later.map(x => x.thought)
  for (const change of [{ id: 'exp_a' }, { at: '2026-02-03T12:00:00+08:00' }]) {
    rows('later-events.jsonl', notes.map(x => ({ ...x, ...change })))
    assert.deepEqual(read(), ['第一笔', '第二笔'], JSON.stringify(change))
  }
  rows('later-events.jsonl', [{ ...notes[1], id: 'exp_a' }])
  assert.throws(read, { code: 'STORAGE_SOURCE_DIVERGED', missing: 1 })
})

sq('原件少两条仍能恢复，另存、空目录和演练都说明按文件也读不了', async t => {
  const { root, data, mem } = fixture(t)
  addExperience(mem, { text: '另一只风筝' })
  await migrate(mem, '--write')
  fs.truncateSync(path.join(mem, RECORDS_FILE))
  const { dir: from } = backup({ data, out: path.join(root, 'backups') })
  for (const lang of ['zh', 'en']) {
    const expected = lang === 'zh' ? /按文件也读不了.*缺.*2 条.*另存.*找齐/ : /file reads.*blocked.*missing 2.*back up.*recover/i
    for (const fresh of [true, false]) {
      const into = path.join(root, lang + fresh)
      const saved = fresh ? importArchive(from, mem, { into, lang }) : importArchive(from, into, { lang })
      assert.deepEqual([saved.ok, saved.needsResign], [true, true])
      assert.throws(() => loadAll(into), { code: 'STORAGE_SOURCE_DIVERGED', missing: 2 })
      assert.match(saved.warning, expected)
      assert.doesNotMatch(saved.warning, /不受影响|works as usual|resign-storage|风筝/)
    }
    const drill = restoreCheck({ from, data, lang })
    assert.ok(drill.checks.some(c => !c.ok && c.fatal === false && expected.test(c.detail)), JSON.stringify(drill))
    assert.doesNotMatch(JSON.stringify(drill), /resign-storage|风筝/)
  }
})

for (const stale of [false, true]) {
  sq('演练的临时副本未重签，另存后' + (stale ? '原本缺行的库仍过期' : '内容相同的库能读'), async t => {
    const { root, data, mem } = fixture(t)
    await migrate(mem, '--write')
    if (stale) addExperience(mem, { text: '只在纸上' })
    const { dir: from } = backup({ data, out: path.join(root, 'backups') })
    const zh = restoreCheck({ data, from })
    const en = restoreCheck({ data, from, lang: 'en' })
    const into = path.join(root, 'new', 'plugin-data', 'biomimetic-memory')
    const saved = importArchive(from, mem, { into })
    assert.equal(saved.ok, true)
    if (stale) {
      assert.equal(saved.needsResign, true)
      assert.match(saved.warning, /按文件读写不受影响.*works as usual/)
      assert.throws(() => loadAll(into, sqlite), { code: 'STORAGE_STALE' })
    } else {
      assert.deepEqual(zh.diffs, [])
      assert.ok(!saved.needsResign)
      assert.deepEqual(loadAll(into, sqlite), loadAll(mem, sqlite))
    }
    for (const result of [zh, en]) {
      assert.equal(result.ok, false)
      const warning = result.checks.find(c => c.detail.includes('STORAGE_STALE'))
      assert.equal(warning.fatal, false)
      assert.match(warning.detail, result === zh ? /临时副本.*重签/ : /temporary copy.*re-sign/)
      assert.match(warning.detail, /--into/)
      assert.doesNotMatch(warning.detail, /停掉写入再备份|backing up again/)
      if (stale) assert.match(warning.detail, /needsResign/)
    }
  })
}
