// 要留到下次的两样：SQLite 存账，和「记忆目录变没变」的记号
import { existsSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { check } from './lib/util.js'

/**
 * 一个 SQLite 文件，要 Node.js 22.13 或更新。里面没有原话，也没有账号；有经历的编号、选了哪条、时间和指纹。
 * 几个进程可以同时开着同一个文件。用完调 close()。
 */
export function sqliteStore(file) {
  check(typeof file === 'string' && file.trim() !== '' && !/^file:/i.test(file), 'PATH')
  let sqlite
  try { sqlite = createRequire(import.meta.url)('node:sqlite') } catch { check(false, 'NEEDS_NODE_22') }
  const db = new sqlite.DatabaseSync(file)
  // 先占住再读，两边同时开、同时写也只是等一等
  function atomic(job) {
    db.exec('BEGIN IMMEDIATE')
    try {
      job()
      db.exec('COMMIT')
    } catch (error) {
      try { db.exec('ROLLBACK') } catch { /* 有的错会自己退回去 */ }
      throw error
    }
  }
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA trusted_schema = OFF; PRAGMA secure_delete = ON')
    atomic(() => db.exec('CREATE TABLE IF NOT EXISTS learning_v1 (scope TEXT PRIMARY KEY, revision INTEGER NOT NULL, state TEXT NOT NULL) STRICT'))
    const get = db.prepare('SELECT revision, state FROM learning_v1 WHERE scope = ?')
    const put = db.prepare('INSERT INTO learning_v1 VALUES (?, ?, ?) ON CONFLICT (scope) DO UPDATE SET revision = excluded.revision, state = excluded.state')
    return Object.freeze({
      read(scope) {
        const row = get.get(scope)
        return row ? JSON.parse(row.state) : null
      },
      save: (scope, previous, state) => atomic(() => {
        check((get.get(scope)?.revision ?? 0) === previous, 'WRITE_CONFLICT')
        put.run(scope, state.revision, JSON.stringify(state))
      }),
      close() { db.close() }
    })
  } catch (error) {
    db.close()
    throw error
  }
}

/** 目录里的文件一个没动，就给同一个值。只看名字、大小和修改时间，不读内容。 */
export function folderStamp(dir) {
  try {
    return JSON.stringify(readdirSync(dir, { withFileTypes: true }).filter((x) => x.isFile()).map((x) => {
      const { size, mtimeMs } = statSync(join(dir, x.name))
      return [x.name, size, mtimeMs]
    }).sort())
  } catch {
    // 目录还没有，算一种样子；刚列出来就没了的，说不准，回 undefined 就会重读
    return existsSync(dir) ? undefined : ''
  }
}
