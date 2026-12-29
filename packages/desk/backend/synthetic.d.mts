export const SYNTHETIC_MARKERS: readonly ['EMPTY_END', 'TIMEOUT', 'TRUNCATE', 'NO_RESPONSE', 'SEND_FAIL', 'WAIT']
type Call =
  | { action: 'workspace_list'; args: { cursor?: string } }
  | { action: 'workspace_create'; args: { title: string; text: string } }
  | { action: 'workspace_read'; args: { handle: string; revision?: number } }
  | { action: 'workspace_save'; args: { handle: string; text: string } }
  | { action: 'workspace_set_status'; args: { handle: string; status: 'active' | 'paused' | 'done' } }
export type SyntheticResult =
  | { kind: 'empty_end' | 'timeout' | 'truncated' | 'no_response' | 'send_fail' | 'wait' | 'free_text' | 'invalid' }
  | { kind: 'noop'; id: string }
  | ({ kind: 'call'; id: string } & Call)
/** 不合格的操作返回 invalid，普通字符串返回 free_text。 */
export function parseSynthetic(item: unknown): SyntheticResult
export function firstScreen(): string
