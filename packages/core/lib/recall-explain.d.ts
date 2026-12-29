import type { Experience, recall } from './self-experience.js'
/** 只读，不记想起。运行时忽略 mark，拒绝 includeSealed: true。Read-only. Ignores mark and rejects sealed access. */
export type RecallOptions = Omit<NonNullable<Parameters<typeof recall>[2]>, 'includeSealed' | 'reason' | 'mark'> & { includeSealed?: false; mark?: false }
export interface RecallTrace {
  ranker: NonNullable<RecallOptions['ranker']>
  mode: NonNullable<RecallOptions['mode']>
  gate: NonNullable<RecallOptions['gate']>
  visible: number
  counts: { noOverlap: number; belowGate: number; cutByLimit: number }
  nearMisses: { id: string; day: string; reason: 'below-cover' | 'below-overlap' | 'cut-by-limit' | 'hybrid-rejected'; cover: number; matched: string[]; required: number; score: number }[]
}
export function explainRecall(dir: string, query: string, opts?: RecallOptions & { maxNearMisses?: number }): { hits: Experience[]; trace: RecallTrace }

import type { ReadExperience } from './self-experience.js'
import type { ReadFields } from './read-fields.js'
export type ReadRecallTrace = Omit<RecallTrace, 'nearMisses'> & {
  nearMisses: Array<ReadFields<RecallTrace['nearMisses'][number], 'day'>>
}
export type ReadRecallExplanation = { hits: ReadExperience[]; trace: ReadRecallTrace }
