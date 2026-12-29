import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { serialize, deserialize } from 'node:v8'
import { addExperience, loadAll, recall, internals } from '../../packages/core/lib/self-experience.js'
import { dropMarked } from '../../packages/core/lib/visibility.js'
import { withConsistentRead, memoryChanged } from '../../packages/core/lib/consistent-read.js'
import { fileVersion, sourceVersions } from '../../packages/core/lib/file-version.js'
import { withFileLock, fsyncDir } from '../../packages/core/lib/file-lock.js'
import { build, candidates } from './postings.mjs'
import { plan } from './query.mjs'

const sources = ['self-experience.jsonl', 'tombstones.jsonl', 'seal-events.jsonl',
  'later-events.jsonl', 'unfinished-events.jsonl', 'link-events.jsonl', 'chapter-events.jsonl',
  'recall-events.jsonl', 'memory.sqlite', 'memory.sqlite-wal', 'memory.sqlite-journal']

// 换分词规则或文件格式时改版本号。摘要同时绑定原文版本和整个倒排表。
const digest = (version, data) => createHash('sha256').update(version).update(data).digest()

function read(file, version) {
  try {
    const buf = fs.readFileSync(file)
    const data = buf.subarray(32)
    if (digest(version, data).equals(buf.subarray(0, 32))) return deserialize(data)
  } catch (error) {
    if (error.code && error.code !== 'ENOENT') throw error
  }
  return null
}

function publish(file, tmp, version, lists) {
  const data = serialize(lists)
  const fd = fs.openSync(tmp, 'wx', 0o600)
  try {
    fs.writeFileSync(fd, digest(version, data))
    fs.writeFileSync(fd, data)
    fs.fsyncSync(fd)
  } finally {
    fs.closeSync(fd)
  }
  fs.renameSync(tmp, file)
  fsyncDir(path.dirname(file))
}

// 一个私有缓存目录配一个 JSONL 库。只读当前默认视图，不接受 includeSealed。
export function openIndex(dataDir, cacheDir, { onFallback = () => {} } = {}) {
  const dir = path.resolve(dataDir)
  const file = path.resolve(cacheDir, 'postings.bin')
  const tmp = file + '.partial'
  const stamp = () => JSON.stringify([1, process.versions.unicode, sourceVersions(dir, sources)])
  let cached

  function snapshot(version) {
    if (cached?.version === version && cached.file === fileVersion(file) && !fs.existsSync(tmp)) return cached
    cached = null
    return withFileLock(file + '.lock', () => {
      // 只有持锁者能写或清理半成品。即便正式文件还在，也要核对原文版本。
      fs.rmSync(tmp, { force: true })
      // 浅拷贝脱离核心 WeakMap 里的整张身份表，不向调用者暴露缓存对象。
      const rows = loadAll(dir).map(row => ({ ...row }))
      let lists = read(file, version)
      if (!lists) {
        lists = build(rows)
        if (stamp() !== version) throw memoryChanged()
        publish(file, tmp, version, lists)
      }
      return { rows, lists, version, file: fileVersion(file) }
    }, { timeoutMs: 250 })
  }

  function current(fn) {
    return withConsistentRead(dir, () => {
      const version = stamp()
      const view = snapshot(version)
      const result = fn(view)
      if (stamp() !== version) throw memoryChanged()
      cached = view
      return result
    }, { strictEvidence: true })
  }

  function sync() {
    current(() => {})
  }

  function add(input) {
    const row = addExperience(dir, input)
    // 原文已经写成。索引失败不能让宿主误以为需要重写一次。
    try { sync() } catch { cached = null; onFallback() }
    return row
  }

  function search(query, limit = 5) {
    if (typeof query !== 'string' || !query.trim()) throw new TypeError('需要非空问句')
    if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('limit 必须是非负整数')
    const { q, options } = plan(query, limit)
    try {
      return current(view => {
        const rows = dropMarked(candidates(view, q, options))
        return structuredClone(internals.literalRank(rows, q, options))
      })
    } catch {
      cached = null
      onFallback()
      // 绝不拿上一次的结果兜底。原文或封存日志读不出来，让核心报错。
      return recall(dir, q, options)
    }
  }

  return { add, sync, search }
}
