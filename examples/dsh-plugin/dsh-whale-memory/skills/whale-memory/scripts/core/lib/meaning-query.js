// 查的时候用：把问句的向量和存着的向量配成 rankAll 要的 meaning。主动查和自动想起共用这一份。
import crypto from 'node:crypto'
import { keyOf, readVectors, sameModel, unit } from './vector-file.js'
import { languageOf } from './embed-quiz.js'
import { samePrefixes } from './embed-prefixes.js'
import { SMALL_TALK, SMALL_TALK_BATCH } from './small-talk.js'

/** 问句的向量归一了再用；不是一串有限的数、全是 0 的，给 null，算参数不对 */
export function queryVector(value) {
  const list = value !== null && typeof value === 'object' ? Array.from(value) : []
  return list.every(Number.isFinite) ? unit(list) : null
}

/**
 * 文件读不出来，当作还没算：照字面排，不挡这次查询。calm 是问句这种话的那 100 句闲话，差一句就是 null。
 * probe、prefixes 只有自己去问向量服务的才给（search-by-meaning.js），拿来看存着的是不是同一套；宿主直接调库时不给，由它自己保证。
 */
export function meaningForQuery(dir, query, { vector, embedKind }, probe = null, prefixes = null) {
  let stored = { lines: new Map(), calm: new Map(), languages: null, probe: null, prefixes: null }
  try { stored = readVectors(dir, embedKind) } catch { }
  const language = languageOf(query)
  const first = language === 'en' ? SMALL_TALK.zh.length : 0
  const calm = SMALL_TALK[language].map((_, i) => stored.calm.get(SMALL_TALK_BATCH + '\n' + (first + i)))
  return {
    query: vector,
    same: !stored.probe || ((!probe || sameModel(stored.probe, probe)) && (!prefixes || samePrefixes(stored.prefixes, prefixes))),
    known: !stored.languages || stored.languages[language],
    calm: calm.every(Boolean) ? calm.map((line) => unit(line.vector)) : null,
    // 同一个名字底下也会换模型，所以认的是 PROBE 的向量，不是名字
    identity: crypto.createHash('sha256').update(JSON.stringify([embedKind, stored.prefixes, SMALL_TALK_BATCH, language])).update(stored.probe ?? '').digest('hex'),
    of: (id, text) => {
      const found = stored.lines.get(keyOf(id, text))
      return found && unit(found.vector)
    }
  }
}
