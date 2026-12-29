export interface LinkEvent {
  from: string
  to: string
  at: string
  day: string
  reason: string
}

export function eventsFile(memDir: string): string
/** 默认视图（0.43 起）：两端有一端现在封存着，这条联想不出现；封存日志坏行抛 SEAL_EVENTS_CORRUPT。全量：includeSealed + reason */
export function readAll(memDir: string, opts?: { includeSealed?: boolean; reason?: string }): { rows: LinkEvent[]; bad: number }
/** 同一对（不分方向）只连一次；重复是 noop。自己连自己会抛错 */
export function link(memDir: string, opts: { from: string; to: string; reason: string }, lockOpts?: Record<string, unknown>):
  | { ok: true; noop: false; from: string; to: string; at: string }
  | { ok: true; noop: true }
/** 每条经历连着哪些（两头都有）；until 用于翻回那天 */
export function linksByExp(memDir: string, opts?: { until?: number | null; includeSealed?: boolean; reason?: string }): Map<string, Array<{ other: string; reason: string; at: string; day: string }>>
/** 同 linksByExp，但输入是已经读出的行（不碰文件） */
export function linksRows(rows: LinkEvent[], opts?: { until?: number | null; includeSealed?: boolean }): Map<string, Array<{ other: string; reason: string; at: string; day: string }>>
/** 一行算不算合格的联想事件（文件与 SQLite 同一条判据） */
export function isValid(row: unknown): boolean
export const internals: {
  FILE: string
  link(dir: string, input: Parameters<typeof link>[1] & { fromKeys?: Iterable<string>; toKeys?: Iterable<string> }, opts?: Record<string, unknown>): { row: LinkEvent | null; noop: boolean }
}

import type { ReadFields } from './read-fields.js'

/** 新写的行用 LinkEvent，读含旧记录的日志用 LinkEventReader。 */
export type ReadLinkEvent = ReadFields<LinkEvent, 'at' | 'day'>
export type ReadLink = Omit<ReadLinkEvent, 'from' | 'to'> & { other: string }

export interface LinkEventReader {
  readAll(...args: Parameters<typeof readAll>): { rows: ReadLinkEvent[]; bad: number }
  linksByExp(...args: Parameters<typeof linksByExp>): Map<string, ReadLink[]>
  linksRows(rows: ReadLinkEvent[], opts?: Parameters<typeof linksRows>[1]): Map<string, ReadLink[]>
}
