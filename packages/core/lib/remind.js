// 到时候想起：记一件没弄完的事时，可以写上哪天想起（remindOn），或者碰到哪几个词想起（remindWhen）。
// 存在 then.state 里，没写就没有这两个键。到了只把当时留的那句递出来：不判断该不该提，也不替她结掉。
//
// 做法来自「栖-自传体记忆系统」（MIT，见 THIRD_PARTY_NOTICES.md）。fold、COMMON 里的中文、part、contains
// 取自它的 src/autobiography/reconsider.mjs，其余是照着做法自己写的。
import fs from 'node:fs'
import path from 'node:path'
import { inputError } from './write-receipt.js'
import { dayOf, writtenOn } from './as-of.js'
import { GRAM_STOP, skipEnglishRankingToken } from './search-tokens.js'

export const REMIND_LIMITS = Object.freeze({ words: 3, minChars: 2, maxChars: 20, days: 7, due: 3, freshHours: 6 })

// 名字中间的点、撇号有好几种写法，当成一样的
export const fold = (s) => s.normalize('NFKC').toLowerCase().normalize('NFC').replace(/[・•‧∙]/g, '·').replace(/[’‘ʼ]/g, "'")
const WORD = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} _·'.&+#-]*$/u

// 天天都会说到的词，留了等于每句话都想起
const COMMON = new Set([...GRAM_STOP,
  '刚才', '为什么', '哪里', '你们', '一下', '好的', '嗯嗯', '哈哈', '谢谢', '早安', '晚安', '感觉', '喜欢', '开心', '说话', '聊天'])

// 中文、日文、泰文不靠空格分词，韩文后面直接跟助词，按字找；别的文字要整个词对上，免得 art 碰上 start
export const RUN_ON = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
const part = (c) => c && !RUN_ON.test(c) && /[\p{L}\p{M}\p{N}_]/u.test(c)
export function contains(text, key) {
  const first = part(String.fromCodePoint(key.codePointAt(0)))
  const last = part([...key].at(-1))
  for (let at = text.indexOf(key); at >= 0; at = text.indexOf(key, at + 1)) {
    if (first && at && part([...text.slice(Math.max(0, at - 2), at)].at(-1))) continue
    if (last && at + key.length < text.length && part(String.fromCodePoint(text.codePointAt(at + key.length)))) continue
    return true
  }
  return false
}

const isDay = (value) => {
  const m = typeof value === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!m) return false
  const date = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  return date.toISOString().slice(0, 10) === value
}

const usable = (word) => {
  if (typeof word !== 'string' || !word.isWellFormed()) return false
  const w = fold(word.trim())
  const size = [...w].length
  return size >= REMIND_LIMITS.minChars && size <= REMIND_LIMITS.maxChars && WORD.test(w) &&
    !COMMON.has(w) && !w.replace(/'(?:s|t|re|ve|ll|d|m)$/, '').split(/[ _-]+/).every((one) => !one || skipEnglishRankingToken(one))
}

/** 写入时核一遍，交回要放进 then.state 的那几个键。写错了当场说：悄悄存下，就成了到时候不响。 */
export function remindState({ remindOn, remindWhen, unfinished }, now) {
  const on = remindOn === undefined || remindOn === null ? '' : String(remindOn).trim()
  const given = Array.isArray(remindWhen) ? remindWhen : typeof remindWhen === 'string' ? remindWhen.split(/[,，、]/) : remindWhen ?? []
  if (!Array.isArray(given)) throw inputError('remindWhen must be a list of words.（remindWhen 要写成一列词。）')
  const words = [...new Map(given.filter((one) => String(one ?? '').trim()).map((one) => [fold(String(one).trim()), String(one).trim()])).values()]
  if (remindOn != null && !on) throw inputError('remindOn cannot be blank.（remindOn 不能留空。）')
  if (given.length && !words.length) throw inputError('remindWhen cannot be blank.（remindWhen 不能只写空白。）')
  if (!on && !words.length) return {}
  if (!String(unfinished || '').trim()) throw inputError('remindOn and remindWhen need unfinished: write what to come back to.（写了 remindOn 或 remindWhen，就要用 unfinished 写上到时候想起什么。）')
  const today = dayOf(now)
  if (on && !isDay(on)) throw inputError('remindOn must be a real date such as ' + today + '.（remindOn 要写成真有的日子，比如 ' + today + '。）')
  if (on && on < today) throw inputError('remindOn is in the past: today is ' + today + '. Check the year.（remindOn 已经过去了，今天是 ' + today + '，看看年份写对没有。）')
  if (words.length > REMIND_LIMITS.words) throw inputError('remindWhen takes up to ' + REMIND_LIMITS.words + ' words.（remindWhen 最多写 ' + REMIND_LIMITS.words + ' 个词。）')
  const bad = words.find((one) => !usable(one))
  if (bad !== undefined) throw inputError('remindWhen cannot use this word; pick a specific one of 2 to 20 characters, not an everyday word; the only marks it can hold are space _ - . · \' & + #: ' + bad.slice(0, 40) +
    '（remindWhen 用不了这个词，换个具体的：2 到 20 个字，别用天天都会说到的，标点只收空格和 _ - . · \' & + #：' + bad.slice(0, 40) + '）')
  return { ...(on ? { remindOn: on } : {}), ...(words.length ? { remindWhen: words } : {}) }
}

/**
 * 库里有没有写过这两栏。先找原样的键名，有 Unicode 转义才按行核对：没写过的库，每句话不用为它多读一遍。
 * SQLite 库也看这份：JSONL 每次都写。读不到当没有，真读的时候会照实报。
 */
export function hasReminders(dir) {
  try {
    const bytes = fs.readFileSync(path.join(dir, 'self-experience.jsonl'))
    if (bytes.includes('"remindOn"') || bytes.includes('"remindWhen"')) return true
    if (!bytes.includes('\\u00')) return false
    return bytes.toString().split('\n').some(line => {
      if (!line.includes('\\u00')) return false
      try {
        const state = JSON.parse(line)?.then?.state
        return state?.remindOn !== undefined || state?.remindWhen !== undefined
      } catch { return false }
    })
  } catch { return false }
}

/** 还没弄完的：想通了、先放下的不算。 */
export const stillOpen = (row) => Boolean(row?.then?.unfinished) && !['done', 'shelved'].includes(row.unfinishedState?.choice)

/** 这件写着哪天想起。没写、写坏了的给空。 */
export const remindDay = (row) => (isDay(row?.then?.state?.remindOn) ? row.then.state.remindOn : '')

/** 这件写着碰到哪几个词想起。宿主自己往 state 里写的也照同一套规矩认。 */
export const remindWords = (row) => {
  const words = row?.then?.state?.remindWhen
  return Array.isArray(words) ? words.filter(usable).slice(0, REMIND_LIMITS.words) : []
}

/**
 * 按日子分三份：到日子的、还没到的、照平常摆的。
 * 到日子的，日子近的在前：当天的总排得上，积下来的旧的挤不掉它。过了七天还没弄完，就回到平常那堆里。
 */
export function sortByDay(rows, now) {
  const today = dayOf(now)
  const start = new Date(now)
  const from = dayOf(new Date(start.getFullYear(), start.getMonth(), start.getDate() - REMIND_LIMITS.days + 1))
  const due = []
  const waiting = []
  const usual = []
  for (const row of rows) {
    const day = remindDay(row)
    if (day > today) waiting.push(row)
    else (day && day >= from ? due : usual).push(row)
  }
  due.sort((a, b) => (remindDay(a) < remindDay(b) ? 1 : remindDay(a) > remindDay(b) ? -1 : 0))
  return { due, waiting, usual }
}

/** 这句话里碰到了哪几件留的词，新记的在前。只收还没弄完、看得见的。 */
export function remindedBy(rows, text) {
  if (typeof text !== 'string' || !text.trim()) return []
  const said = fold(text.toWellFormed())
  const hits = []
  for (const row of rows) {
    if (row.sealed || row.duplicateOf || !stillOpen(row)) continue
    const word = remindWords(row).find((one) => contains(said, fold(one.trim())))
    if (word) hits.push({ row, word: word.trim() })
  }
  return hits.reverse()
}

/** 刚写下的：多半还在这场聊天里，对方下一句又提到，用不着提醒。 */
export const justWritten = (row, now) => now - Date.parse(row.at) < REMIND_LIMITS.freshHours * 3600000

/** 递出来的那一句。只说当时留了什么、哪天写的。 */
export const remindLine = ({ row, word }, lang) => (lang === 'en'
  ? '[You left this] When "' + word + '" comes up: ' : '【你留的话】碰到「' + word + '」就想起：') + row.then.unfinished + writtenOn(row.day, lang)
