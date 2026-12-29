// 包入口的导出必须两边对齐：index.js 有的，index.d.ts 也得有，反过来也一样。
// 之前 index.d.ts 比 index.js 少 7 个（scopeKey / conversationPrivacy / factCard / factStore /
// factJudge / changed / injection），类型冒烟测又没 import 它们，所以一直没红。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8')

test('撤回模块的导出、事件定义和两种回执与声明一致', async (t) => {
  const { tmpDir, safeRemove } = await import('./_safety.mjs')
  const { addExperience } = await import('../packages/core/lib/self-experience.js')
  const mod = await import('../packages/core/lib/erase.js')
  const types = read('packages/core/lib/erase.d.ts')
  const declared = [...types.matchAll(/^export (?:declare )?(?:function|const) (\w+)/gm)].map(m => m[1])
  assert.deepEqual(declared.sort(), Object.keys(mod).sort())
  const { EVENT_FILES, EVENT_FILE_NAMES } = mod.internals
  assert.deepEqual(EVENT_FILES.map(file => file.name), EVENT_FILE_NAMES)
  for (const file of EVENT_FILES) {
    assert.ok(Array.isArray(file.keys))
    assert.equal(typeof file.valid, 'function')
    if (file.derived) {
      assert.equal(typeof file.short, 'string')
      assert.match(types, /short\?: string/)
    }
  }
  const dir = tmpDir('whale-erase-types-')
  t.after(() => safeRemove(dir))
  const { id } = addExperience(dir, { text: '虚构' })
  const erase = () => mod.eraseExperience(dir, { id, actor: 'self', reason: '测试' })
  const bases = []
  mod.internals.beforeDelete = (_, info) => bases.push(info.basis)
  let first, again
  try {
    first = erase()
    again = erase()
  } finally {
    mod.internals.beforeDelete = null
  }
  assert.equal(bases[0].cur, id)
  assert.equal(bases[1], null)
  assert.match(types, /basis: null \|/)
  assert.equal(again.cleaned, 0)
  assert.equal(first.resurrected, false)
  assert.equal(again.auditFailed, false)
  for (const key of Object.keys(mod.internals)) assert.match(types, new RegExp('\\b' + key + ':'))
  assert.doesNotMatch(types, /EVENT_FILES: string\[\]/)
  assert.match(types, /EVENT_FILE_NAMES: string\[\]/)
  assert.match(types, /resurrected\??: boolean/)
  assert.match(types, /auditFailed\??: false/)
})

// 只看顶层导出语句：`export * as X from '...'` 与 `export { a, b as c } from '...'`
function exportNames(source) {
  const names = []
  for (const m of source.matchAll(/^export \* as (\w+) from /gm)) names.push(m[1])
  for (const m of source.matchAll(/^export \{([^}]+)\} from /gm)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()
      if (name) names.push(name.trim())
    }
  }
  return names.sort()
}

test('包入口：index.d.ts 与 index.js 的导出一一对应', async () => {
  const js = exportNames(read('packages/core/index.js'))
  const dts = exportNames(read('packages/core/index.d.ts'))
  assert.ok(js.length >= 20, 'index.js 的导出数看起来不对：' + js.length)

  const missingInTypes = js.filter((n) => !dts.includes(n))
  const missingInJs = dts.filter((n) => !js.includes(n))
  assert.deepEqual(missingInTypes, [], 'index.d.ts 少了这些导出：' + missingInTypes.join(', '))
  assert.deepEqual(missingInJs, [], 'index.d.ts 多了这些 index.js 没有的导出：' + missingInJs.join(', '))
  assert.deepEqual(dts, js, 'index.js 与 index.d.ts 的导出顺序/名字要对齐')

  // 运行时也得真的能拿到：防止 d.ts 写了、js 忘了
  const mod = await import('../packages/core/index.js')
  assert.deepEqual(Object.keys(mod).sort(), js, 'index.js 实际导出的名字要和文件里写的一致')
  for (const name of Object.keys(mod)) assert.ok(mod[name] !== undefined && mod[name] !== null, name + ' 导出了空值')
})

test('包入口：曾经漏掉的 7 个模块现在都从入口导出', async () => {
  const mod = await import('../packages/core/index.js')
  for (const name of ['scopeKey', 'conversationPrivacy', 'factCard', 'factStore', 'factJudge', 'changed', 'injection']) {
    assert.equal(typeof mod[name], 'object', name + ' 应该从包入口导出')
  }
})

test('图扩展声明不再提供运行时没有的种子上限', async () => {
  const { graphExpand } = await import('../packages/core/index.js')
  assert.ok(!('MAX_VIA_SEEDS' in graphExpand.internals))
  assert.ok(!read('packages/core/lib/graph-expand.d.ts').includes('MAX_VIA_SEEDS'))
})

for (const [file, field, values] of [
  ['injection', 'cuePrefilter', ['false', "'short'", "'any'"]],
  ['fact-timeline-contract', 'orderBy', ["'ambiguous'"]],
  ['fact-timeline-contract', 'code', ["'I6'"]],
  ['hybrid-recall', 'hybridMatch', ["'semantic'"]],
  ['self-experience', 'hybridMatch', ["'semantic'"]]
]) {
  test(file + ' 声明包含 ' + field + ' 的运行时取值', () => {
    const line = read('packages/core/lib/' + file + '.d.ts').split('\n').find(s => s.includes(field + ':') || s.includes(field + '?:'))
    for (const value of values) assert.ok(line?.includes(value), value)
  })
}

test('searchMemory 必须传入可见性判断', async () => {
  const { searchMemory } = await import('../packages/core/index.js')
  assert.throws(() => searchMemory('synthetic', '灯塔'), { code: 'SEARCH_ARG_INVALID' })
  assert.match(read('packages/core/lib/memory-search.d.ts'), /query: string, options: SearchMemoryOptions/)
})

test('审计读取和召回都要求 actor', async () => {
  const { audit } = await import('../packages/core/index.js')
  for (const name of ['readRecord', 'recall']) assert.throws(() => audit[name]('synthetic', '灯塔'), /audit row is not valid/)
  assert.equal(read('packages/core/lib/audit.d.ts').match(/function (readRecord|recall)\(.*opts: \{/g)?.length, 2)
})

test('混合召回的语义门槛有数字声明', async () => {
  const { hybridRecall } = await import('../packages/core/index.js')
  for (const name of ['SEMANTIC_MIN', 'SEMANTIC_MARGIN']) {
    assert.equal(typeof hybridRecall[name], 'number')
    assert.ok(read('packages/core/lib/hybrid-recall.d.ts').includes('export const ' + name + ': number'))
  }
})

test('短问句的长度门槛有数字声明', async () => {
  const { cueTable } = await import('../packages/core/index.js')
  assert.equal(typeof cueTable.CUE_SHORT_UNITS, 'number')
  assert.match(read('packages/core/lib/cue-table.d.ts'), /export const CUE_SHORT_UNITS: number/)
})

test('启用本地向量须同时给端口和模型', async () => {
  const { localEmbedder } = await import('../packages/core/lib/dual-recall.js')
  assert.equal(localEmbedder(0), undefined)
  assert.throws(() => localEmbedder(1234), /port and model/)
  assert.match(read('packages/core/lib/dual-recall.d.ts'), /localEmbedder\(port: number, model\?: string\)/)
})

test('文件锁声明涵盖过期时间和轮询间隔', async () => {
  const { withFileLock } = await import('../packages/core/lib/file-lock.js')
  for (const key of ['staleMs', 'pollMs']) {
    assert.ok(String(withFileLock).includes(key))
    assert.ok(read('packages/core/lib/file-lock.d.ts').includes(key + '?: number'))
  }
})

test('文件锁子路径声明写锁入口', async () => {
  const mod = await import('../packages/core/lib/file-lock.js')
  for (const key of ['WRITE_LOCK', 'outerWriteLockPath', 'withOuterWriteLock', 'withWriteLock'])
    assert.ok(key in mod && read('packages/core/lib/file-lock.d.ts').includes(' ' + key), key)
})

test('导入时的两个内部回调初始为空', async () => {
  const { internals } = await import('../packages/core/lib/archive.js')
  for (const name of ['beforeInstall', 'beforeRename']) {
    assert.equal(internals[name], null)
    assert.ok(read('packages/core/lib/archive.d.ts').includes(name + ': ImportHook'))
  }
})

test('文件锁内部工具都有声明', async () => {
  const { internals } = await import('../packages/core/lib/file-lock.js')
  const types = read('packages/core/lib/file-lock.d.ts')
  for (const key of Object.keys(internals)) assert.ok(types.includes(key + '('), key)
})

test('未完事项内部入口允许空操作不带记录', async () => {
  const { internals } = await import('../packages/core/lib/unfinished-events.js')
  assert.equal(typeof internals.decide, 'function')
  assert.match(read('packages/core/lib/unfinished-events.d.ts'), /row: UnfinishedEvent \| null/)
})

test('审计模块声明导出的哈希格式', async () => {
  const { internals } = await import('../packages/core/lib/audit.js')
  assert.ok(internals.HASH_RE instanceof RegExp)
  assert.match(read('packages/core/lib/audit.d.ts'), /HASH_RE: RegExp/)
})

test('批量追加想起事件有声明', async () => {
  const { internals } = await import('../packages/core/lib/recall-events.js')
  assert.equal(internals.appendRows('synthetic', []), undefined)
  assert.match(read('packages/core/lib/recall-events.d.ts'), /appendRows\(.*RecallEvent\[\]/)
})

test('联想模块声明内部连线函数', async () => {
  const { internals } = await import('../packages/core/lib/link-events.js')
  assert.equal(typeof internals.link, 'function')
  assert.match(read('packages/core/lib/link-events.d.ts'), /link\(dir: string, input:/)
})

test('支持严格解码的四个日志读取入口声明 strictUtf8', () => {
  for (const file of ['later-events', 'seal-events', 'chapter-events', 'tombstones']) {
    assert.match(read('packages/core/lib/' + file + '.d.ts'), /function readAll\(.*strictUtf8\?: boolean/, file)
  }
})
