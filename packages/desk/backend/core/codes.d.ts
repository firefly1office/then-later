export const CODES: Readonly<{
  forbidden: 'forbidden'
  invalid: 'invalid'
  notFound: 'not_found'
  conflict: 'conflict'
  readRequired: 'read_required'
  inactive: 'inactive'
  operationConflict: 'operation_conflict'
  storageError: 'storage_error'
  commitUnknown: 'commit_unknown'
}>
export type DeskCode = (typeof CODES)[keyof typeof CODES]
export function fail<C extends string>(code: C): { ok: false; code: C }
/** 默认只含 ok。传入的同名字段覆盖默认值。 */
export function ok<T extends object = {}>(fields?: T): Omit<{ ok: true }, keyof T> & T
/** 返回带 code 的错误对象，不直接抛出。 */
export function storageError(why?: unknown): Error & { code: 'storage_error' }
