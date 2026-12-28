/** 把一批消息交给模型抽事实；引文对不上原文的条目不采信 */
export function judgeFacts(options: { messages: Array<{ ref?: string; sender?: string; text: string; ts?: number }>; chatCompletion: Function; maxMessages?: number; logger?: { warn?: Function } }): Promise<Array<{ kind: string; value: string; subject: string; quote: string; ts: number; ref: string }>>
/** 引文能不能在这段原文里整句找到；空白、全半角、引号、大小写、末尾停顿不算差别，空引文算找不到 */
export function quoteFoundIn(text: string, quote: string): boolean
export const FACT_KINDS: string[]
