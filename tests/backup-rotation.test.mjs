import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tmpDir, safeRemove } from './_safety.mjs'
import { backup } from './_backup.mjs'
import { eraseExperience } from '../packages/core/lib/erase.js'
import { importArchive, verifyArchive } from '../packages/core/lib/archive.js'
import { addExperience } from '../packages/core/lib/self-experience.js'

function setup(t) {
  const root = tmpDir('rotation-')
  t.after(() => safeRemove(root))
  const data = path.join(root, 'data'), out = path.join(root, 'out')
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  const row = addExperience(mem, { text: '虚构的纸船' })
  return { out, mem, row, file: path.join(mem, 'self-experience.jsonl'), pack: () => backup({ data, out, keep: 1 }) }
}

test('两个 keep=1 交错：清单刚写完就打第二份，双方都不能删对方', t => {
  const { pack, out } = setup(t)
  const write = fs.writeFileSync
  let second
  t.mock.method(fs, 'writeFileSync', (file, ...args) => {
    const result = write(file, ...args)
    if (typeof file === 'string' && file.startsWith(out + path.sep) && path.basename(file) === 'manifest.json') {
      t.mock.restoreAll()
      second = pack()
    }
    return result
  })
  const first = pack()
  assert.notEqual(first.dir, second.dir)
  for (const r of [first, second]) {
    assert.deepEqual(r.removed, [])
    verifyArchive(r.dir)
  }
})

test('单独跑 keep=1 照常轮换，旧包名字里的时间更晚也一样', t => {
  const { pack, out } = setup(t)
  const old = 'memory-backup-2099-01-01T00-00-00-000Z'
  fs.renameSync(pack().dir, path.join(out, old))
  const r = pack()
  assert.deepEqual(r.removed, [old])
  assert.deepEqual(r.kept, [path.basename(r.dir)])
  assert.equal(r.warning, undefined)
  assert.deepEqual(fs.readdirSync(out), r.kept)
  verifyArchive(r.dir)
})

for (const kind of ['换稿后撤回', '两条撤回记录互相矛盾', '原稿撤回']) test('无后记：' + kind, t => {
  const { pack, mem, file, row, out } = setup(t)
  const old = pack()
  if (kind === '换稿后撤回') fs.writeFileSync(file, JSON.stringify({ ...row, then: { ...row.then, text: '改稿' } }) + '\r\n')
  assert.ok(eraseExperience(mem, { id: row.id, actor: 'self', reason: '测试' }).ok)
  if (kind === '两条撤回记录互相矛盾') {
    const marks = path.join(mem, 'tombstones.jsonl')
    fs.appendFileSync(marks, JSON.stringify({ ...JSON.parse(fs.readFileSync(marks)), hash: '0'.repeat(64) }) + '\n')
  }
  if (kind !== '原稿撤回') {
    assert.throws(() => importArchive(old.dir, mem, { into: path.join(out, 'copy') }), { code: 'IMPORT_TOMBSTONE_UNCERTAIN' })
  }
  const r = pack()
  if (kind === '原稿撤回') {
    assert.deepEqual(r.removed, [path.basename(old.dir)])
    assert.equal(r.warning, undefined)
  } else {
    assert.deepEqual(r.removed, [])
    assert.ok(r.kept.includes(path.basename(old.dir)))
    verifyArchive(old.dir)
    assert.match(r.warning, /撤回/)
    assert.ok(!r.warning.includes(row.id) && !r.warning.includes(row.then.text))
  }
})
