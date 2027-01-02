import type { Layer, LayerOptions } from './memory-layers.js'
export type BatchEmbedder = (texts: string[]) => Promise<number[][]>
export interface DualOptions extends LayerOptions {
  port: number
  model?: string
  embed?: BatchEmbedder
  /** e5 一类模型：问句前接 query，原文前接 text。默认都为空。 */
  prefixes?: { query?: string; text?: string }
  context?: string
  deep?: boolean
}
/**
 * 端口为 0 或 NaN 且无模型时停用。启用须给有效端口和非空模型。signal 中止了，手上的请求就停下；不给也只等 30 秒。
 * 服务回的不是 2xx，抛的错带 status（状态码）和 tooLong（正文里说了字太长）。
 */
export function localEmbedder(port: 0, model?: '' | undefined): undefined
export function localEmbedder(port: number, model?: string): ((texts: string[], signal?: AbortSignal) => Promise<number[][]>) | undefined
export function recallDual(dir: string, query: string, options: DualOptions): Promise<{
  status: 'related' | 'unmatched'
  route?: 'event' | 'fusion'
  /** speaker：递的这段原文是对方说的，里面的「我」是对方。没有这个键就不是，或者没标过 */
  items: Array<{ id: string; layer: Layer; speaker?: 'user'; passages: Array<{ source: string; text: string; at: string }> }>
}>
