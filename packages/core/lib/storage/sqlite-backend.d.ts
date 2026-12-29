import type { BackendIO, StoredEvent } from './backend.js'

/** 单条和按日查询只解析 JSON，不做 all() 的经历结构校验。 */
export interface SqliteRecord { id: string; [key: string]: unknown }
export interface SqliteBackend extends BackendIO {}
export class SqliteBackend {
  /** 当前 Node 缺少 SQLite 支持时立即抛错。连接首次使用时打开。 */
  constructor(dir: string)
  kind: 'sqlite'
  capabilities: { transactions: true; wal: true; engine: 'sqlite' }
  db: object | null
  readonly inTransaction: boolean
  /** 空 id 或重复 id 会拒绝写入。 */
  append<R extends { id: string }>(record: R): Promise<R>
  /** events 默认空。记录或事件写入失败时整组回滚。 */
  appendWithEvents<R extends { id: string }>(record: R, events?: StoredEvent[]): Promise<R>
  byId(id: string): Promise<SqliteRecord | null>
  byDay(day: string): Promise<SqliteRecord[]>
  /** 回调失败时回滚并重新抛出，嵌套调用只回滚内层。 */
  transaction<T>(fn: (backend: this) => T): Promise<Awaited<T>>
  /** 在本事务内关闭连接会拒绝。 */
  close(): Promise<void>
}
