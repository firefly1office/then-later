import type { AsOf } from './self-experience.js'

export interface RecapItem {
  id: string
  day: string
  text: string
  hasQuote?: boolean
  /** 宿主标了是对方说的；没标的没有这一项 */
  speaker?: 'user'
  /** 补记的旧事：事情是哪天的。跟记下那天是同一天就没有这一项 */
  happened?: string
}

export interface Recap {
  from: string
  to: string
  days: number
  written: Array<RecapItem & { kind: string; feeling: string[]; refs: string[] }>
  revised: Array<RecapItem & { thought: string; feeling: string[]; at: string; laterDay: string }>
  feelingShifts: Array<RecapItem & { then: string[]; now: string[]; laterDay: string }>
  /** laterNotes：后来写过的几句，连同结掉时的备注，不限这几天，没有就没有这一项 */
  settled: Array<RecapItem & { unfinished: string; choice: 'done' | 'shelved'; stateDay: string; laterNotes?: string[] }>
  reopened: Array<RecapItem & { unfinished: string; choice: 'reopen'; stateDay: string }>
  /** 最新的五件 */
  /** laterNotes：这件事后来的想法，不限这几天，没有就没有这一项 */
  /** refsUpdated：它引用的哪几件在这条写下之后又添了后记，没有就没有这一项 */
  stillOpen: Array<RecapItem & { unfinished: string; laterNotes?: string[]; refsUpdated?: Array<{ id: string; count: number; latest: string; through?: string[] }> }>
  /** 没列进 stillOpen 的还有几件；都列出来了就没有这一项 */
  stillOpenMore?: number
}

/** 只整理事实，不调模型、不下结论；她封存了的不列 */
export function recap(dir: string, opts?: { days?: number; asOf?: AsOf; now?: Date }): Recap
export function renderRecap(recap: Recap, opts?: { lang?: 'zh' | 'en' }): string
