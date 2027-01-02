// 回忆线索只是将来可能听见的话，不是经历原文；展示路径一律不取它。
import { inputError } from './write-receipt.js'
import { RUN_ON, contains, fold } from './remind.js'
import { contentUnits } from './query-match.js'
import { EVERYDAY, EVERYDAY_WORDS, skipEnglishRankingToken } from './search-tokens.js'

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

// 照 Python 的写法给的一列：['…', "…", None]。别的样子回 null
function quotedList(text) {
  const item = /\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|None|null)\s*(,|\])/ysu
  const items = []
  if (text[0] !== '[') return null
  for (item.lastIndex = 1; ;) {
    const found = item.exec(text)
    if (!found) return null
    items.push((found[1] ?? found[2] ?? '').replace(/\\(.)/gsu, (_, char) => char === 'n' ? '\n' : char))
    const rest = text.slice(item.lastIndex, item.lastIndex + 20).trim()
    if (found[3] === ']') return rest ? null : items
    if (rest === ']') return items
  }
}
const parsed = (text) => { try { return JSON.parse(text) } catch { return null } }
// 从 1 顺着数下来的「1.」「2、」「（3）」「④」，或者每句前头都有的短横、圆点，是清单的记号，不是话
const MARKS_OF_LIST = [/^(?:[（(]?(\d{1,2})[.．、:：)）]+(?!\d)|([①-⑳]))\s*/u, /^(?:[•·●▪]\s*|[-*–—]\s+)/u]
function unmarked(list) {
  for (const mark of MARKS_OF_LIST) {
    let count = 0
    const listed = list.every((one) => {
      if (typeof one !== 'string') return false
      if (!one.trim()) return true
      const found = mark.exec(one.trim())
      count++
      return found && (mark !== MARKS_OF_LIST[0] || Number(found[1] ?? found[2].codePointAt(0) - 0x245F) === count)
    })
    if (listed && count) return list.map((one) => one.trim().replace(mark, ''))
  }
  return list
}
/**
 * 几个入口都先过这里：一列线索常被写成一个字符串。JSON 列表、带单引号的列表，用换行、竖线、分号隔开的，都拆成一列；清单的编号去掉。
 * 本来就是一列的不拆里头的句子，null 当空着。不是字符串也不是列表的原样交回，由 recallCuesState 说清楚。
 */
export function cueList(value) {
  let list = value
  if (typeof value === 'string') {
    const text = value.trim(), given = parsed(text) ?? quotedList(text)
    list = Array.isArray(given) ? given : text.split(/[\r\n|｜;；]+/u).filter((one) => one.trim())
  }
  return Array.isArray(list) ? unmarked(list.map((one) => one ?? '')) : value
}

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

// 线索里有没有内容。said：有个不是天天都说的字、词，或者有两个实词字连着；「现在怎么办」去掉虚词只剩一个「办」，谁聊什么都会说，不算。
// solid：两样都有（英文一个词就够），夹在长句里也认得出是它
function contentOf(key) {
  const units = contentUnits(key).filter((x) => !x.word || !skipEnglishRankingToken(x.u))
  const together = units.some((x) => x.word || x.pairs.some((pair) => pair.endsWith(x.u)))
  const uncommon = units.some((x) => !(x.word ? EVERYDAY_WORDS : EVERYDAY).has(x.u))
  return { said: together || uncommon, solid: together && uncommon }
}

/**
 * 这句话里，整句听见了某条线索没有。标点、空格、大小写、全半角不同不要紧。
 * 不到三个字的、去掉虚词没剩下什么的不算；不到五个字、或者里头的字太平常，还要占住那一小句的一半，免得「去哪儿」碰上「你昨天到底去哪儿了」。
 */
export function hearCues(text) {
  // 连着的空格先并成一个：切小句时要看空格两头，一大段空格（贴进来的日志、表格）会逐个回头找，越长越慢
  const said = fold(String(text ?? '').toWellFormed()).replace(/[^\S\n\r]+/gu, ' ')
  const whole = tidy(said)
  const clauses = [whole, ...said.split(CLAUSES).map(tidy)].map((one) => [one, sizeOf(one)])
  return (cue) => {
    const key = tidy(fold(cue))
    const size = sizeOf(key)
    if (size < 3 || !contains(whole, key)) return false
    const content = contentOf(key)
    return content.said && ((size >= 5 && content.solid) || clauses.some(([one, length]) => length <= 2 * size && contains(one, key)))
  }
}
