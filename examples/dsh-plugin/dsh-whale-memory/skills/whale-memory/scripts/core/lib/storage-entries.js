import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { classifyEntry, isTemporarySibling } from './storage-files.js'

export function storageEntry(dir, entry) {
  const type = entry.isSymbolicLink() ? 'link' : entry.isDirectory() ? 'dir' : entry.isFile() ? 'file' : 'other'
  const hit = type === 'other' ? null : (classifyEntry(entry.name, type) || caseAlias(dir, entry.name, type))
  return { type, hit }
}

// 不分大小写的卷（Windows、macOS 默认）上，SELF-EXPERIENCE.JSONL 和标准名是同一个文件，库照样读写它。
// 库产生的名字全是小写（固定名、锁、临时文件、迁移产物），所以标准拼法就是全小写；
// 只有全小写的拼法在磁盘上解析到同一个条目（dev + ino 相同）时才认，分大小写的卷上两种拼法是两个文件，照旧算认不出。
// 迁移回滚文件名里的 T 是大写：按它原样的规则再试一次。
function caseAlias(dir, name, type) {
  const canonical = [name.toLowerCase(), name.toLowerCase().replace(/(rolled-back-[0-9-]{10})t/, '$1T')]
    .find((c) => c !== name && classifyEntry(c, type))
  if (!canonical) return null
  try {
    const a = fs.lstatSync(path.join(dir, name), { bigint: true })
    const b = fs.lstatSync(path.join(dir, canonical), { bigint: true })
    if (!a.ino || a.ino !== b.ino || a.dev !== b.dev) return null
  } catch { return null }
  const hit = classifyEntry(canonical, type)
  return hit ? { category: hit.category, what: hit.what + '（磁盘上的大小写和标准名 ' + canonical + ' 不同，是同一个文件）' } : null
}

// 演练、重签的新旧前缀加 mkdtemp 的六位。体检和清理用相同的命名规则。
export const temporaryCopyName = /^(?:then-later-restore-check-|whale-restore-check-|then-later-resign-storage-|whale-resign-storage-)[A-Za-z0-9]{6}$/

function entries(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }) } catch { return [] }
}

// 两个 doctor 共用。只列路径，不读临时文件内容，不跟链接，也不清理。
export function temporaryNotices(dir, files) {
  const result = []
  const report = (file, zh, en) => result.push([zh + ' ' + file, en + ' ' + file])
  const lock = file => report(file, '已放开的锁目录。确认无人使用后可删。', 'Released lock. Remove once unused.')
  const check = file => report(file, '临时文件可能含原文。停写并核对，确认没有缺行后再删。', 'Temporary file. Stop writers and check for missing lines before deleting.')
  const items = files ?? entries(dir).map(entry => ({ name: entry.name, type: storageEntry(dir, entry).type }))
  for (const { name, type } of items) {
    const hit = classifyEntry(name, type)
    if (!hit) continue
    const file = path.resolve(dir, name)
    if (hit.category === 'runtime' && type === 'file' && name.includes('.tmp-')) check(file)
    if (hit.category === 'runtime' && type === 'dir' && name.includes('.stale-')) lock(file)
    if (hit.category === 'record' && name.includes('.carry.')) {
      report(file, '迁移旧件别删。停写后重跑原迁移命令。', 'Keep this copy. Stop writers and rerun the migration.')
    }
  }
  const base = path.basename(dir)
  const parent = path.dirname(dir)
  for (const e of entries(parent)) {
    if (e.isDirectory() && isTemporarySibling(base, e.name, 'dir')) lock(path.join(parent, e.name))
    if (e.isFile() && isTemporarySibling(base, e.name, 'file')) check(path.join(parent, e.name))
  }
  const tmp = os.tmpdir()
  for (const e of entries(tmp)) {
    if (e.isDirectory() && temporaryCopyName.test(e.name)) {
      report(path.join(tmp, e.name), '演练或重签副本可能含原文。任务结束且确认不是在用的库后才可删。',
        'Temporary restore or re-signing copy. Delete only after the task ends and you confirm it is unused.')
    }
  }
  return result
}
