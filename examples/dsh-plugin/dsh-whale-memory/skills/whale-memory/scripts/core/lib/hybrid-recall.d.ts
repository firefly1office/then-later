// 混合检索（阶段 2）的类型声明。只有 recall({ ranker: 'hybrid' }) 会用到这些函数，
// 单独 import 也可以：它们都是纯函数，不读写磁盘。
import type { Experience } from './self-experience.js'

/** 同义词表：[a, b]，两个方向都试 */
export const SYNONYMS: Array<[string, string]>

/** 混合检索的覆盖率门槛（字面检索是 MIN_COVER=0.7） */
export const HYBRID_MIN_COVER: number
export const SEMANTIC_MIN: number
export const SEMANTIC_MARGIN: number

/** 查询 → 同义替换的变体，原句永远在第一个 */
export function variantsOf(query: string): string[]

/** 索引用的词：拉丁整词 + 中文 2–3 字滑窗 */
export function tokensOf(text: string): string[]

export interface HybridIndex {
  docs: Array<{ tf: Map<string, number>; len: number }>
  df: Map<string, number>
  n: number
  avgdl: number
}

export function buildIndex(texts: string[]): HybridIndex
export function idfOf(index: HybridIndex, token: string): number
export function bm25Scores(index: HybridIndex, tokens: string[]): number[]
/** 输入应来自默认视图；带 sealed 标记的 id 不会出现在结果里（includeSealed: true 时不挡） */
export function topicFocus(rows: Experience[], query: string, context?: string, index?: HybridIndex, opts?: { includeSealed?: boolean }): Set<string> | null

export interface HybridEvidence {
  field: 'then' | 'quote' | 'later'
  source: string
  text: string
}

export interface HybridAudit {
  bm25Ids: string[]
  acceptedIds: string[]
  candidates: Array<{ id: string; decision: 'accepted' | 'rejected'; reason: string }>
}

/** 排序用的最小输入。指定行类型时保留自定义字段。 */
export interface HybridRow {
  id: string
  then: { text: string }
  later?: import('./self-experience.js').ReadLaterEntry[]
}

export type HybridHit<Row extends HybridRow> = Omit<Row, 'matchedIn' | 'matchedLater' | 'hybridScore' | 'hybridCover'> & {
  matchedIn: HybridEvidence['field'][]
  matchedLater: import('./self-experience.js').ReadLaterEntry[]
  hybridScore: number
  hybridCover: number
  hybridMatch?: 'passage' | 'verified' | 'semantic'
  hybridEvidence?: HybridEvidence
}

type HybridId<Row> = Row extends HybridRow ? Row['id'] : string
type RowAudit<Row> = {
  bm25Ids: HybridId<Row>[]
  acceptedIds: HybridId<Row>[]
  candidates: Array<Omit<HybridAudit['candidates'][number], 'id'> & { id: HybridId<Row> }>
}

/** limit 默认 3，minCover 默认 0.65，默认关闭核对和段落补查。 */
export type HybridOptions<Row> = {
  rows: Row[]
  query: string
  context?: string
  limit?: number
  minCover?: number
  verified?: boolean
  passageFallback?: boolean
  embed?: (text: string) => ArrayLike<number>
  semanticMin?: number
  semanticMargin?: number
  onSemantic?: (scores: Array<{ id: HybridId<Row>; sim: number; self: number; text: string; thenText?: string }>) => void
  onAudit?: (audit: unknown extends Row ? HybridAudit : RowAudit<Row>) => void
  /** 输入应来自默认视图；带 sealed 标记的行和指向它们的引用默认丢掉，true 时不丢 */
  includeSealed?: boolean
}

/** 旧签名允许 unknown[]。显式传 hybridRank<typeof rows[number]> 可检查行并保留输入字段。 */
export function hybridRank<Row extends HybridRow = never>(opts: [Row] extends [never] ? never : HybridOptions<Row>): HybridHit<Row>[]
export function hybridRank(opts: HybridOptions<unknown>): Array<Experience & { hybridScore: number; hybridCover: number; hybridMatch?: 'passage' | 'verified' | 'semantic'; hybridEvidence?: HybridEvidence }>
