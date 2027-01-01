import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import http from 'node:http'
import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { tmpDir, safeRemove } from './_safety.mjs'
import { addExperience } from '../packages/core/lib/self-experience.js'
import { collect, renderHtml, createServer, run } from '../tools/admin.mjs'

function setup(t) {
  const root = tmpDir('tl-admin-')
  t.after(() => safeRemove(root))
  const dir = path.join(root, 'memory')
  fs.mkdirSync(dir)
  return { dir, out: path.join(root, 'page.html') }
}

const english = text => assert.doesNotMatch(text, /\p{Script=Han}|[，。；：（）]/u)
test('中文页面与原样本一致，只有只读自称和样式调整', t => {
  const { dir } = setup(t)
  const data = { ...collect(dir, { now: new Date(2026, 0, 2, 12, 34) }), dir: 'memory' }
  for (const [mode, expected] of [
    ['export', '53b2a6ac229bf5c2367990b2d38f19b96e9784d4649482d5cf882207d63f3496'],
    ['serve', '65beba6bf1cc1404cdd6eacde5a88c97dd1fa0fb710acb91bd4efc9ceefbd212']
  ]) {
    const html = renderHtml(data, { lang: 'zh', mode, token: 'test' })
    // 页脚那句后来有意改过（撤回时会核编号在不在抽屉里，不能再说「不读抽屉」），换回老句子再比，别处一个字都不能变
    const old = html.replace('本页不显示抽屉里的字，也不渲染封存正文。', '本页不读抽屉、不渲染封存正文。')
    assert.notEqual(old, html)
    assert.equal(createHash('sha256').update(old.replace(/<style>[^]*?<\/style>/, '')).digest('hex'), expected)
    assert.match(html, /<title>记忆管理<\/title>/)
    english(renderHtml(data, { lang: 'en', mode }))
  }
})

test('静态导出、帮助、错误按命令行选择语言', t => {
  const { dir, out } = setup(t)
  addExperience(dir, { text: 'private' })
  const invoke = (args, code = 0) => {
    const stdout = process.stdout.write
    const stderr = process.stderr.write
    let lines = ''
    // Node 20 的测试进程用同一个 stdout 回传二进制的结果，那些照原样放过去
    process.stdout.write = process.stderr.write = (line, ...rest) => { if (typeof line !== 'string') return stdout.call(process.stdout, line, ...rest); lines += line; return true }
    try {
      assert.equal(run(args), code, lines)
      return lines
    } finally {
      process.stdout.write = stdout
      process.stderr.write = stderr
    }
  }
  english(invoke(['--lang=en', '--help']))
  english(invoke(['--limit=0', '--lang', 'en'], 2))
  english(invoke([dir, '--export', out, '--lang', 'en']))
  const html = fs.readFileSync(out, 'utf8')
  english(html)
  assert.match(html, /Read-only export/)
  assert.doesNotMatch(html, /<form|private/)
  assert.match(invoke(['--lang=zh', '--help']), /^本地管理页：四组数字/)
  fs.appendFileSync(path.join(dir, 'self-experience.jsonl'), 'bad\n')
  english(invoke([dir, '--export', out, '--lang=en'], 1))
  assert.equal(fs.readFileSync(out, 'utf8'), html)
})

test('服务固定启动语言，表单、回执、错误页不看浏览器语言，保留用户写的字', async t => {
  const { dir } = setup(t)
  const { id } = addExperience(dir, { text: 'private' })
  const old = process.env.THEN_LATER_LANG
  process.env.THEN_LATER_LANG = 'en'
  const server = createServer(dir)
  if (old === undefined) delete process.env.THEN_LATER_LANG
  else process.env.THEN_LATER_LANG = old
  server.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  const html = await (await fetch(url + '/?erased=example', { headers: { 'accept-language': 'zh' } })).text()
  english(html)
  assert.match(html, /<html lang="en">/)
  assert.match(html, /Withdrawn: example/)
  assert.match(html, /confirm\('Withdraw/)
  assert.match(html, /overflow-wrap:anywhere/)
  assert.match(html, /overflow-x:auto/)
  const token = html.match(/name="token" value="([^"]+)"/)[1]
  const post = args => fetch(url + '/erase', { method: 'POST', body: new URLSearchParams(args) })
  for (const [body, status] of [[{}, 400], [{ confirm: true }, 403], [{ token, confirm: true }, 400]]) {
    const res = await post(body)
    assert.equal(res.status, status)
    english(await res.text())
  }
  const res = await post({ token, id, reason: '保留<原文>', actor: 'owner', confirm: true })
  assert.deepEqual(await res.json(), { ok: true, id, alreadyGone: false, tombstone: true })
  assert.match(await (await fetch(url)).text(), /保留&lt;原文&gt;/)
  fs.appendFileSync(path.join(dir, 'audit.jsonl'), 'bad\n')
  const bad = await fetch(url)
  assert.equal(bad.status, 500)
  const page = await bad.text()
  english(page)
  assert.match(page, /Audit log/)
  const json = await (await fetch(url, { headers: { accept: 'application/json' } })).json()
  assert.equal(json.code, 'AUDIT_CORRUPT')
  english(json.error)
})

test('命令行启动提示和实际页面使用同一语言', async t => {
  const { dir } = setup(t)
  const listen = http.Server.prototype.listen
  let server
  t.mock.method(http.Server.prototype, 'listen', function (...args) {
    server = this
    return listen.apply(this, args)
  })
  for (const lang of ['en', 'zh']) {
    const stdout = process.stdout.write
    let message = ''
    process.stdout.write = (line, ...rest) => { if (typeof line !== 'string') return stdout.call(process.stdout, line, ...rest); message += line; return true }
    try {
      assert.equal(run([dir, '--serve', '--lang', lang, '--port=0']), 0)
      await once(server, 'listening')
    } finally {
      process.stdout.write = stdout
    }
    try {
      const url = 'http://127.0.0.1:' + server.address().port + '/'
      assert.ok(message.includes(url))
      const page = await (await fetch(url)).text()
      if (lang === 'en') {
        english(message + page)
        assert.match(message, /Withdrawing an experience/)
      } else {
        assert.equal(message, '管理页（仅本机，可撤回）：' + url + '\n浏览页面不改文件；撤回会调用 eraseExperience（带墓碑与审计）。按 Ctrl+C 退出。\n')
        assert.match(page, /<title>记忆管理<\/title>/)
      }
    } finally {
      server.close()
    }
  }
})
