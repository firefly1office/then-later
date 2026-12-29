export type UnfinishedChoice = 'done' | 'shelved' | 'reopen'

export const CHOICES: Set<UnfinishedChoice>
export const internals: {
  FILE: string
  decide(dir: string, input: Parameters<typeof decide>[1] & { keys?: Iterable<string> }, opts?: Record<string, unknown>): { row: UnfinishedEvent | null; noop: boolean }
}

export interface UnfinishedEvent {
  id: string
  at: string
  day: string
  choice: UnfinishedChoice
  note: string
}

export interface UnfinishedLatest {
  id: string
  at: string
  day: string
  choice: UnfinishedChoice | ''
  note: string
  history: UnfinishedChoice[]
}

export function eventsFile(memDir: string): string
export function append(memDir: string, opts: { id: string; choice: UnfinishedChoice; note?: string }, lockOpts?: Record<string, unknown>): UnfinishedEvent
/** 记一次选择（重复同一个选择是 noop；没关过的事 reopen 也是 noop） */
export function decide(memDir: string, opts: { id: string; choice: UnfinishedChoice; note?: string }, lockOpts?: Record<string, unknown>):
  | { ok: true; noop: false; id: string; at: string; choice: UnfinishedChoice; note: string }
  | { ok: true; noop: true; choice: UnfinishedChoice }
/** 默认视图（0.43 起）：属于现在封存着的经历的事件不出现；封存日志坏行抛 SEAL_EVENTS_CORRUPT。全量：includeSealed + reason */
export function readAll(memDir: string, opts?: { includeSealed?: boolean; reason?: string }): { rows: UnfinishedEvent[]; bad: number }
/** until：按这一刻（毫秒时间戳）之前（含）的选择重放 */
export function latestByExp(memDir: string, opts?: { until?: number | null; includeSealed?: boolean; reason?: string }): Map<string, UnfinishedLatest>
/** 同 latestByExp，但输入是已经读出的行（不碰文件） */
export function latestRows(rows: UnfinishedEvent[], opts?: { until?: number | null; includeSealed?: boolean }): Map<string, UnfinishedLatest>
/** 一行算不算合格的「没弄完」事件（文件与 SQLite 同一条判据） */
export function isValid(row: unknown): boolean
export function countByExp(memDir: string, opts?: { includeSealed?: boolean; reason?: string }): Map<string, number>

import type { ReadFields } from './read-fields.js'

/** 新写的行用 UnfinishedEvent，读含旧记录的日志用 UnfinishedEventReader。 */
export type ReadUnfinishedEvent = ReadFields<UnfinishedEvent, 'at' | 'day' | 'note'>
export type ReadUnfinishedLatest = ReadFields<UnfinishedLatest, 'at' | 'day'>

export interface UnfinishedEventReader {
  readAll(...args: Parameters<typeof readAll>): { rows: ReadUnfinishedEvent[]; bad: number }
  latestByExp(...args: Parameters<typeof latestByExp>): Map<string, ReadUnfinishedLatest>
  latestRows(rows: ReadUnfinishedEvent[], opts?: Parameters<typeof latestRows>[1]): Map<string, ReadUnfinishedLatest>
}
