// Windows 上覆盖旧稿要先抄权限，得起一次 PowerShell。机器忙的时候它会很慢：等不到就说等不到，别说成参数填错了。
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { addExperience } from '../packages/core/lib/self-experience.js'
import { invoke } from './_cli.mjs'
import { tmpDir } from './_safety.mjs'

const only = { skip: process.platform !== 'win32' && '只有 Windows 要抄权限' }

function pretend(t, result) {
  const real = childProcess.spawnSync, calls = []
  childProcess.spawnSync = (...args) => { calls.push(args); return result }
  syncBuiltinESMExports()
  t.after(() => { childProcess.spawnSync = real; syncBuiltinESMExports() })
  return { calls, stop() { childProcess.spawnSync = real; syncBuiltinESMExports() } }
}

test('抄权限超时：旧稿原样，说清再导一次就好，不算参数错', only, async (t) => {
  const data = tmpDir('book-'), target = path.join(data, 'book.md')
  addExperience(path.join(data, 'plugin-data', 'biomimetic-memory'), { text: '慢机器上的一章' })
  fs.writeFileSync(target, '手改的旧稿')
  const args = (lang) => ['book', '--out', target, '--data', data, '--lang', lang]
  const slow = pretend(t, { status: null, signal: 'SIGTERM', error: Object.assign(new Error('spawnSync ETIMEDOUT'), { code: 'ETIMEDOUT' }) })
  const zh = await invoke(args('zh'), 1)
  assert.equal(zh.code, 'ETIMEDOUT', JSON.stringify(zh))
  assert.match(zh.error, /超时.*旧稿没动.*再导一次/)
  const en = await invoke(args('en'), 1)
  assert.match(en.error, /Timed out.*unchanged.*again/)
  assert.ok(slow.calls[0][2].timeout >= 60000, '等的时间：' + slow.calls[0][2].timeout)
  assert.equal(fs.readFileSync(target, 'utf8'), '手改的旧稿')
  assert.deepEqual(fs.readdirSync(data).sort(), ['book.md', 'plugin-data'])
  slow.stop()
  assert.equal((await invoke(args('zh'))).ok, true)
  assert.match(fs.readFileSync(target, 'utf8'), /慢机器上的一章/)
})

test('真的抄不了权限：照旧请人另选文件名', only, async (t) => {
  const data = tmpDir('book-'), target = path.join(data, 'book.md')
  addExperience(path.join(data, 'plugin-data', 'biomimetic-memory'), { text: '换个名字' })
  fs.writeFileSync(target, '手改的旧稿')
  pretend(t, { status: 1, signal: null })
  const failed = await invoke(['book', '--out', target, '--data', data, '--lang', 'zh'], 1)
  assert.equal(failed.code, 'INVALID_INPUT')
  assert.match(failed.error, /另选文件名/)
  assert.equal(fs.readFileSync(target, 'utf8'), '手改的旧稿')
})
