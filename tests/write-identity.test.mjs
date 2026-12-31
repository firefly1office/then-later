import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { tmpDir, safeRemove } from './_safety.mjs'
import { addExperience as add, addExperienceChecked as check, loadAll, setSealed, internals } from '../packages/core/lib/self-experience.js'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { exportArchive, importArchive } from '../packages/core/lib/archive.js'

const records = 'self-experience.jsonl'
const tombs = 'tombstones.jsonl'
const seals = 'seal-events.jsonl'
const at = '2025-04-05T06:07:08.000Z'
const now = new Date(at)
const text = '在山顶看见一只纸鸢'
const row = (id, formerId, extra = {}) => ({ id, formerId, at, day: at.slice(0, 10), then: { text }, ...extra })
const mark = (id, extra = {}) => ({ v: 1, id, at, actor: 'test', reason: '撤回', hash: '0'.repeat(64), ...extra })
const action = (id, action = 'seal') => ({ id, action, at, day: at.slice(0, 10) })
const lines = rows => rows.map(r => JSON.stringify(r) + '\n').join('')
const put = (dir, file, ...rows) => fs.writeFileSync(path.join(dir, file), lines(rows))
const read = (dir, file = records) => fs.readFileSync(path.join(dir, file), 'utf8')
const missing = 'EXPERIENCE_NOT_FOUND'
const ambiguous = 'EXPERIENCE_AMBIGUOUS'

function library(t, ...rows) {
  const root = tmpDir('write-id-')
  t.after(() => safeRemove(root))
  const dir = path.join(root, 'live')
  fs.mkdirSync(dir)
  if (rows.length) put(dir, records, ...rows)
  return dir
}

// 只给候选号，断言只看回执和落盘结果。末项重复供应，方便造出一直撞号的情形。
function candidates(ids, write) {
  const original = internals.newExperienceId
  let i = 0
  internals.newExperienceId = () => ids[Math.min(i++, ids.length - 1)]
  try { return write() } finally { internals.newExperienceId = original }
}

function appended(dir, before, result) {
  const after = read(dir)
  assert.ok(after.startsWith(before))
  const tail = after.slice(before.length)
  const separator = before && !before.endsWith('\n') ? '\n' : ''
  assert.ok(tail.startsWith(separator) && tail.endsWith('\n'))
  assert.deepEqual(JSON.parse(tail.slice(separator.length)), result)
}

function unchanged(dir, run) {
  const before = read(dir)
  const result = run()
  assert.equal(read(dir), before)
  return result
}

function reject(dir, refs, code = missing, write = add, opts) {
  unchanged(dir, () => assert.throws(() => write(dir, { text, refs }, opts), { code }))
}

function cite(dir, refs, expected) {
  const before = read(dir)
  const result = add(dir, { text, refs })
  assert.deepEqual(result.then.refs, expected)
  appended(dir, before, result)
}

function hit(dir, id, input = { text }, opts = {}) {
  const result = unchanged(dir, () => check(dir, input, { now, ...opts }))
  assert.equal(result.written, false)
  assert.equal(result.similar.id, id)
  assert.equal(result.similar.excerpt, input.text)
}

test('N1 空库可写，同文另记，新号避开文件开头、重复行、隐藏行、强弱旧号和无编号旧行', t => {
  const dir = library(t)
  const first = add(dir, { text })
  assert.match(first.id, /^exp_/)
  appended(dir, '', first)
  const second = add(dir, { text })
  assert.notEqual(first.id, second.id)

  const old = library(t, { text, at })
  const [legacy] = loadAll(old)
  assert.ok(legacy.id && legacy.formerId)
  const filler = Array.from({ length: 1050 }, (_, i) => row('exp_z' + i, undefined, { at: '2020-01-01T00:00:00Z' }))
  put(old, records, row('exp_a', 'exp_f'), row('exp_b', 'exp_w'), row('exp_b', 'exp_w'),
    row('exp_hidden', undefined, { sealed: true }), { text, at }, ...filler)
  const before = read(old)
  const ids = ['exp_a', 'exp_b', 'exp_hidden', 'exp_f', 'exp_w', legacy.id, legacy.formerId, 'exp_free']
  const result = candidates(ids, () => add(old, { text }))
  assert.equal(result.id, 'exp_free')
  appended(old, before, result)
  cite(old, [legacy.formerId], [legacy.id])
})

test('N2 即使没有正文，旧墓碑、新墓碑和孤立的封存、解封事件都占号', t => {
  const dir = library(t)
  put(dir, tombs, mark('exp_old', { ids: ['exp_alt'], ambiguousIds: ['exp_weak'] }),
    mark('exp_mark', { basis: { cur: 'exp_cur', own: ['exp_own'], shared: ['exp_shared'], curHeldBy: [] } }))
  put(dir, seals, action('exp_seal'), action('exp_open', 'unseal'))
  const ids = ['exp_old', 'exp_alt', 'exp_weak', 'exp_mark', 'exp_cur', 'exp_own', 'exp_shared', 'exp_seal', 'exp_open', 'exp_new']
  const out = candidates(ids, () => check(dir, { text }, { now }))
  assert.equal(out.written, true)
  assert.equal(out.row.id, 'exp_new')
  appended(dir, '', out.row)
  reject(dir, ['exp_old'])
})

test('N3 候选号非法或一直撞号都整笔拒写', t => {
  const dir = library(t, row('exp_used'))
  candidates(['bad key'], () => reject(dir, [], 'ID_GENERATOR_INVALID'))
  candidates(['exp_used'], () => reject(dir, [], 'ID_GENERATION_EXHAUSTED'))
})

test('N4 坏行自身不占号，也不能遮住后面的有效行', t => {
  const dir = library(t, row('exp_bad', 'bad key'), row('exp_real'))
  put(dir, tombs, mark('exp_broken', { hash: '' }), mark('exp_old'))
  put(dir, seals, action('exp_invalid', 'skip'), action('exp_hidden'))
  for (const free of ['exp_bad', 'exp_broken', 'exp_invalid']) {
    const out = candidates(['exp_real', 'exp_old', 'exp_hidden', free], () => add(dir, { text }))
    assert.equal(out.id, free)
  }
})

test('R1 当前号优先，唯一旧号转正，按首次出现去重。清单先限八项，数组元素不拆', t => {
  const dir = library(t, row('a', 'x'), row('x', 'old'), row('b', 'alias'))
  cite(dir, 'alias，old x,b a', ['b', 'x', 'a'])
  cite(dir, Array(8).fill('alias'), ['b'])
  reject(dir, Array(9).fill('alias'), 'INVALID_INPUT')
  for (const key of ['x,b', 'x，b', 'x b', 'x|b', '', 42]) reject(dir, [key], 'INVALID_EXPERIENCE_KEY')
  reject(dir, ['old', 'absent'])
})

test('R2 共用、重复行或墓碑留名的旧号有歧义，有隐藏候选就只说找不到', t => {
  const dir = library(t, row('privateA', 'x'), row('privateB', 'x'), row('c', 'y'), row('c', 'y'), row('d', 'z'))
  put(dir, tombs, mark('gone', { ambiguousIds: ['z'] }))
  for (const key of ['x', 'y', 'z']) reject(dir, [key], ambiguous)
  cite(dir, ['c', 'd'], ['c', 'd'])
  assert.ok(setSealed(dir, { id: 'privateB' }).ok)
  unchanged(dir, () => assert.throws(() => add(dir, { text, refs: ['x'] }), error => {
    assert.equal(error.code, missing)
    assert.doesNotMatch(error.message, /privateA|privateB/)
    return true
  }))
})

test('R3 撤回后即使正文还在也不能引用。原来被当前号压住的旧号不会重新归属', t => {
  const dir = library(t, row('old', 'alias'), row('alt'), row('cur'), row('own'), row('holder', 'dead'), row('shared'))
  put(dir, tombs, mark('old', { ids: ['alt'] }),
    mark('cur', { basis: { cur: 'cur', own: ['own'], shared: ['shared'], curHeldBy: [] } }),
    mark('dead', { basis: { cur: 'dead', own: [], shared: [], curHeldBy: ['holder'] } }))
  for (const key of ['old', 'alias', 'alt', 'cur', 'own', 'dead']) reject(dir, [key])
  cite(dir, ['holder', 'shared'], ['holder', 'shared'])
})

test('R4 行内封存、旧号和当前号按日志顺序生效，旧号解封不能放出当前号', t => {
  const dir = library(t, row('cur', 'old', { sealed: true }), { id: 'flat', text, at, sealed: true },
    row('a', 'weak'), row('b', 'weak'))
  reject(dir, ['cur'])
  reject(dir, ['flat'])
  put(dir, seals, action('cur', 'unseal'), action('old'), action('weak'))
  for (const key of ['cur', 'old', 'a', 'b', 'weak']) reject(dir, [key])
  assert.ok(setSealed(dir, { id: 'cur', sealed: false }).ok)
  cite(dir, ['old'], ['cur'])
  fs.appendFileSync(path.join(dir, seals), lines([action('cur'), action('old', 'unseal')]))
  reject(dir, ['old'])
})

for (const [file, bad, code] of [
  [records, { ...row('bad'), imagined: true }, 'EXPERIENCE_CORRUPT'],
  [tombs, mark('bad', { hash: 'short' }), 'TOMBSTONES_CORRUPT'],
  [seals, action('bad', 'unknown'), 'SEAL_EVENTS_CORRUPT']
]) {
  test('B1 ' + file + ' 有坏行，普通写只认合法可见当前号，查相近报错，确认只跳过比较', t => {
    const dir = library(t, row('cur', 'alias'), row('x', 'weak'), row('y', 'weak'), row('hidden'))
    put(dir, seals, action('hidden'))
    fs.appendFileSync(path.join(dir, file), lines([bad]))
    const before = read(dir)
    const result = candidates(['cur', 'alias', 'hidden', 'exp_ok'], () => add(dir, { text }))
    assert.equal(result.id, 'exp_ok')
    appended(dir, before, result)
    cite(dir, ['cur'], ['cur'])
    for (const key of ['bad', 'hidden', 'alias', 'weak']) reject(dir, [key])
    reject(dir, ['alias'], missing, check, { now })
    reject(dir, ['cur'], code, check, { now })
    reject(dir, ['alias'], missing, check, { confirm: true })
    for (const opts of [{ confirm: true }, { similar: false }]) {
      const prior = read(dir)
      const out = check(dir, { text, refs: ['cur'] }, opts)
      assert.equal(out.written, true)
      appended(dir, prior, out.row)
    }
  })
}

test('B2 末行没换行也认号，坏行按原字节保留并隔行追加', t => {
  const dir = library(t)
  const before = ' \r\n{broken\r\n' + JSON.stringify(row('last'))
  fs.writeFileSync(path.join(dir, records), before)
  const result = candidates(['last', 'exp_next'], () => add(dir, { text, refs: ['last'] }))
  assert.equal(result.id, 'exp_next')
  appended(dir, before, result)
  reject(dir, [], 'EXPERIENCE_CORRUPT', check)
})

for (const [file, code] of [[records, 'EXPERIENCE_UNREADABLE'], [tombs, 'EVENTS_UNREADABLE'], [seals, 'SEAL_EVENTS_UNREADABLE']]) {
  test('B3 ' + file + ' 读不出时不能当空库，也不能沿用上次结果', t => {
    const dir = library(t, row('cur'))
    hit(dir, 'cur')
    const target = path.join(dir, file)
    if (file === records) fs.renameSync(target, target + '.saved')
    fs.mkdirSync(target) // chmod 在 Windows 或特权用户下不能可靠地制造读失败
    if (file === records) {
      for (const write of [add, check]) {
        assert.throws(() => write(dir, { text, refs: ['cur'] }), e => e.code === code || e.code === 'EISDIR')
      }
      assert.deepEqual(fs.readdirSync(target), [])
    } else {
      reject(dir, [], code)
      reject(dir, ['cur'], code, check, { confirm: true })
    }
  })
}

test('B4 查相近还要能读展示所需的日志，确认不走这一步', t => {
  const dir = library(t, row('cur'))
  fs.mkdirSync(path.join(dir, 'later-events.jsonl'))
  reject(dir, [], 'EVENTS_UNREADABLE', check, { now })
  assert.equal(check(dir, { text }, { confirm: true }).written, true)
})

test('B5 导入中断不能重建空库，指定 SQLite 不能偷偷改写文件库', t => {
  const dir = library(t, row('cur'))
  let sqlite
  try { sqlite = process.getBuiltinModule?.('node:sqlite') } catch { /* 未启用 */ }
  reject(dir, [], sqlite ? 'STORAGE_NOT_MIGRATED' : 'SQLITE_UNAVAILABLE', add, { backend: 'sqlite' })
  fs.renameSync(dir, dir + '.pre-import-test')
  fs.writeFileSync(dir + '.import-journal.json', '{}')
  for (const write of [add, check]) {
    assert.throws(() => write(dir, { text }), { code: 'WRITE_IMPORT_INTERRUPTED' })
    assert.equal(fs.existsSync(dir), false)
  }
})

test('S1 查相近先校验出处，命中不追加，确认仍避撞、认出处', t => {
  const dir = library(t, row('exp_first', 'old'))
  reject(dir, ['absent'], missing, check, { now })
  reject(dir, ['absent'], missing, check, { confirm: true })
  hit(dir, 'exp_first', { text, refs: ['old'] })
  const before = read(dir)
  const out = candidates(['exp_first', 'exp_next'], () => check(dir, { text, refs: ['old'] }, { confirm: true }))
  assert.equal(out.written, true)
  assert.equal(out.row.id, 'exp_next')
  assert.deepEqual(out.row.then.refs, ['exp_first'])
  appended(dir, before, out.row)
  hit(dir, 'exp_next', { text }, { now: new Date(out.row.at) })
})

test('S2 查相近先排除封存、撤回、不同的人，再按实际时间取最近的候选', t => {
  const person = personId => ({ then: { text, state: { personId } } })
  const dir = library(t, row('match', 'old', person(['a', 'b'])),
    row('other', null, person('a')), row('secret', 'key'), row('gone'), row('inline', null, { sealed: true }),
    ...Array.from({ length: 60 }, (_, i) => row('past' + i, null, { at: '2020-01-01T00:00:00Z' })))
  put(dir, seals, action('key'))
  put(dir, tombs, mark('gone'))
  const input = { text, state: { personId: ['b', 'a'] } }
  hit(dir, 'match', input, { similar: { maxCompare: 1 } })
  assert.ok(setSealed(dir, { id: 'match' }).ok)
  const before = read(dir)
  const out = check(dir, input, { now })
  assert.equal(out.written, true)
  appended(dir, before, out.row)
})

test('S3 无人名的旧格式也参加比较，同分取较新者，同刻取靠后的行', t => {
  const dir = library(t, row('first'), { id: 'second', text, at }, row('earlier', null, { at: '2025-04-05T06:07:07Z' }))
  hit(dir, 'second', { text, state: { personId: 'a' } })
  const later = new Date('2025-04-05T06:18:08Z')
  assert.equal(check(dir, { text }, { now: later }).written, true)
})

// 由系统进程提交预先备好的字节，返回时变更已经完成。路径只通过 cwd 传入。
function outside(root, windows, unix) {
  const options = { cwd: root, windowsHide: true, stdio: 'pipe' }
  if (process.platform === 'win32') {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; " + windows], options)
  } else {
    execFileSync('/bin/sh', ['-ec', unix], options)
  }
}

test('F1 另一进程追加后，下一笔认新号、避撞，也能找到刚写的相近项', t => {
  const dir = library(t, row('initial'))
  add(dir, { text: '准备好画笔' })
  hit(dir, 'initial')
  const other = '海边的蓝色小屋'
  put(dir, 'incoming', row('exp_peer', 'peer-old', { then: { text: other } }))
  outside(dir,
    "[IO.File]::AppendAllText('self-experience.jsonl', [IO.File]::ReadAllText('incoming'))",
    'cat incoming >> self-experience.jsonl')
  hit(dir, 'exp_peer', { text: other, refs: ['peer-old'] })
  const out = candidates(['exp_peer', 'exp_free'], () => add(dir, { text, refs: ['exp_peer'] }))
  assert.equal(out.id, 'exp_free')
  assert.deepEqual(out.then.refs, ['exp_peer'])
})

test('F2 另一进程换了同名文件，旧出处消失，新出处生效', t => {
  const dir = library(t, row('old'))
  hit(dir, 'old')
  put(dir, 'incoming', row('new'))
  outside(dir, "[IO.File]::Replace('incoming', 'self-experience.jsonl', 'saved')", 'mv -f incoming self-experience.jsonl')
  reject(dir, ['old'])
  cite(dir, ['new'], ['new'])
})

test('F3 撤回后旧号和当前号都不能再引用、再分配或用来提示相近', t => {
  const dir = library(t, row('exp_gone', 'exp_old'))
  add(dir, { text: '准备好画笔' })
  hit(dir, 'exp_gone', { text, refs: ['exp_old'] })
  eraseExperience(dir, { id: 'exp_gone', actor: 'test', reason: '撤回' })
  reject(dir, ['exp_old'])
  reject(dir, ['exp_gone'])
  const out = candidates(['exp_gone', 'exp_old', 'exp_free'], () => check(dir, { text }, { now }))
  assert.equal(out.written, true)
  assert.equal(out.row.id, 'exp_free')
})

test('F4 别的进程装上撤回结果，新墓碑仍占号，旧出处失效', t => {
  const dir = library(t, row('gone', 'alias'))
  hit(dir, 'gone')
  const peer = library(t, row('gone', 'alias'))
  eraseExperience(peer, { id: 'gone', actor: 'test', reason: '撤回' })
  fs.copyFileSync(path.join(peer, tombs), path.join(dir, 'incoming'))
  fs.copyFileSync(path.join(peer, records), path.join(dir, 'remaining'))
  outside(dir, "Rename-Item -LiteralPath incoming -NewName tombstones.jsonl; [IO.File]::Replace('remaining', 'self-experience.jsonl', 'saved')",
    'mv incoming tombstones.jsonl; mv -f remaining self-experience.jsonl')
  reject(dir, ['gone'])
  reject(dir, ['alias'])
  const out = candidates(['gone', 'alias', 'exp_free'], () => check(dir, { text }, { now }))
  assert.equal(out.written, true)
  assert.equal(out.row.id, 'exp_free')
})

test('F5 另一进程装上从备份恢复的目录，原路径改认备份里的身份', t => {
  const dir = library(t, row('before', 'key'))
  const root = path.dirname(dir)
  const source = library(t, row('restored', 'key'))
  const pack = exportArchive(source, path.join(root, 'packs')).dir
  importArchive(pack, path.join(root, 'incoming'))
  hit(dir, 'before', { text, refs: ['key'] })
  outside(root, "Rename-Item -LiteralPath live -NewName saved; Rename-Item -LiteralPath incoming -NewName live",
    'mv live saved; mv incoming live')
  cite(dir, ['key'], ['restored'])
  reject(dir, ['before'])
  hit(dir, 'restored')
})

test('F6 直接在原库恢复备份后，不能再引用恢复时舍弃的经历', t => {
  const dir = library(t, row('kept'))
  const pack = exportArchive(dir, path.join(path.dirname(dir), 'packs')).dir
  const extra = add(dir, { text })
  hit(dir, extra.id, { text, refs: [extra.id] }, { now: new Date(extra.at) })
  importArchive(pack, dir, { force: true, dropNewer: true })
  reject(dir, [extra.id])
  cite(dir, ['kept'], ['kept'])
})

for (const [file, first, second] of [
  [records, row('old', 'alias'), row('new', 'alias')],
  [tombs, mark('new'), mark('old')],
  [seals, action('new'), action('old')]
]) {
  test('F7 ' + file + ' 原地等长改写且还原修改时间，下一笔按新内容判断', t => {
    const dir = library(t, row('old'), row('new'))
    const target = path.join(dir, file)
    const replace = value => {
      put(dir, file, value)
      fs.utimesSync(target, now, now)
      const { size, mtimeNs, ino } = fs.statSync(target, { bigint: true })
      return { size, mtimeNs, ino }
    }
    const before = replace(first)
    hit(dir, 'old', { text, refs: ['old'] })
    assert.deepEqual(replace(second), before)
    reject(dir, ['old'])
    hit(dir, 'new', { text, refs: ['new'] })
    cite(dir, file === records ? ['alias'] : ['new'], ['new'])
  })
}

test('F8 日志单独新增、删除也要更新占号，普通写无需出处就能发现', t => {
  const dir = library(t, row('exp_present'))
  add(dir, { text })
  put(dir, seals, action('exp_event', 'unseal'))
  put(dir, tombs, mark('exp_dead'))
  const out = candidates(['exp_event', 'exp_dead', 'exp_free'], () => add(dir, { text }))
  assert.equal(out.id, 'exp_free')
  fs.renameSync(path.join(dir, seals), path.join(dir, 'saved'))
  const next = candidates(['exp_free', 'exp_dead', 'exp_event'], () => add(dir, { text }))
  assert.equal(next.id, 'exp_event')
})
