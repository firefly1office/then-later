// 演练和重签被硬停后，系统临时目录里可能留下原文。只认新旧前缀加 mkdtemp 的六位。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { inside } from '../archive.js'

const ours = /^(?:then-later-restore-check-|whale-restore-check-|then-later-resign-storage-|whale-resign-storage-)[A-Za-z0-9]{6}$/

// 写已有文件不会更新上层目录的 mtime。逐层看，链接只看它自己，不走到目标里。
function idle(file, cutoff, stat = fs.lstatSync(file)) {
  if (!(stat.mtimeMs <= cutoff)) return false
  if (!stat.isDirectory() || stat.isSymbolicLink()) return true
  return fs.readdirSync(file).every(name => idle(path.join(file, name), cutoff))
}

export function cleanStaleCopies(...inputs) {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000
  let base, names
  try {
    base = os.tmpdir()
    names = fs.readdirSync(base)
  } catch { return }
  for (const name of names) {
    if (!ours.test(name)) continue
    try {
      const dir = path.join(base, name)
      const stat = fs.lstatSync(dir)
      if (!stat.isDirectory() || stat.isSymbolicLink()) continue
      // 本次的包、记忆目录或库也可能放在临时目录里，包括从链接指过去的。
      if (inputs.some(p => p && (inside(p, dir) || inside(dir, p)))) continue
      if (idle(dir, cutoff, stat)) fs.rmSync(dir, { recursive: true, force: true })
    } catch { /* 看不全或删不掉，留到下次，别影响这次的结论 */ }
  }
}
