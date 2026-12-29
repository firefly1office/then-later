#!/usr/bin/env node
// 跑 tests/ 下所有 *.test.mjs；新加测试文件不用再改 CI 列表
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { readEnv } from '../packages/core/lib/env.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const dir = path.join(root, 'tests')
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.test.mjs')).sort().map((f) => path.join(dir, f))

if (!files.length) {
  console.error('tests/ 下没有 *.test.mjs')
  process.exit(1)
}

console.log('测试文件：' + files.map((f) => path.basename(f)).join(', '))
// 输出语言固定成中文：断言里的标签是中文；英文另有专门的测试显式传 --lang en
// 外面设过的旧名字（WHALE_*）先去掉：测试只清新名字，旧的还在的话会被认出来，跑到真的库里去
const env = { ...process.env }
for (const name of Object.keys(env)) if (/^WHALE_/i.test(name) && name !== 'WHALE_ZH_BASELINE_WRITE') delete env[name]
env.THEN_LATER_LANG = readEnv('LANG') || 'zh'
// 给桌面和别的程序留 2 GiB，每路预留 1.5 GiB（测试还可能自己起 CLI）。
// 每批结束再量一次。保留 Node 的逐文件隔离，避免环境变量和模块缓存串到下一份。
const cpuLimit = Math.max(1, Math.min(4, os.availableParallelism() - 1))
for (let start = 0; start < files.length;) {
  const freeGiB = os.freemem() / 2 ** 30
  const jobs = Math.max(1, Math.min(cpuLimit, Math.floor((freeGiB - 2) / 1.5)))
  const batch = files.slice(start, start + jobs * 4)
  console.log(`第 ${start + 1}–${start + batch.length} 份，共 ${files.length} 份，最多并发 ${jobs} 份`)
  const res = spawnSync(process.execPath, ['--test', '--test-concurrency=' + jobs, ...batch], { stdio: 'inherit', env })
  if (res.status === null) {
    console.error(res.error || res.signal || '测试进程异常退出')
    process.exitCode = 1
    break
  }
  if (res.status !== 0) process.exitCode = res.status
  start += batch.length
}