// 看看自己的提示词、翻翻历史，不该在磁盘上留下任何东西：光建出 plugin-data，MCP 下回就当这里有一份库。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import * as prompt from '../packages/core/lib/self-prompt.js'
import { invoke } from './_cli.mjs'
import { tmpDir } from './_safety.mjs'

test('只读的几样都不建目录，说的话照旧', async () => {
  const data = tmpDir('prompt-look-')
  assert.equal(prompt.load(data), '')
  assert.deepEqual(prompt.history(data), [])
  assert.deepEqual(prompt.render('默认段', data), { text: '默认段', appended: false, truncated: false })
  assert.deepEqual(prompt.verify(data), { ok: true, note: '还没有写过。' })
  assert.match(prompt.revert(data, '2026-01-01T00-00-00-000').error, /找不到这个版本/)
  assert.equal(prompt.save(data, '   ').ok, false)
  assert.equal((await invoke(['prompt', 'get', '--data', data])).text, '')
  assert.deepEqual((await invoke(['prompt', 'history', '--data', data])).versions, [])
  await invoke(['prompt', 'revert', '--version', '2026-01-01T00-00-00-000', '--data', data], 1)
  assert.deepEqual(fs.readdirSync(data), [])
  // 真写的时候才建
  assert.equal(prompt.save(data, '说话短一点').ok, true)
  assert.equal(prompt.load(data), '说话短一点')
  assert.deepEqual(prompt.verify(data).ok, true)
})
