// tools/her-self-facts.mjs：模型给的「原话」要在这一批来源里整句找得到，找不到的不收。
// 脚本里的数据目录写死成占位路径、模型走 https：都在子进程里换成临时目录和替身，不碰真实数据，不连网。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { safeRemove, tmpDir } from './_safety.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const STAND_IN = `import fs from 'node:fs'
import https from 'node:https'
import { EventEmitter } from 'node:events'
const FROM = 'C:/Users/USER/QQAgentData'
const moved = (p) => { const s = String(p).replaceAll('\\\\', '/'); return s.startsWith(FROM) ? process.env.SELF_FACTS_DATA + s.slice(FROM.length) : p }
for (const name of ['readFileSync', 'readdirSync', 'appendFileSync']) { const real = fs[name]; fs[name] = (p, ...rest) => real(moved(p), ...rest) }
https.request = (_options, answer) => ({ on() {}, write() {}, end() {
  const res = new EventEmitter()
  answer(res)
  res.emit('data', JSON.stringify({ choices: [{ message: { content: process.env.SELF_FACTS_REPLY } }] }))
  res.emit('end')
} })
`

test('自述事实：原话在来源里找不到的不收，抄写上的小差别照收', (t) => {
  const data = tmpDir('self-facts-')
  t.after(() => safeRemove(data))
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  for (const dir of [mem, path.join(data, 'messages')]) fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ api: { model: 'stand-in', apiKey: 'stand-in' } }))
  const said = (text, self = true) => ({ self, ts: Date.now() - 1000, text })
  fs.writeFileSync(path.join(data, 'messages', 'private_1.json'), JSON.stringify([said('黄焖鸡吧，下饭'), said('晚上十点以后我就不回消息了'), said('我最怕打雷', false)]))
  const fact = (value, evidence) => ({ value, category: '偏好', evidence, day: '2026-11-14' })
  const reply = [fact('喜欢黄焖鸡', '黄焖鸡吧，下饭。'), fact('喜欢爬山', '周末我都去爬山'), fact('怕打雷', '我最怕打雷'), fact('十点后不回消息', '晚上十点以后我就不回…'), fact('爱喝茶', ''), fact('爱喝咖啡')]
  const standIn = path.join(data, 'stand-in.mjs')
  fs.writeFileSync(standIn, STAND_IN)
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(standIn).href, path.join(root, 'tools/her-self-facts.mjs')], { encoding: 'utf8', env: { ...process.env, SELF_FACTS_DATA: data.replaceAll('\\', '/'), SELF_FACTS_REPLY: JSON.stringify(reply) } })
  assert.equal(r.status, 0, r.stderr)
  const kept = fs.readFileSync(path.join(mem, 'self-facts.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.deepEqual(kept.map((x) => x.value), ['喜欢黄焖鸡', '十点后不回消息'])
  assert.match(r.stdout, /4 条的原话在来源里找不到，没收/)
})
