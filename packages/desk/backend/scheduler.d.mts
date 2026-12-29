import type { Scheduler as RootScheduler } from '../index.js'
import type { SlotState } from './contracts.mjs'

export interface SchedulerEvent { slotId: string; state: SlotState; reason: string | null; at: number }
export type SchedulerOptions = ConstructorParameters<typeof RootScheduler>[0] & {
  now?: () => number
  mono?: () => number
  graceMs?: number
  maxWindowMs?: number
  onEvent?: (event: SchedulerEvent) => void
  expectedToolsDigest?: string | null
  expectedEntryDigest?: string | null
  expectedEnvironment?: string | null
}
export interface Slot {
  id: string
  scope: string
  grant_ref: string | null
  generation: string
  seq: number
  starts: number
  ends: number
  state: SlotState
  reason: string | null
  created_at: number
  updated_at: number
  offered_at: number | null
  entered_at: number | null
  closed_at: number | null
  run_id: string | null
  entry_nonce: string | null
  subject: string | null
  turn_id: string | null
  start_claimed_at: number | null
  deadline: number | null
  supersedes: string | null
  resolution: string | null
}
type Base = InstanceType<typeof RootScheduler>
export interface Scheduler extends Pick<Base, 'schedule' | 'revise' | 'stop' | 'offer' | 'enter' | 'claimRun' |
  'finish' | 'resolve' | 'decline' | 'scopeBlocked' | 'guard' | 'tick' | 'close'> {
  dir: string
  closed: boolean
  now(): number
  mono(): number
  graceMs: number
  maxWindowMs: number
  get(slotRef: string): Slot | null
  list(scope?: string | null): Slot[]
  events(slotRef?: string | null): Array<Omit<SchedulerEvent, 'slotId'> & { n: number; slot_id: string }>
}
/** dir 要用绝对路径，缺目录或授权组件抛 TypeError。写者占用时抛 DESK_BUSY。
 * 默认用 Date.now 和 performance.now，宽限 2000 毫秒，窗口最长一小时。finish 默认 closed，原因默认 null。 */
export const Scheduler: new (options: SchedulerOptions) => Scheduler
export function createScheduler(options: SchedulerOptions): Scheduler
