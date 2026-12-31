import assert from 'node:assert/strict'
import { main } from '../packages/core/bin/cli.mjs'

// 单进程跑入口，逐次加载读取 argv 的脚本。每次都整段解析 stdout。
let sequence = 0
export async function invoke(args, status = 0, unified = false) {
  const saved = { argv: process.argv, exit: process.exit, exitCode: process.exitCode }
  const stdout = process.stdout.write, stderr = process.stderr.write
  let output = '', errors = ''
  const stop = new Error('exit')
  try {
    process.argv = [...saved.argv.slice(0, 2), ...args]
    process.exitCode = 0
    process.exit = code => { process.exitCode = code; throw stop }
    // Node 20 的测试进程用同一个 stdout 回传二进制的结果，那些照原样放过去，只截命令写的字
    process.stdout.write = (s, ...rest) => { if (typeof s !== 'string') return stdout.call(process.stdout, s, ...rest); output += s; return true }
    process.stderr.write = s => { errors += s; return true }
    try {
      if (unified) await main(args)
      else await import('../packages/core/bin/memory-cli.mjs?run=' + ++sequence)
    } catch (e) { if (e !== stop) throw e }
    assert.equal(process.exitCode, status, errors || output)
    return unified && !args.includes('--json') ? output + errors : JSON.parse(output)
  } finally {
    Object.assign(process, saved)
    process.stdout.write = stdout
    process.stderr.write = stderr
  }
}
