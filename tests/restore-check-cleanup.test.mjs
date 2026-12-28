import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { tmpDir, safeRemove } from './_safety.mjs'
import { backup } from './_backup.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const cli = ['packages/core/bin/cli.mjs', 'restore-check']
const tool = ['tools/restore-check.mjs']
const prefix = 'then-later-restore-check-'
const legacy = 'whale-restore-check-'
const old = new Date(Date.now() - 25 * 3600_000)
const age = file => fs.utimesSync(file, old, old)
const windows = process.platform === 'win32'

function fixture(t) {
  const base = tmpDir('restore-clean-')
  t.after(() => safeRemove(base))
  const tmp = path.join(base, 'tmp'), data = path.join(base, 'data')
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  fs.mkdirSync(tmp)
  fs.mkdirSync(mem, { recursive: true })
  fs.writeFileSync(path.join(mem, 'note.txt'), '虚构的灯塔')
  const { dir } = backup({ data, out: path.join(base, 'out') })
  const env = { ...process.env, TEMP: tmp, TMP: tmp, TMPDIR: tmp }
  return { tmp, dir, base, options: { cwd: root, env, timeout: 15000, encoding: 'utf8' } }
}

test('restoreCheck：新旧前缀只清整棵树都旧的真目录，链接不跟，库调用不装信号处理', t => {
  const { tmp, base, dir, options } = fixture(t)
  const outside = path.join(base, 'outside')
  fs.mkdirSync(outside)
  const note = path.join(outside, 'note')
  fs.writeFileSync(note, '保留')
  const stale = prefix + 'Abc123', before = legacy + '123abc'
  const keep = [prefix + 'short', prefix + 'tooLong', prefix + 'abc-12', 'other-' + '123456']
  for (const n of [...keep, before]) {
    const target = path.join(tmp, n)
    fs.mkdirSync(target)
    age(target)
  }
  const link = path.join(tmp, prefix + 'Link01')
  fs.symlinkSync(outside, link, 'junction')
  fs.lutimesSync(link, old, old)
  const file = path.join(tmp, prefix + 'File01')
  fs.writeFileSync(file, '保留')
  age(file)
  keep.push(path.basename(link), path.basename(file))
  for (const n of [stale, prefix + 'Active', legacy + 'SubDir', prefix + 'Recent']) {
    const top = path.join(tmp, n), sub = path.join(top, 'a'), deep = path.join(sub, 'b')
    fs.mkdirSync(deep, { recursive: true })
    const text = path.join(deep, 'note')
    fs.writeFileSync(text, '原文')
    if (n === stale) {
      const nested = path.join(sub, 'link')
      fs.symlinkSync(outside, nested, 'junction')
      fs.lutimesSync(nested, old, old)
    } else keep.push(n)
    if (!n.endsWith('Active')) age(text)
    if (!n.endsWith('SubDir')) age(deep)
    age(sub)
    if (!n.endsWith('Recent')) age(top)
  }
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict'
    import os from 'node:os'
    assert.equal(os.tmpdir(), process.env.TEMP)
    process.on('newListener', name => assert.ok(!['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP'].includes(name)))
    const { restoreCheck } = await import('./packages/core/lib/ops/restore-check.js')
    assert.ok(restoreCheck({ from: process.argv[1] }).ok)
  `, dir], options)
  assert.equal(run.status, 0, run.stderr)
  assert.equal(fs.readFileSync(note, 'utf8'), '保留')
  assert.deepEqual(fs.readdirSync(tmp).sort(), keep.sort())
})

test('工作线程的 argv[1] 变了也要输出验包结论', t => {
  const { base, dir, options } = fixture(t)
  const preload = path.join(base, 'argv.cjs')
  // Node 启动工作线程时可能在预加载之后才填入脚本路径。
  fs.writeFileSync(preload, `
    if (!require('node:worker_threads').isMainThread) {
      Object.defineProperty(process.argv, 1, { get: () => 'alias.js', set() {} })
    }
  `)
  const r = spawnSync(process.execPath, ['--require', preload, ...cli, '--from', dir], options)
  assert.equal(r.status, 0, r.stderr)
  assert.ok(r.stdout, '验包退出 0 却没有输出')
  assert.equal(JSON.parse(r.stdout).ok, true)
})

for (const command of ['restore-check', 'resign-storage']) {
  test(command + '：开始时清理演练和重签的旧副本，保留仍在写的库', t => {
    const { tmp, base, options } = fixture(t)
    const resign = 'then-later-resign-storage-'
    const active = resign + 'Active'
    const keep = [active, resign + 'short', 'whale-resign-storage-1234567']
    for (const name of [prefix + 'Tmp123', legacy + 'Tmp123', resign + 'Tmp123', 'whale-resign-storage-Tmp123', ...keep]) {
      const dir = path.join(tmp, name)
      fs.mkdirSync(dir)
      const file = path.join(dir, 'memory.sqlite')
      fs.writeFileSync(file, '虚构的正文')
      if (name !== active) age(file)
      age(dir)
    }
    // 即使缺库、缺包或 Node 没有 SQLite，也应先回收残留，原来的错误照报。
    const missing = path.join(base, 'missing')
    const args = command === 'restore-check' ? ['--from', missing] : [missing]
    const r = spawnSync(process.execPath, [cli[0], command, ...args], options)
    assert.equal(r.status, 1, r.stderr)
    if (command === 'restore-check') assert.equal(JSON.parse(r.stdout).ok, false)
    else assert.match(r.stderr, /memory\.sqlite|node:sqlite/)
    assert.deepEqual(fs.readdirSync(tmp).sort(), keep.sort())
  })
}

test('清残留失败不影响本次结论，坏包提前返回也清残留', t => {
  const { tmp, base, dir, options } = fixture(t)
  const locked = path.join(tmp, prefix + 'AAAAAA')
  fs.mkdirSync(locked)
  age(locked)
  const preload = path.join(base, 'locked.cjs')
  fs.writeFileSync(preload, `
    const fs = require('node:fs'), rm = fs.rmSync
    fs.rmSync = (file, opts) => {
      if (file === process.env.LOCKED) throw new Error('busy')
      return rm(file, opts)
    }
  `)
  options.env.LOCKED = locked
  for (const [from, code] of [[dir, 0], [path.join(base, 'missing'), 1]]) {
    const other = path.join(tmp, prefix + 'BBBBBB')
    fs.mkdirSync(other)
    age(other)
    const r = spawnSync(process.execPath, ['--require', preload, ...tool, '--from', from], options)
    assert.equal(r.status, code, r.stderr)
    assert.equal(JSON.parse(r.stdout).ok, code === 0)
    assert.deepEqual(fs.readdirSync(tmp), [path.basename(locked)])
  }
})

// 卡在第一份原文落盘之后。同步代码若要等事件循环才能处理信号，会超时或留下目录。
async function interrupt(t, entry, signal, code, emit = false) {
  const { tmp, base, dir, options } = fixture(t)
  const preload = path.join(base, 'pause.cjs')
  fs.writeFileSync(preload, `
    const fs = require('node:fs'), copy = fs.copyFileSync
    if (require('node:worker_threads').isMainThread && process.env.TEST_EMIT) {
      process.stdin.once('data', () => process.emit(process.env.TEST_EMIT, process.env.TEST_EMIT))
    }
    fs.copyFileSync = (source, dest, ...args) => {
      copy(source, dest, ...args)
      fs.writeSync(1, JSON.stringify(dest) + '\\n')
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 8000)
      process.exit(90)
    }
  `)
  if (emit) options.env.TEST_EMIT = signal
  const child = spawn(process.execPath, ['--require', preload, ...entry, '--from', dir], options)
  const closed = once(child, 'close')
  try {
    let line = ''
    child.stdout.setEncoding('utf8')
    for await (const chunk of child.stdout) {
      line += chunk
      if (line.includes('\n')) break
    }
    assert.ok(line, '演练未拷出原文')
    const copied = JSON.parse(line)
    assert.equal(fs.readFileSync(copied, 'utf8'), '虚构的灯塔')
    assert.ok(copied.startsWith(path.join(tmp, prefix)))
    if (emit) child.stdin.end('go')
    else child.kill(signal)
    const [status, killed] = await closed
    if (signal === 'SIGKILL') {
      assert.ok(fs.existsSync(copied))
      // 硬杀还留下并列的写锁和 owner.json；它们也得满 24 小时。
      function ageTree(p) {
        if (fs.lstatSync(p).isDirectory()) for (const n of fs.readdirSync(p)) ageTree(path.join(p, n))
        age(p)
      }
      for (const name of fs.readdirSync(tmp)) ageTree(path.join(tmp, name))
      const r = spawnSync(process.execPath, [...entry, '--from', dir], options)
      assert.equal(r.status, 0, r.stderr)
    } else assert.deepEqual([status, killed], [code, null])
    assert.deepEqual(fs.readdirSync(tmp), [])
  } finally {
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
    await closed
  }
}

for (const [signal, code, entry] of [['SIGINT', 130, cli], ['SIGTERM', 143, tool], ['SIGHUP', 129, cli]]) {
  test('演练中收到 ' + signal + '，清掉原文再退出 ' + code, {
    skip: windows && 'Windows 的 child.kill 直接终止进程，不投递控制台信号'
  }, t => interrupt(t, entry, signal, code))
}
if (windows) {
  // Windows 的 child.kill 不能模拟关掉终端窗口或 Ctrl+Break。只模拟事件投递，演练、阻塞和清理都是真的。
  for (const [signal, code, entry] of [['SIGBREAK', 149, cli], ['SIGINT', 130, tool], ['SIGTERM', 143, cli], ['SIGHUP', 129, tool]]) {
    test('Windows 子进程模拟 ' + signal + ' 事件，清掉原文再退出 ' + code, t => interrupt(t, entry, signal, code, true))
  }
}
test('硬杀留下的半包过期后，下次演练清掉', t => interrupt(t, tool, 'SIGKILL'))
