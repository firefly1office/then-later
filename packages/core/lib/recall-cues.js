// 回忆线索只是将来可能听见的话，不是经历原文；展示路径一律不取它。
import { inputError } from './write-receipt.js'
import { RUN_ON, contains, fold } from './remind.js'
import { contentUnits } from './query-match.js'

export const RECALL_CUE_LIMITS = Object.freeze({ count: 5, minChars: 2, maxChars: 120 })

function usable(value) {
  if (typeof value !== 'string' || !value.isWellFormed()) return null
  const text = value.trim()
  const size = [...text].length
  if (size < RECALL_CUE_LIMITS.minChars || size > RECALL_CUE_LIMITS.maxChars || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(text)) return null
  return text
}

const NOT_WRITTEN = ['Nothing was written: fix it, or leave recallCues out.', '这次没写：改好再写，或者先不填 recallCues。']
const refuse = (en, zh) => inputError('recallCues ' + en + ' ' + NOT_WRITTEN[0] + '（recallCues ' + zh + NOT_WRITTEN[1] + '）')

/** 写入时逐句核，坏一句就整件不写；空的当没写，去重只认去空白后的原句。 */
export function recallCuesState(value) {
  if (value === undefined || value === null || (Array.isArray(value) && value.length === 0)) return {}
  if (!Array.isArray(value)) throw refuse('must be a list of strings.', '要写成一列字符串。')
  const cues = []
  for (const [index, given] of value.entries()) {
    if (!String(given ?? '').trim()) continue
    const cue = usable(given)
    if (cue === null) throw refuse('item ' + (index + 1) + ' cannot be used: it must be a string of 2 to 120 characters after trimming, without line breaks or control characters.', '第 ' + (index + 1) + ' 句用不了：要是字符串，去掉首尾空白后 2 到 120 个字，不能有换行和控制字符。')
    if (!cues.includes(cue)) cues.push(cue)
  }
  if (cues.length > RECALL_CUE_LIMITS.count) throw refuse('takes up to 5 different items, not ' + cues.length + '.', '最多 5 句不同的，这次有 ' + cues.length + ' 句。')
  return cues.length ? { recallCues: cues } : {}
}

/** 宿主直接写过 state 也只读安全的那几句；读坏了当没有，不能挡住召回。 */
export function cuesOf(row) {
  try {
    const given = row?.then?.state?.recallCues
    if (!Array.isArray(given)) return []
    const cues = []
    for (const value of given) {
      const cue = usable(value)
      if (cue !== null && !cues.includes(cue)) cues.push(cue)
      if (cues.length === RECALL_CUE_LIMITS.count) break
    }
    return cues
  } catch { return [] }
}

const MARKS = '\\p{P}\\p{S}\\p{Cf}\\uFE0F'
const ONE = RUN_ON.source
const GAPS = new RegExp('[' + MARKS + '\\s]+', 'gu')
const LOOSE = new RegExp(' (?=' + ONE + ')|(?<=' + ONE + ') ', 'gu')
const CLAUSES = new RegExp('[' + MARKS + '\\n\\r]+|\\s+(?=' + ONE + ')|(?<=' + ONE + ')\\s+', 'u')
const PIECES = new RegExp(ONE + '|(?:(?!' + ONE + ')\\S)+', 'gu')
const tidy = (folded) => folded.replace(GAPS, ' ').replace(LOOSE, '').trim()
// 中文一个字算一个，英文一个词算两个
const sizeOf = (text) => (text.match(PIECES) || []).reduce((n, one) => n + (RUN_ON.test(one) ? 1 : 2), 0)

/**
 * 这句话里，整句听见了某条线索没有。标点、空格、大小写、全半角不同不要紧。
 * 不到三个字、全是虚词的不算；不到五个字的还要占住那一小句的一半，免得「去哪儿」碰上「你昨天到底去哪儿了」。
 */
export function hearCues(text) {
  const said = fold(String(text ?? '').toWellFormed())
  const whole = tidy(said)
  const clauses = [whole, ...said.split(CLAUSES).map(tidy)].map((one) => [one, sizeOf(one)])
  return (cue) => {
    const key = tidy(fold(cue))
    const size = sizeOf(key)
    if (size < 3 || !contains(whole, key) || !contentUnits(key).length) return false
    return size >= 5 || clauses.some(([one, length]) => length <= 2 * size && contains(one, key))
  }
}
