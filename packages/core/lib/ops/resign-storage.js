// 无损重签：复制、恢复过的 memory.sqlite 文件身份变了，读的时候报 STORAGE_STALE。库里和 JSONL 逐行一致，
// 就只更新库里登记的文件身份（sources），记录和事件一个字节不改，不用重新迁移。
// 实现在包里（then-later/ops/resign-storage）；仓库里的 tools/resign-storage.mjs 是薄包装。
// 用法：then-later resign-storage <记忆目录> [--write]
//       node tools/resign-storage.mjs <记忆目录> [--write]
//   - 先停掉所有在用这个目录的程序
//   - 不加 --write 只核对，加了才重签；对不上就拒绝，库保持原样
//   - 核对用拷到临时目录里的那一份库，这个目录里一个文件都不多
//   - 备份包不签：改了里面的库，就和清单对不上，再也导不进去。先导入到新目录，再对新目录重签
// 退出码：0 一致（加了 --write 就是已经重签好）；1 没做成，原因写 stderr；2 用法不对，什么都没做
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cliLang, cliMessage } from '../cli-language.js'
import { languageArgs } from './language.js'
import { parseFlags } from './flags.js'
import { cleanStaleCopies } from './temp-copies.js'
import { packageAround } from '../archive.js'
import { openDatabase, requireSqlite, readSnapshot, writeSources, sourceVersions, compareStorage, DB_FILE } from '../sqlite-store.js'
import { withWriteLock } from '../file-lock.js'

// 备份包里的库不能签：改一个字节，整包就和清单对不上。库是链接、指到包里去的也一样。
function refusePackage(dir) {
  const file = path.join(dir, DB_FILE)
  if (!fs.existsSync(file)) return
  const pack = packageAround(dir) || packageAround(path.dirname(fs.realpathSync(file)))
  if (!pack) return
  throw Object.assign(new Error('这个库在备份包里（' + pack.root + '），没有重签，一个字节都没动：改了它，就和包的清单对不上，这份备份再也导不进去。'
    + '先把包导进一个新目录：then-later import --data <新的数据根目录> --from "' + pack.root + '"；再对新目录重签：then-later resign-storage <新的数据根目录>/plugin-data/biomimetic-memory --write。'
    + '要是这就是你正在用的记忆目录，只是以前把整个备份包拷了进来，就把里面的 ' + pack.manifestName + ' 挪到别处，再跑一次。'
    + '（This database is inside a backup package; nothing was changed. Re-signing would alter it, and the package could never be imported again. Import the package into a new data root first: then-later import --data <new-data-root> --from "' + pack.root + '". Then re-sign the new directory: then-later resign-storage <new-data-root>/plugin-data/biomimetic-memory --write. If this is the memory directory you are using and a whole package was once copied into it, move its ' + pack.manifestName + ' elsewhere and run this again.）'),
  { code: 'RESIGN_IN_PACKAGE' })
}

// 核对用拷出来的那一份：WAL 模式的库就算只读，一打开旁边也会多出 -shm、-wal。拷的时候库变了就重拷。
function withCopy(dir, fn) {
  const file = path.join(dir, DB_FILE)
  if (!fs.existsSync(file)) throw Object.assign(new Error('没有 memory.sqlite，不能重签（no memory.sqlite in this directory）'), { invalidDir: true })
  // 库是链接时，旁文件在链接旁边还是在真文件旁边，各系统不一样：哪边有用哪边的
  const real = fs.realpathSync(file)
  const from = (tail) => fs.existsSync(file + tail) ? file + tail : real + tail
  const tails = ['', '-wal', '-journal']
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'then-later-resign-storage-'))
  try {
    const states = () => tails.map((tail) => {
      const st = fs.statSync(from(tail), { bigint: true, throwIfNoEntry: false })
      return st ? [st.ino, st.size, st.mtimeNs].join(':') : ''
    }).join(' ')
    for (let i = 0; ; i += 1) {
      const before = states()
      for (const tail of tails) {
        fs.rmSync(path.join(tmp, DB_FILE + tail), { force: true })
        if (fs.existsSync(from(tail))) fs.copyFileSync(from(tail), path.join(tmp, DB_FILE + tail))
      }
      if (states() === before) break
      if (i === 2) throw new Error('库一直在变：先停掉所有在用这个目录的程序，再试（the database keeps changing: stop every program that uses this directory first）')
    }
    const db = openDatabase(tmp, { readOnly: true })
    try { return fn(db) } finally { try { db.close() } catch { } }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

// 副本是一整份库，里面有全部正文，撤回也碰不到它：重签成功、新库核过能打开，就删掉；没做成才留着，并说清楚在哪。
function keptCopy(backup) {
  const name = path.basename(backup)
  return '重签前的库副本留在记忆目录里：' + name + '（里面有完整正文，撤回管不到它；查清楚以后手动删掉）。（a copy of the database holding full text was kept: ' + name + '）'
}

export async function resignStorage(dir, { write = false } = {}) {
  cleanStaleCopies(dir, path.join(dir, DB_FILE))
  requireSqlite()
  refusePackage(dir)
  withCopy(dir, (db) => compareStorage(db, dir))
  if (!write) return { ok: true, write: false }
  const db = openDatabase(dir, { readOnly: true })
  const backup = path.join(dir, '.' + DB_FILE + '.resign-backup-' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + process.pid)
  try {
    try {
      // 先打一份一致的数据库备份，再只更新 sources；记录和事件一个字节不改。
      db.prepare('VACUUM INTO ?').run(backup)
    } finally {
      try { db.close() } catch { }
    }
    return withWriteLock(dir, () => {
      const target = openDatabase(dir, { readOnly: false })
      try {
        target.exec('BEGIN IMMEDIATE')
        try {
          // 上面核过以后，到拿住锁为止，中间也不能放过变化：在写事务里再逐行核一次。
          compareStorage(target, dir, '（重签前复核）')
          writeSources(target, sourceVersions(dir))
          target.exec('COMMIT')
        } catch (error) {
          try { target.exec('ROLLBACK') } catch { }
          throw error
        }
      } finally {
        try { target.close() } catch { }
      }
      // 和正常读取一样重新打开读一遍（含新鲜度），读得通才删副本
      readSnapshot(dir)
      try { fs.rmSync(backup) } catch (error) {
        return { ok: true, write: true, backup, note: '重签成功，但副本没删掉（' + String(error?.code || 'ERROR') + '）。' + keptCopy(backup) }
      }
      return { ok: true, write: true }
    })
  } catch (error) {
    if (fs.existsSync(backup)) error.message = String(error.message) + '；' + keptCopy(backup)
    throw error
  }
}

const USAGE = `用法：then-later resign-storage <记忆目录> [--write]
      在仓库里也可以：node tools/resign-storage.mjs <记忆目录> [--write]
用 sqlite 后端的，搬家、恢复备份以后读库报 STORAGE_STALE 时用它，不必重新迁移。先停掉所有在用这个目录的程序。
<记忆目录> 是你在用的那一份（通常是 <数据根目录>/plugin-data/biomimetic-memory），不是备份包。指到备份包会停下：先 import 到新目录，再对新目录重签。
不加 --write 只核对，什么都不改；库里和 JSONL 逐行一致，加了 --write 才重签。
退出码：0 一致（加了 --write 就是已经重签好）；1 没做成，看报错；2 用法不对，什么都没做。`

const USAGE_EN = `Usage: then-later resign-storage <memory-dir> [--write]
For the sqlite backend: use it when a copied or restored database reports STORAGE_STALE. Stop every program that uses the directory first.
<memory-dir> is the directory in use (usually <data-root>/plugin-data/biomimetic-memory), not a backup package. It stops at a package: import that into a new directory first, then re-sign the new directory.
Without --write it only compares the database with the JSONL files. With --write it re-signs the database if they match row by row.
Exit codes: 0 they match (and with --write, the database is re-signed); 1 not done, see the message; 2 wrong usage, nothing was done.`

async function run(argv) {
  const isFlag = (arg) => arg.startsWith('--') || arg === '-h'
  const lang = cliLang(argv)
  const usage = lang === 'en' ? USAGE_EN : USAGE
  let args, dir
  try {
    argv = languageArgs(argv).args
    const [directory = '', ...more] = argv.filter(arg => !isFlag(arg))
    dir = directory
    args = parseFlags(argv.filter(isFlag), { switches: ['write'] })
    if (!args.help && more.length) throw new Error('One directory only; nothing was done. Quote a path that contains spaces. Extra: ' + more.join(' ') + '（只能给一个目录，什么都没做；路径里有空格的，用引号括起来。多出来的：' + more.join(' ') + '）')
  } catch (error) {
    console.error(cliMessage(error.message, lang))
    return 2
  }
  if (args.help) {
    console.log(usage)
    return 0
  }
  if (!dir.trim()) {
    console.error(usage)
    return 2
  }
  try {
    console.log(JSON.stringify(await resignStorage(dir, { write: Boolean(args.write) })))
    return 0
  } catch (error) {
    if (error.invalidDir || error.code === 'RESIGN_IN_PACKAGE') console.error(cliMessage(error.message, lang))
    else if (lang === 'en' && error.code === 'SQLITE_UNAVAILABLE') console.error('This command needs node:sqlite. Use Node 22.13 or newer with SQLite enabled.')
    else console.error(String(error?.message || error))
    return 1
  }
}

/** 命令行入口：成功打印一行 JSON，没做成把原因写到 stderr；设置 process.exitCode 并返回它。 */
export async function main(argv) {
  process.exitCode = await run(argv)
  return process.exitCode
}
