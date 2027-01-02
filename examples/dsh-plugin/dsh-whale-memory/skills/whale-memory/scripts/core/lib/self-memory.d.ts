export interface MemoryItem {
  id: string
  at: string
  kind: string
  text: string
  thought: string
  later?: string
  /** Later thoughts in the order written; `renderBlock` shows the latest. 后来的想法，按写下的先后 */
  laterNotes?: string[]
  /** Entries this one cites that gained later notes after it was written. 它引用的哪几件在这条写下之后又添了后记，没有就没有这一项 */
  refsUpdated?: Array<{ id: string; count: number; latest: string; through?: string[] }>
  /** 宿主标了是对方说的；没标的没有这一项 */
  speaker?: 'user'
  /** 补记的旧事：事情是哪天的。跟记下那天是同一天就没有这一项 */
  happened?: string
  /**
   * The same text was written another time, not listed here, and had later thoughts. 同一句另外记过一次，没列出来，它有后来的想法。
   * newer: its latest thought came after (true) or before (false) the latest one of this item; absent when this item has none or the order is unknown.
   * newer：它最近那笔比这条最近那笔晚还是早；这条没有后来的、或者分不出先后的，没有这一项
   */
  sameTextLater?: { id: string; day: string; laterNotes: string[]; newer?: boolean }
  origin: 'own-time' | 'diary'
  author: string
}

export function loadExperiences(dir: string): MemoryItem[]
export function loadDiaries(dir: string): MemoryItem[]
export function recall(dir: string, query: string, opts?: {
  includeDiary?: boolean
  limit?: number
  minOverlap?: number
  minRatio?: number
  mode?: 'strict' | 'loose'
}): MemoryItem[]
export function renderBlock(items: MemoryItem[], opts?: { title?: string; maxChars?: number; lang?: 'zh' | 'en' }): string