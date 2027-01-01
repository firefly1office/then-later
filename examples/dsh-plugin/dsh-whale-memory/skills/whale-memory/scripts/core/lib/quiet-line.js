// 自动开口的门槛由本批可见原文和线索自己定；相似度缓存只在进程里，撤回后不落盘留痕。
import { keyOf, unit } from './vector-file.js'
import { passagesOf } from './search-core.js'
import { languageOf } from './embed-quiz.js'
import { SMALL_TALK, SMALL_TALK_BATCH, SMALL_TALK_LINES } from './small-talk.js'

const CACHE_MAX = 20000
const cache = new Map()

const dot = (a, b) => {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i]
  return sum
}

function nearestByCalm(id, text, vector, language, calm, cacheKey) {
  let entry = cache.get(cacheKey)
  if (!entry) {
    if (cache.size >= CACHE_MAX) cache.clear()
    entry = {}
    cache.set(cacheKey, entry)
  }
  if (entry[language]) return entry[language]
  const list = SMALL_TALK[language]
  const offset = language === 'en' ? SMALL_TALK.zh.length : 0
  const similarities = new Float32Array(list.length)
  for (let i = 0; i < list.length; i++) similarities[i] = dot(vector, calm[offset + i])
  entry[language] = similarities
  return similarities
}

function threshold(groups, language, calm, { query, of, embedKind, prefixes, passagesOf }, cues) {
  const identity = JSON.stringify([embedKind, prefixes, SMALL_TALK_BATCH])
  const all = []
  for (const group of groups) for (const record of group.records) {
    if (!record.scoreable) continue
    if (cues) {
      for (const field of record.projected.cues) all.push({ id: record.projected.meta.id, text: field.text })
    } else {
      for (const { text } of passagesOf(record.projected)) all.push({ id: record.projected.meta.id, text })
    }
  }
  const values = []
  for (const passage of all) {
    const stored = of(passage.id, passage.text)
    const vector = stored && unit(stored)
    if (!vector || vector.length !== query.length) continue
    values.push(nearestByCalm(passage.id, passage.text, vector, language, calm, identity + '\n' + keyOf(passage.id, passage.text)))
  }
  if (!values.length) return -Infinity
  const ranked = new Array(SMALL_TALK[language].length).fill(-Infinity)
  for (const one of values) for (let i = 0; i < one.length; i++) if (one[i] > ranked[i]) ranked[i] = one[i]
  ranked.sort((a, b) => b - a)
  const memories = groups.reduce((n, group) => n + group.records.filter(record => record.scoreable).length, 0)
  return ranked[memories >= 20 ? 1 : 0]
}

/** 闲话没齐、维度不合或一种语言不认识时返回 null；没有任何线索时 cue 永远过不了。 */
export function quietLine(groups, { query, of, calm, embedKind = '', prefixes = { query: '', text: '' }, passagesOf: passages = passagesOf }, language) {
  const lang = language || languageOf('')
  const offset = lang === 'en' ? SMALL_TALK.zh.length : 0
  const list = SMALL_TALK[lang]
  if (!list || !Array.isArray(calm) || calm.length !== SMALL_TALK_LINES.length) return null
  const vectors = []
  for (let i = 0; i < list.length; i++) {
    const vector = unit(calm[offset + i])
    if (!vector || vector.length !== query.length) return null
    vectors.push(vector)
  }
  const complete = new Array(SMALL_TALK_LINES.length).fill(null)
  for (let i = 0; i < vectors.length; i++) complete[offset + i] = vectors[i]
  return {
    own: threshold(groups, lang, complete, { query, of, embedKind, prefixes, passagesOf }, false),
    cue: threshold(groups, lang, complete, { query, of, embedKind, prefixes, passagesOf }, true)
  }
}

export const QUIET_LINE_CACHE_LIMIT = CACHE_MAX
export const quietLineInternals = { clear: () => cache.clear(), get size() { return cache.size } }
