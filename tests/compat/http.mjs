import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { versions, before, after, vault } from './pair.mjs'

const servers = await Promise.all(versions.map(url => import(new URL('bin/serve.mjs', url))))
async function serve(index, cfg, run) {
  const token = randomUUID()
  const server = await servers[index].listen({
    ...cfg, token, host: '127.0.0.1', port: 0, owner: false, readonly: false, lang: 'zh'
  })
  try {
    const call = async (method, args) => {
      const response = await fetch(server.url + '/v1/tools/' + method, {
        method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify(args), signal: AbortSignal.timeout(10000), redirect: 'error'
      })
      const body = await response.json()
      assert.equal(response.status, 200, JSON.stringify(body))
      assert.equal(body.ok, true, method)
      return body.result
    }
    await run(call)
  } finally { await server.close() }
}

for (const [i, version] of [before, after].entries()) {
  test('HTTP 本机服务跨版本续写和封存，建库版本 ' + ['基线', '当前'][i], async t => {
    const cfg = vault(t)
    const text = '风车展览定在周五'
    const { id } = version.selfExperience.addExperience(cfg.mem, { text })
    let second
    await serve(1 - i, cfg, async call => {
      const first = (await call('memory_read', { id })).items[0]
      assert.equal(first.id, id)
      assert.equal(first.text, text)
      await call('memory_revise', { id, thought: '风车展览取消' })
      second = (await call('memory_write', { text: '河边画纸船' })).id
      assert.ok(second && second !== id)
    })
    await serve(i, cfg, async call => {
      const first = (await call('memory_read', { id })).items[0]
      assert.deepEqual(first.later, ['风车展览取消'])
      assert.equal((await call('memory_read', { id: second })).items[0].text, '河边画纸船')
      await call('memory_seal', { id, sealed: true })
    })
    await serve(1 - i, cfg, async call => {
      assert.deepEqual((await call('memory_read', {})).items.map(row => row.id), [second])
      assert.deepEqual((await call('memory_recall', { query: '风车展览' })).items, [])
    })
  })
}
