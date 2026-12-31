import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { basename, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { tmpDir, safeRemove } from './_safety.mjs'
import { addExperience, loadAll } from '../packages/core/lib/self-experience.js'
import { eraseExperience } from '../packages/core/lib/erase.js'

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
