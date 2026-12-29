type LockOptions = { timeoutMs?: number; staleMs?: number; pollMs?: number }
type Sync<T> = T extends PromiseLike<unknown> ? never : T
export const WRITE_LOCK: '.write.lock'
export function outerWriteLockPath(dir: string): string
/** 几把锁都只管回调同步跑完的那一段。回调里别等异步的活，也别返回 Promise：一返回，锁就放开了。 */
export function withOuterWriteLock<T>(dir: string, fn: () => Sync<T>, opts?: LockOptions): T
export function withWriteLock<T, M = never, I = never>(dir: string, fn: () => Sync<T>, opts?: LockOptions & { create?: boolean; missing?: () => M; interrupted?: (message: string) => I }): T | M | I
/** @deprecated 回调返回 Promise 时，锁当场就放开了，后面那段没人守着。换成同步的回调。 */
export function withFileLock<T extends PromiseLike<unknown>>(lockPath: string, fn: () => T, opts?: LockOptions): T
export function withFileLock<T>(lockPath: string, fn: () => T, opts?: LockOptions): T

/** 原子写文件（临时文件 + fsync + rename）：写成功返回目标路径，失败抛错且不留临时文件 */
export function writeFileAtomic(file: string, data: string | Uint8Array): string

/** 把目录项落到盘上（改名、建文件之后用）。Windows 上做不到，静默跳过；不抛错 */
export function fsyncDir(dir: string): void

/** 等锁超时抛出的消息原文（库把异常吞成 { ok:false, error } 时，上层只剩这句话可比） */
export const LOCKED_MESSAGE: string

/** 是不是「等锁超时」：Error（看 code === 'LOCK_TIMEOUT' 或消息），或者那句消息字符串 */
export function isLockTimeout(value: unknown): boolean

/** 进程级：withWriteLock 不传 timeoutMs 时等多久（默认 30000）。传 undefined / null 恢复默认；返回之前的值 */
export function setWriteLockTimeout(ms?: number | null): number
export const internals: {
  otherWriterActive(dir: string): boolean
  renameWithRetry(from: string, to: string, opts?: { allowBusy?: boolean }): boolean
  sleep(ms: number): void }
