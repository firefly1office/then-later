import { parentPort, workerData } from 'node:worker_threads'
const { mem, gate, url, side, count } = workerData
const { selfExperience: api } = await import(url)
const start = new Int32Array(gate)
parentPort.postMessage('ready')
if (Atomics.wait(start, 0, 0, 15000) === 'timed-out') throw Error('missing writer')
for (let i = 0; i < count; ++i) {
  const text = side + '纸船' + i
  const { id } = api.addExperience(mem, { text })
  if (!api.reviseExperience(mem, { id, thought: '已收' + text }).ok) throw Error(text)
}
