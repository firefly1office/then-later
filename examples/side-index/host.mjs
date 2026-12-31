// node examples/side-index/host.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addExperience, renderTwoPart, setSealed } from '../../packages/core/lib/self-experience.js'
import { openIndex } from './side-index.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-demo-'))
const dir = path.join(root, 'memory')
const cache = path.join(root, 'cache')
try {
  const host = openIndex(dir, cache, { onFallback: () => console.warn('索引不可用，将从原文查询') })
  const row = host.add({ text: '灯塔下有只白猫', thought: '像一团雪' })
  addExperience(dir, { text: '海边写生', thought: 'A lighthouse at sunset' })
  const show = q => host.search(q).map(row => renderTwoPart(row, { allLater: true })).join('\n')
  for (const q of ['你还记得灯塔吗？', '猫', 'lighthouse']) {
    console.log(q, show(q))
  }
  if (!setSealed(dir, { id: row.id }).ok) throw Error('封存失败')
  console.log('封存后', host.search('猫'))
  fs.unlinkSync(path.join(cache, 'postings.bin'))
  console.log('重建后', show('lighthouse'))
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}
