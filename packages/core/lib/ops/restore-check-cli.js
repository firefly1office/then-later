// 演练是同步的，同一线程上的信号回调得等整场演练结束。两个命令行入口
// 都让工作线程跑原来的 main，主线程只管接信号、等写入停止、清理这一份。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { Worker } from 'node:worker_threads'

export async function runCli(argv) {
  const worker = new Worker(new URL('./restore-check.js', import.meta.url), {
    workerData: { restoreCheckArgs: argv }
  })
  let tmp, interrupted
  worker.on('message', message => {
    const name = message?.restoreDir
    if (typeof name === 'string' && /^then-later-restore-check-[a-zA-Z0-9]{6}$/.test(name)) {
      tmp = path.join(os.tmpdir(), name)
    }
  })
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP']
  if (process.platform === 'win32') signals.push('SIGBREAK')
  function stop(signal) {
    if (interrupted) return
    interrupted = 128 + os.constants.signals[signal]
    worker.terminate()
  }
  for (const signal of signals) process.on(signal, stop)
  try {
    const [code] = await once(worker, 'exit')
    process.exitCode = interrupted || code
  } finally {
    for (const signal of signals) process.off(signal, stop)
    // 终止线程不会执行它的 finally。等 exit 后再删，避免边删边写。
    if (interrupted && tmp) {
      try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }) } catch { /* 下次演练再试 */ }
    }
  }
}
