// then-later-learning 的说明和装包：文档里的代码、输出、版本号都拿真的核一遍
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { safeRemove, tmpDir } from './_safety.mjs'

const pkg = new URL('../packages/learning/', import.meta.url)
const read = (file) => readFileSync(new URL(file, pkg), 'utf8').replaceAll('\r\n', '\n')
const manifest = JSON.parse(read('package.json'))
const run = (args, cwd) => {
  const result = spawnSync(process.execPath, args, { cwd, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.replaceAll('\r\n', '\n')
}

for (const [file, lang] of [['README.md', []], ['README.en.md', ['en']]]) {
  test(`${file}：排序后仍交出组内第二条和另附的线索`, () => {
    const code = read(file).match(/```js\n([\s\S]*?)```/)[1]
    const run = new Function('searchMemory', 'learner', 'dir', 'console',
      code.slice(code.indexOf('const question'), code.indexOf('const seen')))
    const record = text => ({ id: text, when: '2026-01-03', fields: [{ kind: 'text', text }] })
    const items = [
      { rank: 2, records: [record('另一件')] },
      { rank: 1, records: [record('看灯'), record('改期')], after: [{ ...record('取消'), via: 'refs' }] }
    ]
    let shown
    run(() => ({ items }), { ask: ({ items }) => ({ id: 'ask', items: items.reverse() }) }, '.', {
      log: (...args) => { shown = JSON.stringify(args) }
    })
    assert.match(shown, /另一件.*看灯.*改期.*取消/)
    assert.match(shown, /2026-01-03/)
    assert.match(shown, /refs/)
  })

  test(`${file}：接入那段在空目录里能直接跑`, (t) => {
    const cwd = tmpDir('learning-guide-')
    t.after(() => safeRemove(cwd))
    const code = read(file).match(/```js\n([\s\S]*?)```/)[1]
      .replace("'then-later'", JSON.stringify(new URL('../core/index.js', pkg).href))
      .replace("'then-later-learning'", JSON.stringify(new URL('index.js', pkg).href))
      .replace("'then-later-learning/node'", JSON.stringify(new URL('node.js', pkg).href))
    const out = run(['--input-type=module', '-e', code + `
      console.log('\\n' + JSON.stringify({ n: asked.items.length, changed: asked.changed, reason: asked.reason }))`], cwd)
    assert.deepEqual(JSON.parse(out.trim().split('\n').at(-1)), { n: 2, changed: false, reason: 'nothing-learned' })
  })

  test(`${file}：贴出来的输出跟真跑的一字不差`, () => {
    const shown = [...read(file).matchAll(/```text\n([\s\S]*?)```/g)].map((x) => x[1])
    for (const script of ['examples/quickstart.mjs', 'eval/simulate.mjs']) assert.equal(run([fileURLToPath(new URL(script, pkg)), ...lang]), shown.shift())
    assert.equal(shown.length, 0)
  })

  test(`${file}：装包地址是这一版的，链接都在`, () => {
    const doc = read(file)
    const found = [...doc.matchAll(/learning-v([\d.]+)\/then-later-learning-([\d.]+)\.tgz/g)]
    assert.ok(found.length)
    for (const [, tag, name] of found) assert.deepEqual([tag, name], [manifest.version, manifest.version])
    for (const [, link] of doc.matchAll(/\]\((?!https?:)([^)#]+)/g)) assert.ok(existsSync(new URL(link, pkg)), link)
  })
}

test('装出去的文件一样不少，源码只用自己包里的和 Node 自带的', () => {
  for (const file of manifest.files) assert.ok(existsSync(new URL(file, pkg)), file)
  const packed = (file) => manifest.files.some((x) => (x.endsWith('/') ? file.startsWith(x) : file === x))
  const sources = ['index.js', 'node.js', ...readdirSync(new URL('lib/', pkg)).map((x) => 'lib/' + x)]
  for (const file of sources) {
    assert.ok(packed(file), file)
    for (const [, from] of read(file).matchAll(/^import .* from '([^']+)'/gm)) {
      if (from.startsWith('node:')) continue
      assert.ok(from.startsWith('.') && existsSync(new URL(from, new URL(file, pkg))), `${file} → ${from}`)
    }
  }
  assert.equal(manifest.license, 'AGPL-3.0-only')
  assert.equal(read('LICENSE'), read('../desk/LICENSE'))
})
