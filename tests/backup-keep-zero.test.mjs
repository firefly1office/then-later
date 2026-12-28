import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { safeRemove, tmpDir } from './_safety.mjs'
import { copyTree } from '../tools/lib/copy-tree.mjs'
import { backup } from './_backup.mjs'
import { addExperience, reviseExperience } from '../packages/core/lib/self-experience.js'

function seed(t) {
  const root = tmpDir('keep-zero-')
  t.after(() => safeRemove(root))
  const data = path.join(root, 'data'), out = path.join(root, 'out')
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  fs.mkdirSync(mem, { recursive: true })
  fs.writeFileSync(path.join(mem, 'note.txt'), 'abc')
  return { data, out, mem }
}

const name = year => 'memory-backup-' + year + '-01-01T00-00-00-000Z'
for (const keep of [0, 3]) {
  test('--keep ' + keep + '：实查旧包的读取、整张回执和留下的目录', t => {
    const { data, out } = seed(t)
    const first = backup({ data, out })
    const old = [9999, 2002, 2001].map(name)
    fs.renameSync(first.dir, path.join(out, old[0]))
    for (const n of old.slice(1)) copyTree(path.join(out, old[0]), path.join(out, n))
    fs.mkdirSync(path.join(out, name(2003))) // 名字对，包不完整
    fs.mkdirSync(path.join(out, 'memory-backup-mine'))
    fs.writeFileSync(path.join(out, name(2004)), '')
    fs.symlinkSync(data, path.join(out, name(2005)), 'junction')

    // 校验会吞掉读错，不能只靠抛错。记录真正读过的路径，轮换组也验证探针有效。
    const reads = new Set()
    for (const key of ['readFileSync', 'openSync', 'readdirSync']) {
      const original = fs[key]
      t.mock.method(fs, key, (file, ...args) => {
        if (typeof file === 'string' && file.startsWith(out + path.sep)) reads.add(path.relative(out, file))
        return original(file, ...args)
      })
    }
    const r = backup({ data, out, keep })
    t.mock.restoreAll()
    const made = path.basename(r.dir)
    assert.ok(reads.has(path.join(made, 'manifest.json')))
    const opened = [...reads].filter(p => p.split(path.sep)[0] !== made)
    if (keep === 0) assert.deepEqual(opened, [], '不应打开旧包')
    else for (const n of old) assert.ok(reads.has(path.join(n, 'note.txt')), '应校验 ' + n)
    const kept = keep ? old.slice(0, 2) : [old[0], name(2003), ...old.slice(1)]
    assert.deepEqual(r, { ...first, dir: r.dir, kept: [made, ...kept], removed: keep ? [old[2]] : [] })
    assert.deepEqual(fs.readdirSync(out).sort(), [
      made, ...old.slice(0, keep ? 2 : 3), name(2003), name(2004), name(2005), 'memory-backup-mine'
    ].sort())
  })
}

test('--keep 0：新包主文件丢失、已有坏行、末尾断行都提醒，修好也不会自动轮换', t => {
  const { data, out, mem } = seed(t)
  const row = addExperience(mem, { text: '小船靠岸了' })
  reviseExperience(mem, { id: row.id, thought: '等涨潮' })
  fs.unlinkSync(path.join(mem, 'self-experience.jsonl'))
  fs.writeFileSync(path.join(mem, 'autobiography.jsonl'), 'oops\n{"day":')
  const { warning } = backup({ data, out, keep: 0 })
  assert.match(warning, /主文件 .*不见了/)
  assert.match(warning, /autobiography.jsonl 第 1 行/)
  assert.match(warning, /autobiography.jsonl 末尾断了半行/)
  assert.doesNotMatch(warning, /接着轮换|Rotation resumes/)
})
