export const RECALL_CUE_LIMITS: Readonly<{ count: 5; minChars: 2; maxChars: 120 }>
/** 一列线索写成了一个字符串的，拆成一句一句；本来就是一列的，null 换成空串；别的原样交回 */
export function cueList(value: unknown): unknown
/** 写入校验；空、null、空数组都表示没有线索。 */
export function recallCuesState(value: unknown): { recallCues?: string[] }
/** 听见了 text 这句话：交回一个函数，问它某条线索是不是整句都在里头 */
export function hearCues(text: unknown): (cue: string) => boolean
/** 安全读取宿主直接写入的 state；不合格的形状当没有，绝不抛错。 */
export function cuesOf(row: unknown): string[]
