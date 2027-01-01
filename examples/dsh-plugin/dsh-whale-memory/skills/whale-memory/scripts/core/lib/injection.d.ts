import type { CueGate, CueTable } from './cue-table.js'
import type { SearchVectorsState } from './search-core.js'

/**
 * 这一轮要不要递记忆。宿主实际递出后调用 confirm()，拿得准的才记为「想起」。
 * related 下可开 unsure，头名只沾边时也递一件，确认只记入 seen['unsure:' + id]，不算想起。
 * 传了 cueTable 且启用 cuePrefilter 时，没有线索的适用问句返回 no-cue，跳过全库检索。
 * 覆盖率过门槛时可加线索提醒，用 cueGate 频控。拿不准时不叠加，也不占次数。
 */
export function surface(memDir: string, options: {
  chatKey: string
  text: string
  history?: readonly (string | { role: string; content: string | readonly { type: 'text'; text: string }[] })[]
  excerptChars?: number
  seen?: Record<string, number>
  now?: number
  mode?: 'strict' | 'loose'
  ranker?: 'literal' | 'hybrid' | 'related'
  unsure?: boolean
  guard?: (ctx: { chatKey: string; text: string }) => boolean
  /** 线索表（buildCueTable 的结果）。不传 = 老路径，零变化 */
  cueTable?: CueTable | null
  /** 频控（createCueGate 的结果）；不传就不限次 */
  cueGate?: CueGate | null
  /** 第几轮（频控用，宿主自己数） */
  turn?: number
  /** 传了线索表还要不要插迟疑提醒 */
  cueHint?: boolean
  /** 默认不跳过全库检索，short 仅对短问句启用，any 对所有问句启用 */
  cuePrefilter?: false | 'short' | 'any'
  /** 覆盖率门槛（默认 CUE_HINT_COVER） */
  cueMinCover?: number
  /** block 里库写的字用中文还是英文，默认 zh */
  lang?: 'zh' | 'en'
  /** 问句向量，与 embedKind 一起给，只许 ranker: 'related'。 */
  vector?: ArrayLike<number>
  embedKind?: string
}): {
  block: string
  id?: string
  also?: string[]
  unsure?: true
  via?: 'words' | 'cue' | 'meaning'
  /** 只在传了 vector 时出现；line 表示闲话向量没齐。 */
  vectors?: SearchVectorsState
  reason: string
  confirm?: () => boolean
  /** 这件是因为碰到她留的哪个词递的（记的时候写了 remindWhen 才会有） */
  remind?: string
  /** 线索表查出来的结果（只在传了 cueTable 时出现） */
  cue?: { cover: number; bestId: string; hint: boolean; hintReason: string; hintKey: string }
}
/** 只回答是/否，不碰磁盘 */
export function shouldInject(options?: { chatKey?: string; text?: string; seen?: Record<string, number>; id?: string; now?: number }): { ok: boolean; reason: string }
export const INJECTION_RULES: string[]