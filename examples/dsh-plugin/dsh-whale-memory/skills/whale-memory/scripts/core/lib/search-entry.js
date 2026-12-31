import { parseTime } from './instant.js'
import { recordInScope } from './scope-key.js'

export const OWNER_KEY = 'local:owner'
export const SEARCH_MAX_CHARS = Object.freeze({ min: 2000, max: 64000, default: Object.freeze({ zh: 16000, en: 32000 }) })

export const searchTimeFormat = value => /^\d{4}-\d{2}-\d{2}$/.test(value) || Boolean(parseTime(value))

// 默认只查没有会话键的行。MCP 和本机服务可显式开启主人会话。
export const searchAllows = (owner) => (row) => {
  const key = row.chatKey
  if (key === undefined || key === null || key === '') return true
  return typeof key === 'string' && owner === true && recordInScope(key, OWNER_KEY)
}
