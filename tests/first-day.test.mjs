import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'
import { safeRemove, tmpDir } from './_safety.mjs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))

test('隔天接着读：第二天宿主自己把昨天递回来，不需要 recall 命令', (t) => {
  const temp = tmpDir('first-day-guide-')
  t.after(() => safeRemove(temp))
  const res = spawnSync(process.execPath, [path.join(root, 'examples/first-day/run.mjs'), '--keep', 'true'], {
    env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp },
    cwd: root, encoding: 'utf8'
  })
  assert.equal(res.status, 0, res.stderr || res.stdout)
  assert.match(res.stdout, /\[第 1 天\] 她留下了一条经历/)
  assert.match(res.stdout, /应用关闭，进程结束/)
  assert.match(res.stdout, /\[宿主\] 判断相关，把昨天递回来/)
  assert.match(res.stdout, /【递回来的昨天】/)
  assert.match(res.stdout, /我读到的原文：守灯人整晚没睡/)
  assert.match(res.stdout, /她改了主意；原文没有被覆盖/)
  assert.match(res.stdout, /当时：她是在等人回来吧/)

  const dir = res.stdout.match(/^数据保留在：(.+)$/m)[1]
  const done = spawnSync(process.execPath, ['examples/first-day/choose.mjs', '--data', dir, '--state', 'done'], {
    cwd: root, encoding: 'utf8'
  })
  assert.equal(done.status, 0, done.stderr || done.stdout)
  const readme = fs.readFileSync(path.join(root, 'examples/first-day/README.md'), 'utf8')
  const expected = readme.match(/^- 当时没弄完的.+$/m)[0]
  assert.ok(done.stdout.replace(/（\d{4}-\d{2}-\d{2}）/g, '（...）').includes(expected), done.stdout)
})
test('第一天启动失败也清掉默认临时库', t => {
  const dir = tmpDir('first-day-failure-')
  t.after(() => safeRemove(dir))
  const run = path.join(dir, 'run.mjs')
  fs.copyFileSync(path.join(root, 'examples/first-day/run.mjs'), run)
  const result = spawnSync(process.execPath, [run], { env: { ...process.env, TEMP: dir, TMP: dir, TMPDIR: dir }, encoding: 'utf8' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /day\.mjs/)
  assert.deepEqual(fs.readdirSync(dir), ['run.mjs'])
})
test('拷走后打印的后续命令不依赖仓库目录', t => {
  const dir = tmpDir('first day-')
  t.after(() => safeRemove(dir))
  const run = path.join(dir, 'run.mjs')
  fs.copyFileSync(path.join(root, 'examples/first-day/run.mjs'), run)
  fs.writeFileSync(path.join(dir, 'day.mjs'), "import fs from 'node:fs'; fs.mkdirSync(process.argv[3].slice(7) + '/plugin-data/biomimetic-memory', { recursive: true })")
  const r = spawnSync(process.execPath, [run, '--keep', 'true'], { env: { ...process.env, TEMP: dir, TMP: dir, TMPDIR: dir }, encoding: 'utf8' })
  // 系统给的临时目录可能是短名或链接，打印哪一种写法都能跑。
  const printed = [dir, fs.realpathSync.native(dir)].some((d) => r.stdout.includes('"' + path.join(d, 'choose.mjs') + '"'))
  assert.ok(printed && r.stdout.includes('npx --offline then-later read'), r.stdout)
})
test('追加后记或选择状态失败时，示例必须报错退出', t => {
  const dir = tmpDir('day-denied-')
  t.after(() => safeRemove(dir))
  const day = path.join(root, 'examples/first-day/day.mjs')
  const data = '--data=' + dir
  assert.equal(spawnSync(process.execPath, [day, '--day=1', data]).status, 0)
  const deny = `import fs from 'node:fs'
const open = fs.openSync
fs.openSync = (f, m, ...rest) => { if (m === 'a+' && String(f).endsWith('-events.jsonl')) throw Object.assign(Error(), { code: 'EACCES' }); return open(f, m, ...rest) }`
  const r = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(deny), day, '--day=2', data], { encoding: 'utf8' })
  assert.match(r.stderr, /EACCES/)
  assert.notEqual(r.status, 0)
  const choose = path.join(root, 'examples/first-day/choose.mjs')
  const args = ['--import', 'data:text/javascript,' + encodeURIComponent(deny), choose, data, '--state', 'done']
  const failed = spawnSync(process.execPath, args, { encoding: 'utf8' })
  assert.notEqual(failed.status, 0)
  assert.match(failed.stderr, /EACCES/)
  const vector = path.join(root, 'examples/with-vector/host.mjs')
  const env = { ...process.env, TEMP: dir, TMP: dir, TMPDIR: dir }
  const v = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(deny), vector], { env, encoding: 'utf8' })
  assert.notEqual(v.status, 0)
  assert.match(v.stderr, /EACCES/)
  assert.ok(!fs.readdirSync(dir).some(name => name.startsWith('then-later-vector-')))
})
