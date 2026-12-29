import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { pathToFileURL } from 'node:url'
import { copyTree } from '../tools/lib/copy-tree.mjs'
import { tmpDir, safeRemove } from './_safety.mjs'
const demos = ['search-evidence/demo.mjs', 'injection/host.mjs', 'with-vector/host.mjs', 'meet-again/run.mjs']
const scores = ['conversation-rhythm/score.mjs', 'emotion-bridge/next-day/score.mjs']
for (const entry of [...demos, ...scores]) test('只复制示例和本地包就能运行 ' + entry, async t => {
  const dir = tmpDir('example-copy-')
  t.after(() => safeRemove(dir))
  copyTree(path.join('examples', path.dirname(entry)), dir)
  copyTree('packages/core', path.join(dir, 'node_modules/then-later'), p => path.basename(p) !== 'node_modules')
  await import(pathToFileURL(path.join(dir, path.basename(entry))))
})
test('两天的脚本和选择脚本不依赖仓库源码路径', () => {
  for (const file of ['first-day/day', 'first-day/choose']) {
    const code = fs.readFileSync(new URL(`../examples/${file}.mjs`, import.meta.url), 'utf8')
    assert.doesNotMatch(code, /from ['"]\.\.\/\.\.\/packages\//)
  }
})
test('回想与采样入口不依赖仓库源码路径', () => {
  for (const file of ['emotion-bridge/appraisal', 'emotion-bridge/probe']) {
    const code = fs.readFileSync(new URL(`../examples/${file}.mjs`, import.meta.url), 'utf8')
    assert.doesNotMatch(code, /from ['"]\.\.\/\.\.\/packages\//)
  }
})

test('中英文接入片段都先检查后记有没有写成', () => {
  const text = fs.readFileSync(new URL('../examples/my-own-ai/README.md', import.meta.url), 'utf8')
  const snippets = [...text.matchAll(/^import \{ selfExperience .*?\r?\n([\s\S]*?)^```/gm)]
  assert.equal(snippets.length, 2)
  const memory = { addExperience: () => ({ id: 'example' }), reviseExperience: () => ({ ok: false, error: 'rejected' }) }
  for (const [, code] of snippets) assert.throws(() => runInNewContext(code, { memory }), /rejected/)
})
