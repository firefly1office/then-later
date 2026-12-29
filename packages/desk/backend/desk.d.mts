import type { privateDesk as openDesk } from '../index.js'
import type { entry } from './entry.mjs'
import type { save } from './core/workspace.js'

type Port = ReturnType<ReturnType<typeof openDesk>['opportunity']>
type Reply<T> = Promise<({ ok: true } & T) | { ok: false; code: string }>
type Write = Awaited<ReturnType<Port['invoke']>>
export interface Opportunity extends Pick<Port, 'prepare' | 'invoke' | 'revoke'> {
  entry: typeof entry
  check(id: string): Reply<{ state: 'confirmed' | 'discarded' | 'staged' | 'absent' }>
  staged(): Reply<{ ids: string[] }>
  inspect(id: string): Reply<{ name: string; content: Record<string, unknown>; stale: boolean }>
  discard(id: string, unstaged?: boolean): Reply<{}>
  confirm(id: string): Promise<Write>
  saveCopy(id: string, title: string, retained?: Omit<Parameters<typeof save>[1], 'operationId'>): Promise<Write>
  reoffer(id: string, name: 'workspace_create' | 'workspace_save', args: object): Promise<Write>
}
/** 缺 authorize 抛 TypeError，缺 epoch 时操作返回 forbidden。暂存回调未确认时返回 commit_unknown。 */
export function privateDesk(options: Parameters<typeof openDesk>[0] & {
  onStaged?: (id: string) => boolean | Promise<boolean>
  fault?: (phase: string) => void
}): { opportunity(ticket: unknown): Opportunity }
