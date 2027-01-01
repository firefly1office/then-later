// e5 一类模型靠前缀区分问句和存段；前缀也是模型身份的一部分。
import { readEnv } from './env.js'

export function checkPrefixes(value) {
  if (value === undefined) return { query: '', text: '' }
  if (!value || typeof value !== 'object' || Array.isArray(value) || Reflect.ownKeys(value).some(key => !['query', 'text'].includes(key))) return null
  const { query = '', text = '' } = value
  return typeof query === 'string' && typeof text === 'string' ? { query, text } : null
}

export const samePrefixes = (a, b) => (a?.query || '') === (b?.query || '') && (a?.text || '') === (b?.text || '')

export function readEmbedPrefixes(env = process.env) {
  const one = name => {
    const value = readEnv(name, env) || ''
    // Windows 可能丢掉环境变量末尾的空格，冒号结尾时按常用的「冒号+空格」补回。
    return value.endsWith(':') ? value + ' ' : value
  }
  return { query: one('EMBED_QUERY_PREFIX'), text: one('EMBED_TEXT_PREFIX') }
}
