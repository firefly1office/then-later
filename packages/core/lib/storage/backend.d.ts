import type { FileBackend } from './file-backend.js'
import type { SqliteBackend } from './sqlite-backend.js'
import type { ReadExperience } from '../self-experience.js'

/** 后端交回原行，尚未补权重、后记数组或旧格式的 id。 */
export type StoredRecord =
  | (Pick<ReadExperience, 'id' | 'then' | 'at' | 'day' | 'kind'> & {
      weight?: ReadExperience['weight'] | null
      later?: ReadExperience['later'] | null
      text?: string
    })
  | { text: string; id?: string | null; at?: string | null; day?: string | null; then?: null }

export interface EventRows {
  later: import('../later-events.js').ReadLaterEvent
  recall: import('../recall-events.js').ReadRecallEvent
  unfinished: import('../unfinished-events.js').ReadUnfinishedEvent
  seal: import('../seal-events.js').ReadSealEvent
  link: import('../link-events.js').ReadLinkEvent
  chapter: import('../chapter-events.js').ReadChapterEvent
}
export type EventKind = keyof EventRows
export type StoredEvent = { [K in EventKind]: { kind: K; row: EventRows[K] } }[EventKind]

export interface BackendIO {
  dir: string
  file: string
  /** mustExist 默认 false。事件无效或要求存在的经历缺失时拒绝写入。 */
  appendEvent<K extends EventKind, R extends EventRows[K]>(kind: K, row: R, options?: { mustExist?: boolean }): Promise<R>
  /** 遇到坏行则拒绝整次读取。 */
  all(): Promise<StoredRecord[]>
  events<K extends EventKind>(kind: K): Promise<EventRows[K][]>
  count(): Promise<number>
  close(): Promise<void>
}

export type Backend = FileBackend | SqliteBackend
/** 默认 file。缺目录、未知后端或当前 Node 不支持指定后端时 Promise 拒绝。 */
export function openBackend(options: { dir: string; kind?: 'file' }): Promise<FileBackend>
export function openBackend(options: { dir: string; kind: 'sqlite' }): Promise<SqliteBackend>
export function openBackend(options: { dir: string; kind?: Backend['kind'] }): Promise<Backend>
/** 原样返回 all() 的结果，读取错误向上传递。 */
export function dumpRecords<R>(backend: { all(): R[] | Promise<R[]> }): Promise<R[]>
