import assert from 'node:assert/strict'
import path from 'node:path'
import { tmpDir, safeRemove } from '../_safety.mjs'
import { createServer } from '../../packages/core/bin/mcp.mjs'
import { createApp } from '../../packages/core/bin/serve.mjs'
import { eraseExperience } from '../../packages/core/index.js'

export const query = '灯会'
export const chatKey = 'local:owner'
export const original = '周六去青槐灯会'
export const cancel = '暴雨取消无需出发'
export const twin = '白桦灯会有两张票'
export const transfer = '两张票已经转赠'
export const dream = '琥珀飞岛'
export const pending = '还要装裱银杏画'
export const done = '领取橘帆奖品'

function rpc(cfg) {
  const handle = createServer(cfg)
  let id = 0
  return async (name, args = {}) => {
    const reply = await handle({ jsonrpc: '2.0', id: ++id, method: 'tools/call',
      params: { name: 'memory_' + name, arguments: args } })
    assert.ok(!reply.error && !reply.result?.isError, name + JSON.stringify(reply.error || reply.result?.content))
    const body = JSON.parse(reply.result.content[0].text)
    assert.deepEqual(body, reply.result.structuredContent, name)
    assert.notEqual(body.ok, false, name)
    return body
  }
}

function http(cfg) {
  const app = createApp(cfg)
  return async (name, args = {}) => {
    const reply = await app.handle({ url: '/v1/tools/memory_' + name, method: 'POST',
      headers: { host: '127.0.0.1', authorization: 'Bearer ' + cfg.token, 'content-type': 'application/json' },
      body: JSON.stringify(args) })
    assert.equal(reply.status, 200, name + JSON.stringify(reply.body.error))
    if (name === 'imagined') return reply.body
    assert.equal(reply.body.ok, true)
    return reply.body.result
  }
}

// 一次写定，各入口读取同一目录。两条同文以返回的不同编号为准。
export async function scenario(t) {
  const data = tmpDir('tl-agreement-')
  t.after(() => safeRemove(data))
  const mem = path.join(data, 'plugin-data', 'biomimetic-memory')
  const cfg = { data, mem, profile: 'full', owner: true, imagined: true, lang: 'zh', token: 'z'.repeat(32),
    httpModels: { port: 43219 } }
  const full = rpc(cfg)
  const write = async (text, extra) => {
    const result = await full('write', { text, confirm: true, ...extra })
    assert.ok(result.id, JSON.stringify(result))
    return result.id
  }
  const id = await write(original, { thought: '原先准备赴约' })
  await full('revise', { id, thought: cancel })
  const closed = await write('灯会的比赛', { unfinished: done })
  await full('unfinished', { id: closed, state: 'done', note: '领完了' })
  const sealed = await write('灯会雪松密笺')
  await full('revise', { id: sealed, thought: '云杉密笺' })
  await full('seal', { id: sealed, sealed: true })
  const erased = await write('灯会山桃旧信')
  const withdrawal = eraseExperience(mem, { id: erased, reason: '虚构测试', actor: 'self' })
  assert.ok(withdrawal.ok && !withdrawal.alreadyGone)
  await full('imagined', { action: 'leave', text: '灯会在' + dream })
  const chapter = await full('chapter', { action: 'open', name: '铜铃旧章', from: '2020-01-01' })
  await full('chapter', { action: 'rename', id: chapter.id, name: '海风新章' })
  const first = await write(twin)
  await full('revise', { id: first, thought: transfer })
  const second = await write(twin)
  assert.notEqual(first, second)
  const open = await write('灯会画展', { unfinished: pending })
  return { data, mem, id, closed, sealed, erased, chapter: chapter.id, first, second, open,
    full, compact: rpc({ ...cfg, profile: 'compact' }), http: http(cfg) }
}
