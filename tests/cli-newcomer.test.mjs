import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { safeRemove, tmpDir } from './_safety.mjs'
import { CLI_FLAGS } from '../packages/core/lib/entry-input.js'
import { main } from '../packages/core/bin/cli.mjs'

// 单进程跑入口，逐次加载读取 argv 的脚本。每次都整段解析 stdout。
let sequence = 0
async function invoke(args, status = 0, unified = false) {
  const saved = { argv: process.argv, exit: process.exit, exitCode: process.exitCode }
  const stdout = process.stdout.write, stderr = process.stderr.write
  let output = '', errors = ''
  const stop = new Error('exit')
  try {
    process.argv = [...saved.argv.slice(0, 2), ...args]
    process.exitCode = 0
    process.exit = code => { process.exitCode = code; throw stop }
    // Node 20 的测试进程用同一个 stdout 回传二进制的结果，那些照原样放过去，只截命令写的字
    process.stdout.write = (s, ...rest) => { if (typeof s !== 'string') return stdout.call(process.stdout, s, ...rest); output += s; return true }
    process.stderr.write = s => { errors += s; return true }
    try {
      if (unified) await main(args)
      else await import('../packages/core/bin/memory-cli.mjs?run=' + ++sequence)
    } catch (e) { if (e !== stop) throw e }
    assert.equal(process.exitCode, status, errors || output)
    return unified && !args.includes('--json') ? output + errors : JSON.parse(output)
  } finally {
    Object.assign(process, saved)
    process.stdout.write = stdout
    process.stderr.write = stderr
  }
}

function store(t) {
  const dir = tmpDir('tl cli-')
  t.after(() => safeRemove(dir))
  const data = path.join(dir, 'data')
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  const run = (args, code, root = data) => invoke([...args, '--data', root, '--lang', 'en'], code)
  return { dir, data, mem, run }
}

test('read paths distinguish a new store, a wrong level and a query miss', async t => {
  const { data, mem, run } = store(t)
  for (const cmd of ['read', 'recall', 'changed', 'detail', 'memory', 'recap', 'memory-layers']) {
    const r = await run(cmd === 'detail' ? [cmd, '--query', 'color?'] : [cmd])
    assert.equal(r.memoryDir, mem)
    assert.match(r.warning, /no memor/i)
  }
  assert.ok(!fs.existsSync(data))
  const first = await run(['write', '--text', 'light'])
  const listed = await run(['read'])
  assert.equal(listed.items[0].id, first.id)
  assert.equal(listed.memoryDir, undefined, '有记忆时不把本机路径带进输出')
  assert.equal((await run(['recall', '--query', 'quasar'])).warning, undefined)
  for (const root of [mem, path.dirname(mem), path.dirname(data)]) {
    const r = await run(['read'], 0, root)
    assert.deepEqual(r.items, [])
    assert.ok(r.warning.includes('--data "' + data + '"'))
  }
})

test('files at any directory level fail explicitly, including doctor', async t => {
  const { data, mem, run } = store(t)
  for (const file of [data, path.dirname(mem), mem]) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, 'unchanged')
    for (const args of [['read'], ['write', '--text', 'x'], ['doctor']]) {
      assert.match((await run(args, 1)).error, /file/)
    }
    assert.match(await invoke(['doctor', file, '--lang', 'en'], 1, true), /is a file/)
    assert.match(await invoke(['doctor', data, '--lang', 'en'], 1, true), /is a file/)
    assert.equal(fs.readFileSync(file, 'utf8'), 'unchanged')
    fs.unlinkSync(file)
  }
})

test('doctor resolves a data root and errors give a runnable command', async t => {
  const { data, mem, run } = store(t)
  await run(['write', '--text', 'blue'])
  fs.appendFileSync(path.join(mem, 'self-experience.jsonl'), '{')
  const report = await invoke(['doctor', data, '--json'], 1, true)
  assert.equal(report.dir, mem)
  assert.ok((await invoke(['doctor', data, '--lang', 'en'], 1, true)).includes(mem))
  const failure = await run(['read'], 1)
  assert.doesNotMatch(failure.error, /\p{Script=Han}/u)
  assert.ok(failure.error.includes('then-later doctor "' + mem + '"'), failure.error)
  assert.equal((await invoke(['doctor', mem, '--json'], 1, true)).dir, mem)
})

test('help and parser errors use one language, with explicit language taking priority', async t => {
  const old = process.env
  t.after(() => { process.env = old })
  process.env = { ...old, THEN_LATER_LANG: 'zh', LANG: 'en_US.UTF-8' }
  delete process.env.THEN_LATER_DATA_DIR
  delete process.env.WHALE_DATA_DIR
  const english = text => {
    assert.ok(text.length)
    assert.doesNotMatch(text, /\p{Script=Han}/u)
  }
  for (const cmd of ['', 'doctor', 'backup', 'restore-check', 'resign-storage', 'mcp', 'serve', 'demo']) {
    english(await invoke([cmd, '--help', '--lang', 'en'].filter(Boolean), 0, true))
  }
  assert.match(await invoke(['--help'], 0, true), /用法/)
  english(await invoke(['--lang', 'en', 'doctor', '--help'], 0, true))
  assert.match(await invoke(['--lang=en', '--help'], 0, true), /Usage/)
  process.env.THEN_LATER_LANG = 'en'
  english(await invoke(['--help'], 0, true))
  delete process.env.THEN_LATER_LANG
  delete process.env.WHALE_LANG
  delete process.env.LC_ALL
  english(await invoke(['--help'], 0, true))
  process.env.WHALE_LANG = 'zh'
  assert.match(await invoke(['--help'], 0, true), /用法/)
  process.env.THEN_LATER_LANG = 'en'
  const usage = (await invoke(['read', '--help'])).usage
  english(JSON.stringify(usage))
  for (const [command, flags] of Object.entries(CLI_FLAGS)) {
    const line = usage.find(s => s.startsWith(command + ' ') || s.includes(' / ' + command + ' '))
    assert.ok(line, command)
    const shown = [...new Set([...line.matchAll(/--([a-z-]+)/g)].map(m => m[1]))]
    assert.deepEqual(shown.sort(), (command === 'import' ? ['data', ...flags] : [...flags]).sort(), command)
  }
  assert.match((await invoke(['--help', '--lang=zh'])).usage.join(' '), /全局/)
  const { data } = store(t)
  for (const args of [['read', '--limti', '2'], ['read', '--sealed', 'maybe'], ['write', '--text'],
    ['read', '--limit', 'x'], ['write', '--text', 'x'.repeat(2001)], ['recall', '--mode', 'x'],
    ['revise', '--id', 'unknown', '--thought', 'ok'], ['import', '--from', data]]) {
    english((await invoke([...args, '--data', data], 1)).error)
  }
  const zh = await invoke(['read', '--limit', 'x', '--lang', 'zh', '--data', data], 1)
  assert.match(zh.error, /非负整数/)
  assert.doesNotMatch(zh.error, /must be/)
  for (const cmd of ['serve', 'mcp', 'doctor', 'resign-storage']) english(await invoke([cmd, '--bad'], 2, true))
  english(await invoke(['backup', '--out', 'x'], 1, true))
  // 运维工具启动时会清理过期副本，只让它看到本测试的临时目录。
  process.env.TMPDIR = process.env.TMP = process.env.TEMP = path.dirname(data)
  english(await invoke(['resign-storage', data], 1, true))
})

test('unknown commands point to a single valid command without executing it', async () => {
  for (const [cmd, suggestion] of Object.entries({ list: 'read', search: 'recall', edit: 'revise', delete: 'seal', raed: 'read', recal: 'recall', doctro: 'doctor' })) {
    const error = await invoke([cmd, '--lang=en'], 2, true)
    assert.doesNotMatch(error, /\p{Script=Han}/u)
    assert.ok(error.includes('then-later ' + suggestion), error)
  }
  assert.match(await invoke(['search', '--lang', 'zh'], 2, true), /不认识.*recall/)
})

test('bad inputs name the option and expected value, without WRITE_FAILED', async t => {
  const { run, data } = store(t)
  for (const [args, pattern] of [
    [['read', '--limit', 'abc'], /--limit.*non-negative integer/],
    [['read', '--to', '2026-02-30'], /--to.*YYYY-MM-DD/],
    [['read', '--from', 'bad'], /--from.*YYYY-MM-DD/],
    [['read', '--as-of', 'bad'], /--as-of.*YYYY-MM-DD/],
    [['read', '--sealed', 'oops'], /--sealed.*true.*false/],
    [['read', '--limti', '3'], /--limti.*--limit/],
    [['recall', '--mark', 'true', '--as-of', '2026-01-01'], /--mark.*--as-of/],
    [['recall', '--mode', 'other'], /--mode.*strict.*loose/],
    [['recall', '--ranker', 'bad'], /--ranker.*literal/],
    [['detail'], /--query.*500/],
    [['memory-layers', '--layer', 'bad'], /--layer.*episodic/],
    [['recall-local', '--port', '0'], /--port.*65535/],
    [['recall-dual', '--port', '0'], /--port.*65535/],
    [['recap', '--days', '0'], /--days.*366/],
    [['changed', '--limit', '-2'], /--limit/],
    [['write', '--weight', 'bad', '--text', 'x'], /--weight.*important/],
    [['write'], /--text/], [['revise'], /--thought/], [['seal'], /--id/],
    [['settings', 'set', '--json', '{'], /--json.*object/],
    [['import', '--from', path.join(data, '..', 'missing')], /--from.*manifest/], [['export'], /--out/]
  ]) {
    const result = await run(args, 1)
    assert.equal(result.code, 'INVALID_INPUT', args.join(' '))
    assert.match(result.error, pattern)
    assert.doesNotMatch(result.error, /\p{Script=Han}/u)
  }
  assert.equal((await run(['seal', '--id', 'missing'], 1)).code, 'EXPERIENCE_NOT_FOUND')
})

test('a real failed write keeps WRITE_FAILED', async t => {
  const { run } = store(t)
  const sync = fs.fsyncSync
  try {
    fs.fsyncSync = () => { throw new Error('test sync failure') }
    const r = await run(['write', '--text', 'x'], 1)
    assert.equal(r.code, 'WRITE_FAILED')
  } finally { fs.fsyncSync = sync }
})

test('import distinguishes damaged input and occupied target from write failure', async t => {
  const { dir, run } = store(t)
  await run(['write', '--text', 'x'])
  const backup = await run(['export', '--out', path.join(dir, 'copies')])
  const restore = () => run(['import', '--from', backup.dir], 1)
  const occupied = await restore()
  assert.equal(occupied.code, 'INVALID_INPUT')
  assert.match(occupied.error, /Target already has data/)
  fs.unlinkSync(path.join(backup.dir, 'self-experience.jsonl'))
  const damaged = await restore()
  assert.equal(damaged.code, 'INVALID_INPUT')
  assert.match(damaged.error, /--from.*File missing from export/)
  assert.equal((await run(['read'])).items.length, 1)
})

test('CLI duplicate notice names a visible exact match and both writes survive', async t => {
  const { run, mem, data } = store(t)
  const write = text => run(['write', '--text', text])
  const first = await write('Blue stone')
  assert.equal(first.warning, undefined)
  const second = await write('Blue stone')
  assert.notEqual(second.id, first.id)
  assert.match(second.warning, /same text|identical/)
  assert.ok(second.warning.includes(first.id))
  assert.deepEqual((await run(['read'])).items.map(r => r.id), [first.id, second.id])
  assert.equal((await write('Blue stone.')).warning, undefined)
  const third = await invoke(['write', '--text', 'Blue stone', '--data', data, '--lang', 'zh'])
  assert.match(third.warning, /相同|一样/)
  assert.ok(third.warning.includes(second.id))
  for (const row of [first, second, third]) await run(['seal', '--id', row.id])
  const again = await write('Blue stone')
  assert.equal(again.warning, undefined)
  assert.doesNotMatch(fs.readFileSync(path.join(mem, 'self-experience.jsonl'), 'utf8'), /"warning"/)
  fs.appendFileSync(path.join(mem, 'self-experience.jsonl'), '{')
  assert.ok((await write('Blue stone')).id, 'an unreadable comparison must not block an append')
})
