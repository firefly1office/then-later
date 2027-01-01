import type { RankedGroup, passagesOf } from './search-core.js'

export interface QuietLineOptions {
  query: ArrayLike<number>
  of(id: string, text: string): ArrayLike<number> | undefined
  calm: readonly (ArrayLike<number> | null)[]
  embedKind?: string
  prefixes?: { query: string; text: string }
  passagesOf?: typeof passagesOf
}

/** 实验层：按当前可见组计算原文和线索各自的门槛；闲话没齐返回 null。 */
export function quietLine(groups: RankedGroup[], options: QuietLineOptions, language?: 'zh' | 'en'): { own: number; cue: number } | null
export const QUIET_LINE_CACHE_LIMIT: 20000
export const quietLineInternals: { clear(): void; readonly size: number }
