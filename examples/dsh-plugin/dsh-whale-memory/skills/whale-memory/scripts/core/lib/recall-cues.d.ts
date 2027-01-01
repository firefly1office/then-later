export const RECALL_CUE_LIMITS: Readonly<{ count: 5; minChars: 2; maxChars: 120 }>
/** 写入校验；空、null、空数组都表示没有线索。 */
export function recallCuesState(value: unknown): { recallCues?: string[] }
/** 安全读取宿主直接写入的 state；不合格的形状当没有，绝不抛错。 */
export function cuesOf(row: unknown): string[]
