import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { PassThrough } from 'node:stream'
import { createServer, parseArgs, serve, startHttp } from '../packages/core/bin/mcp.mjs'
import { safeRemove, tmpDir } from './_safety.mjs'

async function clients(t, port = 8081) {
  const data = tmpDir('mcp-session-')
  t.after(() => safeRemove(data))
  const prev = process.env.THEN_LATER_LOCAL_RECALL_PORT
  process.env.THEN_LATER_LOCAL_RECALL_PORT = String(port)
  t.after(() => {
    if (prev === undefined) delete process.env.THEN_LATER_LOCAL_RECALL_PORT
    else process.env.THEN_LATER_LOCAL_RECALL_PORT = prev
  })
  const server = await startHttp(parseArgs(['--http', '0', '--data', data, '--owner', 'true']), 'test')
  // 宿主只在启动时设置环境变量。后续会话必须沿用启动时的工具表。
  delete process.env.THEN_LATER_LOCAL_RECALL_PORT
  t.after(() => new Promise(resolve => server.close(resolve)))
  const url = 'http://127.0.0.1:' + server.address().port + '/mcp'
  const post = (session, message) => fetch(url, {
    method: 'POST', body: JSON.stringify(message),
    headers: { authorization: 'Bearer test', ...(session != null && { 'Mcp-Session-Id': session }) }
  })
  const rpc = (method, params) => ({ jsonrpc: '2.0', id: 1, method, params })
  const init = async () => {
    const res = await post(null, rpc('initialize', { protocolVersion: '2025-06-18' }))
    assert.ok((await res.json()).result)
    return res.headers.get('Mcp-Session-Id')
  }
  const call = async (session, name, args = {}) =>
    (await (await post(session, rpc('tools/call', { name: 'memory_' + name, arguments: args }))).json()).result.structuredContent
  return { init, call, post, rpc }
}

test('同一 HTTP 服务各自醒来、计回合和失败次数，没带会话号的共用一份', async t => {
  const { init, call, post, rpc } = await clients(t)
  const a = await init(), b = await init()
  await call(a, 'write', { text: '船票', unfinished: '明天去码头' })
  for (const session of [a, b, null]) {
    assert.match((await call(session, 'waking')).block, /明天去码头/)
    const wake = turn => call(session, 'attention', { trigger: 'wake', turn })
    assert.equal((await wake(1)).reason, 'open-item')
    assert.equal((await call(session, 'waking')).block, '', '一天只给一次')
    assert.equal((await wake(1)).reason, 'already-processed')
    assert.equal((await wake(2)).reason, 'nothing-due')
  }
  assert.ok(a && b && a !== b)
  for (const session of [a, a, b, null, null]) assert.equal((await call(session, 'write')).repeatFailures, undefined)
  assert.equal((await call(a, 'write')).repeatFailures, 3)
  const bad = rpc('tools/call', { name: 'memory_write', arguments: {} })
  const batch = await (await post(null, [bad, { ...bad, id: 2 }])).json()
  assert.deepEqual(batch.map(x => x.result.structuredContent.repeatFailures), [3, 4])
})

test('认不得的会话号照样接着用：服务重启过、挤出去了、一天没用，都不回 404，只是从头算', async t => {
  const { init, call } = await clients(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const wake = async (session, turn) => (await call(session, 'attention', { trigger: 'wake', turn })).reason
  // 服务重启以后，客户端还拿着上一回的会话号
  await call('from-last-run', 'write', { text: '船票', unfinished: '明天去码头' })
  assert.equal(await wake('from-last-run', 7), 'open-item')
  assert.equal(await wake('from-last-run', 7), 'already-processed', '接上以后照样记得住')
  const a = await init(), b = await init()
  for (const session of [a, b]) assert.equal(await wake(session, 1), 'open-item')
  for (let i = 3; i < 64; i++) await init()
  assert.equal(await wake(a, 1), 'already-processed')
  await init()   // 第 65 个：最久没用的让出位置
  assert.equal(await wake('from-last-run', 7), 'open-item')
  assert.equal(await wake(a, 1), 'already-processed', '刚用过的还在')
  now += 86399999
  assert.equal(await wake(a, 2), 'nothing-due')
  now += 86400000
  assert.equal(await wake(a, 2), 'open-item', '一天没用，从头算')
})

test('会话号不像样的当没带，不拿它建状态', async t => {
  const { call, post, rpc } = await clients(t)
  await call(null, 'write', { text: '船票', unfinished: '明天去码头' })
  assert.equal((await call(null, 'attention', { trigger: 'wake', turn: 1 })).reason, 'open-item')
  const long = 'x'.repeat(129)
  assert.equal((await post(long, rpc('ping'))).status, 200)
  assert.equal((await call(long, 'attention', { trigger: 'wake', turn: 1 })).reason, 'already-processed')
})

test('没带会话号的客户端凭请求号取消，断不了别人的', { timeout: 6000 }, async t => {
  let answer
  const model = http.createServer((req, res) => { req.resume(); answer = res })
  await new Promise(resolve => model.listen(0, '127.0.0.1', resolve))
  t.after(() => { model.closeAllConnections(); model.close() })
  const { call, post, rpc } = await clients(t, model.address().port)
  await call(null, 'write', { text: '山谷的铜铃挂在东门外。' })
  const arrival = once(model, 'request')
  const mine = post(null, rpc('tools/call', { name: 'memory_recall_local', arguments: { query: '山谷的铜铃' } }))
  await arrival
  assert.equal((await post(null, { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } })).status, 202)
  await delay(100)
  assert.equal(answer.destroyed, false)
  answer.end(JSON.stringify({ choices: [{ message: { content: '0' }, logprobs: { content: [{ logprob: 0 }] } }] }))
  assert.equal((await (await mine).json()).result.isError, false)
})

test('取消只断开对应会话的本机模型请求，不回迟到的结果', { timeout: 6000 }, async t => {
  const pending = []
  const model = http.createServer((req, res) => {
    req.resume()
    pending.push(res)
  })
  await new Promise(resolve => model.listen(0, '127.0.0.1', resolve))
  t.after(() => { model.closeAllConnections(); model.close() })
  const { init, call, post, rpc } = await clients(t, model.address().port)
  const a = await init(), b = await init()
  await call(a, 'write', { text: '山谷的铜铃挂在东门外。' })
  const work = rpc('tools/call', { name: 'memory_recall_local', arguments: { query: '山谷的铜铃' } })
  const cancel = { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } }
  const start = async session => {
    const arrival = once(model, 'request')
    const response = post(session, work)
    await arrival
    return { response }
  }
  const first = await start(a)
  const other = await start(b)
  const closed = once(pending[0], 'close')
  assert.equal((await post(a, cancel)).status, 202)
  const disconnected = await Promise.race([closed.then(() => true), delay(800, false, { ref: false })])
  assert.equal(pending[1].destroyed, false)
  for (const res of pending) res.end(JSON.stringify({ choices: [{ message: { content: '0' }, logprobs: { content: [{ logprob: 0 }] } }] }))
  assert.equal((await (await other.response).json()).result.isError, false)
  assert.equal(await (await first.response).text(), '')
  assert.ok(disconnected)
  assert.equal((await post(a, rpc('ping'))).status, 200)
})

test('stdio 同一批里取消异步工具，只保留 ping，不消耗提醒', async t => {
  const data = tmpDir('mcp-cancel-')
  t.after(() => safeRemove(data))
  const prev = process.env.THEN_LATER_LOCAL_RECALL_PORT
  process.env.THEN_LATER_LOCAL_RECALL_PORT = '8081'
  t.after(() => {
    if (prev === undefined) delete process.env.THEN_LATER_LOCAL_RECALL_PORT
    else process.env.THEN_LATER_LOCAL_RECALL_PORT = prev
  })
  const handle = createServer(parseArgs(['--data', data, '--owner', 'true']))
  const rpc = (method, params, id = 'x') => ({ jsonrpc: '2.0', method, params, id })
  handle(rpc('initialize', { protocolVersion: '2025-03-26' }))
  handle(rpc('tools/call', { name: 'memory_write', arguments: { text: '船票', unfinished: '买票' } }))
  const work = rpc('tools/call', { name: 'memory_attention', arguments: { turn: 1, trigger: 'wake' } })
  const cancelled = { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'x' } }
  const replies = await handle([work, cancelled, rpc('ping', {}, 2)])
  assert.deepEqual(replies.map(x => x.id), [2])
  assert.equal((await handle(work)).result.structuredContent.reason, 'open-item')
})

test('stdio 输出断管就停止接收，其他错误仍上报', t => {
  const data = tmpDir('mcp-pipe-')
  t.after(() => safeRemove(data))
  const input = new PassThrough(), output = new PassThrough()
  serve(parseArgs(['--data', data]), input, output)
  assert.throws(() => output.emit('error', Error('other')), /other/)
  output.emit('error', Object.assign(Error('broken pipe'), { code: 'EPIPE' }))
  assert.ok(input.destroyed)
  input.emit('data', Buffer.from('{"jsonrpc":"2.0","id":2,"method":"ping"}\n'))
  assert.equal(output.read(), null)
})
