import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { tmpDir, safeRemove } from './_safety.mjs'
import { addExperience, loadAll } from '../packages/core/lib/self-experience.js'
import { exportArchive, verifyArchive } from '../packages/core/lib/archive.js'

function setup(t) {
  const root = tmpDir('tl-restore-')
  t.after(() => safeRemove(root))
  t.mock.method(os, 'homedir', () => root)
  const mem = join(root, 'plugin-data', 'biomimetic-memory')
  const { id } = addExperience(mem, { text: '甲' })
  const into = join(root, 'into')
  const pack = () => exportArchive(mem, root, { name: 'pack' }).dir
  return { root, mem, id, into, pack }
}

test('同名导出抢先建好目录后，迟到的不能覆盖或清理它', t => {
  const { root, pack } = setup(t)
  const other = join(root, 'other')
  addExperience(other, { text: '乙' })
  const { mkdirSync } = fs
  let first
  const hook = t.mock.method(fs, 'mkdirSync', (dir, ...args) => {
    if (dir === join(root, 'pack')) {
      hook.mock.restore()
      first = exportArchive(other, root, { name: 'pack' })
    }
    return mkdirSync(dir, ...args)
  })
  assert.throws(pack, /导出目录已存在/)
  verifyArchive(first.dir)
  assert.equal(loadAll(first.dir)[0].then.text, '乙')
})

test('导出到还没有的上级目录，包名和内容照旧', t => {
  const { mem, root, id } = setup(t)
  const out = join(root, 'new', 'folder')
  const r = exportArchive(mem, out, { name: 'one' })
  assert.equal(r.dir, join(out, 'one'))
  assert.equal(verifyArchive(r.dir).counts.experiences, 1)
  assert.equal(loadAll(r.dir)[0].id, id)
})
