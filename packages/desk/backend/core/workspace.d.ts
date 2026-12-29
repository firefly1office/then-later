import type { workspace } from '../../index.js'

type Item = ReturnType<typeof workspace.list>['items'][number]
type Status = Item['status']
type ReadContext = { readHead: Map<string, { revision: number; version: number }> }
type Edit = { itemId: string; operationId: string; baseVersion: number }
export interface WorkspaceState {
  items: Record<string, {
    seq: number
    title: string
    status: Status
    version: number
    versions: Array<{ revision: number; text: string; operationId: string }>
  }>
  nextSeq: number
  receipts: Record<string, { kind: string; argsHash: string; data: Omit<Item, 'title'> & { unchanged?: boolean } }>
  discarded?: Record<string, unknown>
}
type Shelf = Pick<WorkspaceState, 'items'>
/** 需要已初始化的 items，每件作品至少有一稿，否则可抛 TypeError。 */
export function list(state: Shelf): ReturnType<typeof workspace.list>
/** 默认读取当前稿。读取历史稿会清除当前稿的读取凭证。 */
export function read(state: Shelf, args: { itemId: string; revision?: number }, context: ReadContext): ReturnType<typeof workspace.read>
/** 写入原地更新状态。失败查 response.code，重放时 dirty 为 false。 */
export function create(state: WorkspaceState, args: { operationId: string; title: string; text: string }): ReturnType<typeof workspace.create>
/** 参数无效时可直接返回失败回执。 */
export function save(state: WorkspaceState, args: Edit & { baseRevision: number; text: string }, context: ReadContext): ReturnType<typeof workspace.save>
export function setStatus(state: WorkspaceState, args: Edit & { status: Status }, context: ReadContext): ReturnType<typeof workspace.setStatus>
