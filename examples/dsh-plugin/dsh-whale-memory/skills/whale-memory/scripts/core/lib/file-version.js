// 文件身份与内容的轻量版本键。只用 stat，不读正文；调用方需要一致读时再复核。
import fs from 'node:fs'
import path from 'node:path'

export const MISSING = 'missing'

// 不在此引入 sqlite-store：事件读取本身依赖一致读。用测试核实与 SOURCE_FILES 同步。
export const MIGRATED_SOURCES = Object.freeze(['self-experience.jsonl', 'later-events.jsonl',
  'seal-events.jsonl', 'recall-events.jsonl', 'unfinished-events.jsonl', 'link-events.jsonl', 'chapter-events.jsonl'])

export function migrationVersion(dir) {
  const database = fileVersion(path.join(dir, 'memory.sqlite'))
  if (database === MISSING) return null
  return JSON.stringify([database, sourceVersions(dir, ['memory.sqlite-wal', 'memory.sqlite-journal', 'tombstones.jsonl', ...MIGRATED_SOURCES])])
}

// 只看库这一侧。原件往后追加是正常写入，一次读取不能因此作废；库变了才要重新核对
export function databaseVersion(dir) {
  const database = fileVersion(path.join(dir, 'memory.sqlite'))
  if (database === MISSING) return null
  return JSON.stringify([database, sourceVersions(dir, ['memory.sqlite-wal', 'memory.sqlite-journal'])])
}

/** dev:ino:size:mtimeNs:ctimeNs；文件不存在时是 missing。 */
export function fileVersion(file) {
  try {
    const st = fs.statSync(file, { bigint: true })
    if (!st.isFile()) {
      const error = new Error('不是普通文件：' + file)
      error.code = 'EISDIR'
      throw error
    }
    return [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join(':')
  } catch (error) {
    if (error && error.code === 'ENOENT') return MISSING
    throw error
  }
}

export function sourceVersions(dir, names) {
  const out = {}
  for (const name of names) out[name] = fileVersion(path.join(dir, name))
  return out
}

// 同长度原地改写、改回 mtime、改名替换都逃不过完整版本键。
export const sameVersion = (a, b) => a === b

function parts(key) {
  if (typeof key !== 'string' || key === MISSING) return null
  const fields = key.split(':')
  if (fields.length !== 5) return null
  try { return { dev: BigInt(fields[0]), ino: BigInt(fields[1]), size: BigInt(fields[2]) } } catch { return null }
}

/** 只允许同一个文件保留身份并变长；缺失变存在、换 ino、变短都算变化。 */
export function isAppendOnly(before, after) {
  if (before === after) return true
  const a = parts(before)
  const b = parts(after)
  // 键不同就必须真的变长。同长度原地改写即使改回 mtime，也不能当成追加。
  return Boolean(a && b && a.dev === b.dev && a.ino === b.ino && b.size > a.size)
}
