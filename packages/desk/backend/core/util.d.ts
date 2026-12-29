export function sha256(s: string | Uint8Array): string
export function isPlainObject(v: unknown): v is Record<string, unknown>
export function isInt(v: unknown): v is number
/** 对象键排序。顶层 undefined 等没有序列化结果，循环引用或 BigInt 会抛错。 */
export function stableStringify(v: object | string | number | boolean | null): string
export function stableStringify(v: unknown): string | undefined
export function argsHash(kind: string, args: object): string
export function newItemId(): string
export const ITEM_ID_RE: RegExp
export const OPERATION_ID_RE: RegExp
export const MAX_TITLE: 200
export const MAX_TEXT_BYTES: 16384
export const MAX_VERSIONS: 1000
export function cleanTitle(v: unknown): string | null
export function cleanText(v: unknown): string | null
export function cleanOperationId(v: unknown): string | null
export function cleanItemId(v: unknown): string | null
/** 仅用于 JSON 数据，序列化或解析失败会抛错。 */
export function jsonClone<T>(v: T): T
