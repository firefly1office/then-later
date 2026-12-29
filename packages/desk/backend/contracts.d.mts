export { sha256, isInt, isPlainObject, stableStringify } from './core/util.js'
type Bytes = string | Uint8Array
export function hmac(key: Bytes, text: Bytes): string
/** 无法序列化为 JSON 时抛错。 */
export function digestJSON(value: unknown): string
export function argsCommitment(key: Bytes, kind: string, args: unknown): string
export const WORK_ACTIONS: readonly ['workspace_list', 'workspace_create', 'workspace_read', 'workspace_save', 'workspace_set_status']
export type WorkAction = typeof WORK_ACTIONS[number]
export const PRIVATE_ONLY_ACTIONS: readonly [...typeof WORK_ACTIONS, 'noop']
export const STATES: readonly [
  'scheduled', 'offered', 'active', 'closing', 'closed', 'cancelled', 'expired',
  'declined', 'not_entered', 'blocked', 'unresolved'
]
export type SlotState = typeof STATES[number]
export const TERMINAL: Set<'closed' | 'cancelled' | 'expired' | 'declined' | 'not_entered' | 'blocked'>
export const SOFT_REASONS: Set<'incoming_letter' | 'busy'>
export const STOP_REASONS: Set<'incoming_letter' | 'busy' | 'revoked' | 'expired' | 'paused' | 'ineligible' |
  'clock' | 'unresolved' | 'process_lost' | 'deadline' | 'security' | 'shutdown' | 'stop'>
export const OUTCOMES: readonly [
  'noop', 'list_only', 'read_not_delivered', 'retrieved', 'historical_read',
  'created', 'continued_existing', 'revised_new', 'status_changed',
  'rejected', 'unchanged', 'commit_unknown', 'turn_failed', 'scheduler_failed',
  'not_entered', 'declined', 'enter_expired', 'unresolved_blocked', 'unhandled_text'
]
/** 多余字段返回 false。 */
export function assertNoExtraKeys(value: unknown, allowed: readonly string[]): boolean
