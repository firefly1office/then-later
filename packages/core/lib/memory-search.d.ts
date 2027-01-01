import type { SearchRowsResult, SearchField } from './search-core.js'
import type { SlotCoordinate, SlotEvent, SlotVerdict } from './evidence-policy.js'
import type { PersonId } from './self-experience.js'

export type SearchErrorCode =
  | 'SEARCH_ARG_INVALID'
  | 'SEARCH_BACKEND_UNSUPPORTED'
  | 'SEARCH_ALLOWS_INVALID'
  | 'SEARCH_STORE_UNREADABLE'
  | 'SEARCH_STORE_BUSY'
  | 'SEARCH_EMBED_FAILED'
  | 'SEARCH_INTERNAL'

/** 交给宿主 allows 的那一份：每行一份全新的拷贝，整份深冻结。 */
export interface SearchAllowsRow {
  readonly id: string
  readonly source?: unknown
  readonly chatKey?: string | null
  readonly at?: unknown
  readonly day?: unknown
  readonly kind?: unknown
  readonly state?: unknown
}

export interface SearchMemoryOptions {
  /** 必填。宿主的可见性判断：必须同步返回严格的 true 或 false。只有一段对话的宿主传 () => true。 */
  allows: (row: SearchAllowsRow) => boolean
  /**
   * 只查跟这个人的，看宿主写在 state.personId 里的编号；给一列就要他们都在场。只管挑，不管能不能看：
   * 引用了别人那件的回想照样在里面，正文里可能提到别人。不能让这个人看到的，用 allows 挡。
   * 空的、null、一列里夹着空的，都报 SEARCH_ARG_INVALID。
   */
  personId?: PersonId
  /** 1–20，默认 10 */
  limit?: number
  /** ≥ 2000 的整数，或 null（不限）；默认中文 16000、英文 32000 */
  maxChars?: number | null
  /** YYYY-MM-DD（本机时区当天结束），或带时区的完整时间；null 当没传 */
  asOf?: string | null
  lang?: 'zh' | 'en'
  /**
   * 问句的向量，跟 embedKind 一起给：先后就按字面、意思各一半排，结果多一个 vectors 说用没用上。
   * 库里那一头要先用 refreshVectors 算好，差一段，这一次就照字面排。
   */
  vector?: ArrayLike<number>
  /** 算 vector 的模型的名字，跟 refreshVectors 用同一个 */
  embedKind?: string
  /**
   * true：limit 数的是出处，不是条数，默认 false。只引用了一条记录的，跟它同一个出处，
   * 一路往回追，追到引用两条以上的、或者标了 episode 的为止。同一出处的几条共用一个 rank，
   * 空出来的名次让给别的出处。字数够时原来在名次里的照旧都在，每个出处再带上搜得到的里头时间最晚的一条，所以交回的组可能比 limit 多。
   */
  limitByOrigin?: boolean
  /** 只取已交付主记录的直接出处。额外 128–8000 码点，省略则关闭。 */
  basisChars?: number
  /** 仅供受信宿主，要求 asOf 是带时区的完整时点。事件 source 必须是本次可见的原记录 ID。 */
  current?: SlotCoordinate & {
    events: readonly SlotEvent[]
    coverage: 'complete' | 'partial'
    chatKey?: string | null
    validAt?: string
    maxChars: number
  }
}

export type CurrentEvidence =
  | { status: 'unknown'; reason: 'budget'; evidence: [] }
  | (SlotVerdict & { sources?: Array<{ id: string; when: string | null; speaker: 'user' | null } &
      ({ inText: true } | { inBasis: true } | { fields: SearchField[] })> })

export type DirectBasis =
  | { scope: 'direct'; delivery: 'partial'; reason: 'budget' | 'anchor' | 'unavailable'; newer?: true }
  | { scope: 'direct'; delivery: 'complete'
      edges: Array<{ from: string; to: string; newerNotes: number }>
      sources: Array<{ id: string; when: string | null; speaker: 'user' | null } &
        ({ inText: true } | { fields: SearchField[] })> }

export const SEARCH_ERROR_MESSAGES: Readonly<Record<SearchErrorCode, string>>
export function searchError(code: SearchErrorCode): Error & { code: SearchErrorCode }

/** 要算向量的字：现在没封存、没撤回、出处也看得见的每一条，一段一个。哪个会话的都在里面。 */
export function searchablePassages(dir: string): Array<{ id: string; text: string }>
export function queryVector(value: unknown): Float32Array | null
export function meaningForQuery(dir: string, query: string, args: { vector: ArrayLike<number>; embedKind: string }): import('./search-core.js').SearchMeaning

/** 实验层：随时可能改名、改参数。出错时抛带 code（SearchErrorCode）的 Error。 */
export function searchMemory(dir: string, query: string, options: SearchMemoryOptions): SearchRowsResult & {
  storage?: { backend: 'file'; relation: 'equal' | 'store-prefix' | 'differs' }
  basis?: DirectBasis
  current?: CurrentEvidence
}
