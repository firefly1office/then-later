import type { AsOf, Experience } from './self-experience.js'
export interface LocalRecallResult {
  status: 'related' | 'unmatched'
  /** speaker：递的这段原文是对方说的，里面的「我」是对方。没有这个键就不是，或者没标过 */
  items: Array<{ id: string; method: 'verified' | 'local-model'; speaker?: 'user'; passages: Array<{ source: string; text: string }> }>
}
export function recallLocal(dir: string | (() => Experience[]), query: string, options: {
  port: number; model?: string; context?: string; asOf?: AsOf; limit?: number; review?: 'grounded' | 'contrast' | 'premise' | 'event'; deep?: boolean
}): Promise<LocalRecallResult>
