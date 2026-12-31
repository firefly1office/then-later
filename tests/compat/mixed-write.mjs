import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { versions, before, after, vault } from './pair.mjs'

test('两版同时写同一目录，再交替读写和封存', { timeout: 60000 }, async t => {
  const { mem } = vault(t)
  const gate = new SharedArrayBuffer(4)
  const count = 24
  const writers = versions.map(({ href }, side) => new Worker(new URL('write-worker.mjs', import.meta.url), {
    workerData: { mem, gate, url: href, side, count }
  }))
  try {
    const ready = Promise.all(writers.map(w => once(w, 'message')))
    const done = Promise.all(writers.map(w => once(w, 'exit')))
    const [, exits] = await Promise.all([ready.then(() => {
      Atomics.store(new Int32Array(gate), 0, 1)
      Atomics.notify(new Int32Array(gate), 0)
    }), done])
    assert.deepEqual(exits, [[0], [0]])
  } finally {
    await Promise.all(writers.map(w => w.terminate()))
  }

  const apis = [before.selfExperience, after.selfExperience]
  const expected = [0, 1].flatMap(side => Array.from({ length: count }, (_, i) => side + '纸船' + i)).sort()
  let ids
  for (const api of apis) {
    const rows = api.loadAll(mem)
    assert.equal(api.badLines(mem), 0)
    assert.deepEqual(rows.map(r => r.then.text).sort(), expected)
    for (const r of rows) assert.deepEqual(r.later.map(l => l.thought), ['已收' + r.then.text])
    const seen = rows.map(row => row.id).sort()
    assert.equal(new Set(seen).size, count * 2)
    ids ??= seen
    assert.deepEqual(seen, ids)
  }
  for (const [i, api] of apis.entries()) {
    const id = ids[i]
    assert.ok(api.setSealed(mem, { id }).ok)
    assert.deepEqual(apis[1 - i].loadAll(mem).map(r => r.id).sort(), ids.slice(i + 1))
  }
})
