import type { BackendIO, StoredRecord } from './backend.js'

export interface FileBackend extends BackendIO {}
/** JSONL 后端。读到坏行会拒绝，存在性检查与追加不在同一事务中。 */
export class FileBackend {
  constructor(dir: string)
  kind: 'file'
  capabilities: { transactions: false; wal: false; engine: 'file' }
  /** 原样追加，不校验经历结构。文件写入或序列化失败时拒绝。 */
  append<R extends object>(record: R): Promise<R>
  byId(id: string): Promise<StoredRecord | null>
  byDay(day: string): Promise<StoredRecord[]>
}
