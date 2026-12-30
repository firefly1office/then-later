import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fsyncDir, internals as lock } from './file-lock.js'

// 追加一行：末尾没换行先补一个（和各事件模块的写法一致）
export function appendLine(file, value) {
  appendText(file, JSON.stringify(value) + '\n', false)
}

// Windows 的追加句柄不能截断。重新打开时核对文件身份，路径换过就不动。
function restoreTail(file, fd, size, bytes) {
  const original = fs.fstatSync(fd, { bigint: true })
  const n = Number(original.size) - size
  if (n === 0) return true
  if (n < 0 || n > bytes.length) return false
  const target = fs.openSync(file, 'r+')
  try {
    const st = fs.fstatSync(target, { bigint: true })
    if (st.dev !== original.dev || st.ino !== original.ino || st.size !== original.size) return false
    const tail = Buffer.alloc(n)
    if (fs.readSync(target, tail, 0, n, size) !== n || !tail.equals(bytes.subarray(0, n))) return false
    if (fs.fstatSync(target).size !== size + n) return false
    fs.ftruncateSync(target, size)
    return true
  } finally { fs.closeSync(target) }
}

// 持锁核对本次增长，连补的换行一起比。同步失败不走这里。
function writeTail(file, fd, size, bytes) {
  try {
    fs.writeFileSync(fd, bytes)
  } catch (cause) {
    let restored = false
    try { restored = restoreTail(file, fd, size, bytes) } catch { /* 读不全或截不动时留下现场 */ }
    const name = path.basename(file)
    const message = restored
      ? name + ' 追加失败，已保留原内容。检查剩余空间和权限后重试。（Append failed. Original content kept. Check space and permissions, then retry.）'
      : name + ' 从字节偏移 ' + size + ' 起可能有残片，前面的内容保留。请停写，另存原件，核对备份后修复再试。' +
        '（Possible fragment at byte offset ' + size + '. Earlier data kept. Stop writes, save a copy and check backups before repair and retry.）'
    throw Object.assign(new Error(message, { cause }), { code: cause.code, publicMessage: true, appendRestored: restored })
  }
}

export function appendText(file, text, sync, fd = fs.openSync(file, 'a+'), temporary = false) {
  try {
    const size = fs.fstatSync(fd).size
    let separator = ''
    if (size) {
      const last = Buffer.alloc(1)
      fs.readSync(fd, last, 0, 1, size - 1)
      if (last[0] !== 10) separator = '\n'
    }
    writeTail(file, fd, size, Buffer.from(separator + text))
    if (sync) {
      try { fs.fsyncSync(fd) } catch (cause) {
        throw Object.assign(new Error('同步失败。（Sync failed.）', { cause }), { code: cause.code, syncFailed: true })
      }
      if (!size && !temporary) fsyncDir(path.dirname(file))
    }
  } finally {
    fs.closeSync(fd)
  }
}

// 调用方持有日志锁。封存和墓碑优先换名，不能替换链接或破坏硬链接关系。
function replaceLog(file, text) {
  const st = fs.lstatSync(file, { throwIfNoEntry: false })
  if (st && (st.isSymbolicLink() || st.nlink > 1)) return false
  const tmp = file + '.tmp-' + process.pid + '-' + randomUUID()
  if (st) fs.copyFileSync(file, tmp, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
  const fd = st ? undefined : fs.openSync(tmp, 'ax+')
  let installed = false
  try {
    appendText(tmp, text, true, fd, true)
    if (lock.renameWithRetry(tmp, file, { allowBusy: true })) {
      installed = true
      fsyncDir(path.dirname(file))
      return true
    }
  } finally {
    if (!installed) {
      try { fs.unlinkSync(tmp) } catch {
        console.warn('临时日志未清理，核对后再删。Check the temporary log before deleting:', path.resolve(tmp))
      }
    }
  }
  return false
}

const writeFailed = (cause) => Object.assign(new Error('日志未能写完，检查可用空间和写权限，核对末行后重试。（Log write failed. Check disk space, permissions and the last line before retrying.）', { cause }), { code: cause.code })

export function appendLog(file, text, { atomic = false } = {}) {
  try {
    if (atomic && replaceLog(file, text)) return
    appendText(file, text, true)
  } catch (cause) {
    if (cause.appendRestored !== undefined) throw cause
    throw writeFailed(cause)
  }
}

/**
 * 这一行已经在了、不用再写，也要等它落盘才算数：上一次可能写进去了、同步却报了错，重试不能白白说成功。
 * 刚在里面读到过这一行才调它，所以文件不在了也是出错（被别的程序挪走了）。
 */
export function syncLog(file) {
  try {
    const fd = fs.openSync(file, 'r+')
    try { fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
    fsyncDir(path.dirname(file))
  } catch (cause) { throw writeFailed(cause) }
}
