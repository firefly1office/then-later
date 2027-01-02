import type { AsOf } from './self-experience.js'

export interface DetailEvidence {
  field: 'then.text' | 'then.scene' | 'then.thought' | 'then.quote' | 'then.quote.source' | 'then.feeling' | 'later.thought' | 'later.feeling'
  at: string
  /** at 是世界时；这是写下那天，跟别处说的是同一天。认不出时间就没有这一项 */
  day?: string
  text: string
  source?: string
  /** 原话太长只摘了一段；全文按编号读。 */
  truncated?: true
}
export interface DetailResult {
  status: 'supported' | 'related' | 'ambiguous' | 'unmatched'
  value: string | null
  attribute: 'color' | 'price' | 'brand' | 'detail' | null
  /** happened：补记的旧事，事情是哪天的。speaker：宿主标了是对方说的才有。refsUpdated：它引用的哪几件后来又添了后记 */
  candidates: Array<{ id: string; day: string; happened?: string; speaker?: 'user'; refsUpdated?: Array<{ id: string; count: number; latest: string; through?: string[] }>; match: 'phrase' | 'terms'; evidence: DetailEvidence[] }>
}
export function recallDetail(dir: string, query: string, opts?: { asOf?: AsOf; context?: string | null }): DetailResult

import type { ReadFields } from './read-fields.js'
export type ReadDetailEvidence = ReadFields<DetailEvidence, 'at'>
export type ReadDetailResult = Omit<DetailResult, 'candidates'> & {
  candidates: Array<ReadFields<Omit<DetailResult['candidates'][number], 'evidence'>, 'day'> & { evidence: ReadDetailEvidence[] }>
}
