import { createHash } from 'node:crypto'

/** 报错只带固定的代号，不带原文、编号和路径 */
export function check(ok, code) {
  if (!ok) throw Object.assign(new Error(code), { code })
}

export const idOk = (value) => typeof value === 'string' && value !== '' && value.length <= 200 && value.isWellFormed()

export const hash = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex')
