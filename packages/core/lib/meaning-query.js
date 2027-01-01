// 查询侧只读向量文件，不依赖主动搜索入口，自动想起也复用这一份。
import { keyOf, readVectors, sameModel, unit } from './vector-file.js'
import { languageOf } from './embed-quiz.js'
import { samePrefixes } from './embed-prefixes.js'
import { SMALL_TALK_BATCH, SMALL_TALK_LINES } from './small-talk.js'

export function queryVector(value) {
  const list = value !== null && typeof value === 'object' ? Array.from(value) : []
  return list.every(Number.isFinite) ? unit(list) : null
}

/** 文件读不出来当还没算，查询仍可按字面走。prefixes 为 null 时由直接调用方保证与文件一致。 */
export function meaningForQuery(dir, query, { vector, embedKind }, probe = null, prefixes = null) {
  let lines = new Map()
  let languages = null
  let stored = null
  let storedPrefixes = null
  let storedCalm = new Map()
  try { ({ lines, languages, probe: stored, prefixes: storedPrefixes, calm: storedCalm } = readVectors(dir, embedKind)) } catch { }
  const calm = new Array(SMALL_TALK_LINES.length).fill(null)
  for (const value of storedCalm.values()) if (value.batch === SMALL_TALK_BATCH) calm[value.index] = unit(value.vector)
  return {
    query: vector,
    calm,
    language: languageOf(query),
    embedKind,
    prefixes: prefixes || storedPrefixes || { query: '', text: '' },
    same: (!probe || !stored || sameModel(stored, probe)) && (!prefixes || samePrefixes(storedPrefixes, prefixes)),
    known: !languages || languages[languageOf(query)],
    of: (id, text) => {
      const found = lines.get(keyOf(id, text))
      return found && unit(found.vector)
    }
  }
}
