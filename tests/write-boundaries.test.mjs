import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { basename, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { tmpDir, safeRemove } from './_safety.mjs'
import { addExperience, loadAll } from '../packages/core/lib/self-experience.js'
import * as audit from '../packages/core/lib/audit.js'
import { eraseExperience, internals } from '../packages/core/lib/erase.js'

function setup(t) {
  const root = tmpDir('tl-write-')
  t.after(() => safeRemove(root))
  const mem = join(root, 'plugin-data', 'biomimetic-memory')
  const { id } = addExperience(mem, { text: '甲' })
  const erase = () => eraseExperience(mem, { id, actor: 'self', reason: '测试' })
  return { root, mem, id, erase, file: join(mem, 'self-experience.jsonl') }
}

for (const short of [true, false]) test(short ? '撤回时临时件少读一行，留下原件并点名' : '已核清的临时件仍会删除', t => {
  const { mem, file, erase } = setup(t)
  const tmp = file + '.tmp-' + process.pid + '-' + randomUUID()
  const prefix = fs.readFileSync(file)
  if (short) addExperience(mem, { text: '只在临时件里' })
  const full = fs.readFileSync(file)
  fs.writeFileSync(tmp, full)
  fs.writeFileSync(file, prefix)
  let hit = false
  if (short) {
    const ino = fs.statSync(tmp, { bigint: true }).ino
    const { readFileSync } = fs
    t.mock.method(fs, 'readFileSync', (p, ...args) => {
      if (p !== tmp && !(typeof p === 'number' && fs.fstatSync(p, { bigint: true }).ino === ino)) return readFileSync(p, ...args)
      hit = true
      return args[0] === 'utf8' ? prefix.toString() : prefix
    })
  }
  const r = erase()
  assert.ok(r.ok)
  assert.equal(hit, short)
  assert.deepEqual(loadAll(mem), [])
  assert.deepEqual(r.leftoverCopies, short ? [basename(tmp)] : undefined)
  assert.equal(fs.existsSync(tmp), short)
  t.mock.restoreAll()
  if (short) assert.deepEqual(fs.readFileSync(tmp), full)
})

for (const mode of ['短读', '提前结束', '正常']) test('撤回补记审计，读上一笔时' + mode, t => {
  const { mem, id, erase } = setup(t)
  for (const actor of ['self', 'host']) audit.noteRead(mem, { actor, ids: [id] })
  const fail = t.mock.method(internals, 'auditRecord', () => { throw Object.assign(Error('full'), { code: 'ENOSPC' }) })
  assert.throws(erase, { code: 'ERASE_AUDIT_FAILED' })
  fail.mock.restore()
  const head = audit.chainHead(mem)
  const ino = fs.statSync(audit.eventsFile(mem), { bigint: true }).ino
  const { readSync } = fs
  let hit = false
  const hook = t.mock.method(fs, 'readSync', (fd, buf, off, len, pos) => {
    if (!hit && pos === 0 && len > 10 && fs.fstatSync(fd, { bigint: true }).ino === ino) {
      hit = true
      if (mode === '提前结束') return 0
      if (mode === '短读') len -= 8
    }
    return readSync(fd, buf, off, len, pos)
  })
  if (mode === '提前结束') {
    assert.throws(erase, { code: 'ERASE_AUDIT_FAILED' })
    hook.mock.restore()
    assert.ok(audit.verifyChain(mem, { expectHead: head }).ok)
  }
  assert.ok(erase().ok)
  assert.ok(hit)
  assert.equal(audit.read(mem, { action: 'erase' }).length, 1)
  const chain = audit.verifyChain(mem)
  assert.ok(chain.ok)
  assert.equal(chain.restarts, 0)
})
