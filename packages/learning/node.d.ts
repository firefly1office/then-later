import type { Store } from './index.js'

/** One SQLite file; needs Node.js 22.13 or later. Several processes may open it at once. Call close() when done.
 *  一个 SQLite 文件，要 Node.js 22.13 或更新。几个进程可以同时开着。用完调 close() */
export function sqliteStore(file: string): Store & { close(): void }

/** The same value as long as no file in the folder has changed. Looks at names, sizes and times, not at contents.
 *  目录里的文件一个没动，就给同一个值。只看名字、大小和修改时间，不读内容 */
export function folderStamp(dir: string): string | undefined
