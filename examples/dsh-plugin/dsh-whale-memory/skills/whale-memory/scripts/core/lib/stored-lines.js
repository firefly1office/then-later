import { byTime } from './as-of.js'
import { beforeImaginedLabel } from './event-evidence.js'
import { clipText, wholeRange } from './text-boundary.js'

// 存进去的话（别人说的、她写的）可能带换行。渲染成文字时，库自己写的标题和字段都顶格，
// 所以原文从第二行起一律往里缩：别人一句带换行的话，冒充不了「【现在】」「- 现在时间：」这样的行，
// 也冒充不了宿主自己拼在旁边的标题。不去认「像不像」，每一行都缩，就没有换个写法绕过去这回事。
// 原文一个字不少，空行不加东西；没有换行的，一个字节都不变。JSON 里的字段不经过这里，拿到的还是原文。
export const LINE_BREAKS = '\\n\\r\\v\\f\\x1c-\\x1e\\u0085\\u2028\\u2029'
const NEXT_LINE = new RegExp(`(\\r\\n|[${LINE_BREAKS}])(?=[^${LINE_BREAKS}])`, 'g')
const ONE_BREAK = new RegExp(`\\r\\n|[${LINE_BREAKS}]`)
const BREAK_RUN = new RegExp(`[${LINE_BREAKS}]+`, 'g')

export const indentFollowing = (text, pad) => String(text).replace(NEXT_LINE, (br) => br + pad)

// lines 里每个元素是库写的一行；元素里面再出现换行，只可能来自存进去的话
export const joinLines = (lines, pad = '  ') => lines.map((line) => indentFollowing(line, pad)).join('\n')

// 从头数起，room 个字里最多放得下几个字：每个续行多占 padLength
export function fitCount(chars, padLength, room) {
  let used = 0
  for (let i = 0; i < chars.length; i++) {
    used += 1 + (i > 0 && ONE_BREAK.test(chars[i - 1]) && !ONE_BREAK.test(chars[i]) ? padLength : 0)
    if (used > room) return i
  }
  return chars.length
}

export const splitLines = (text) => String(text).split(ONE_BREAK)

// 只该占一行的地方（标题、卡片里的一句话）：换行换成空格
export const oneLine = (text) => String(text).replace(BREAK_RUN, ' ')

// 给模型看的 JSON 文字：JSON.stringify 不转义这三个字符，照原样打出来会断行。解析出来和原来一样
export function jsonText(value, space) {
  const text = JSON.stringify(value, null, space)
  return text === undefined ? text : text.replace(/[\u0085\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
}

// 这句原话是谁说的。宿主把对话逐句存下来时，对方那句标着 speaker: 'user'。各处都问这里，别自己定说法：
// 搜索说「对方说的」、卡片说「我写下的话」，对方辞了职，就成了她自己辞的。没标的不加字
export const SAID = Object.freeze({ zh: '对方说的', en: 'The user said' })
export const saidByThem = (row) => row?.then?.state?.speaker === 'user'
export const theirWords = (isTheirs, lang) => !isTheirs ? '' : lang === 'en' ? SAID.en + ': ' : SAID.zh + '：'

// 补记的旧事有两个日子：事情是 happened 那天的，记下是 wrote 那天。只说记下那天，会当成刚发生的
export const toldOn = (wrote, happened, lang) => !happened ? wrote || '' : happened + (lang === 'en' ? ' (written down ' + wrote + ')' : '（' + wrote + ' 记下的）')
// 提到另一件事时指的那一句。她自己那条底下写着「是从『我把工作辞了』想到的」，不说是谁讲的，就成了她自己辞的
export const pointTo = (x, lang) => {
  const day = toldOn(x.day, x.happened, lang), said = theirWords(x.speaker === 'user', lang)
  return lang === 'en' ? day + ' ' + said + '"' + x.text + '"' : day + (said ? ' ' + said : '') + '「' + x.text + '」'
}

// 摆不下的截短，带上省略号：不说一声，看的人会当成就写了这么多
export const clipShown = (text, max) => (text.length > max ? clipText(text, max) + '…' : text)

// 两头留、中间省：「取消了」常写在末尾，只留开头又会漏掉。
// 后半截从一小句的开头起，从半句里起，「没有取消」会剩下「取消」；那一小句太长、或者只剩几个字的，照字数切
const CLAUSE_END = /[，。！？；：…—～]+["'”’」』）)]*\s*|[,.!?;:]["')]*\s+|(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu
function shorten(text, max) {
  if (text.length <= max) return text
  const end = text.length, from = end - Math.floor(max * 0.4)
  const starts = Array.from(text.matchAll(CLAUSE_END), (m) => m.index + m[0].length).filter((i) => i >= end - max * 0.6 && i <= end - max * 0.2)
  const at = starts.findLast((i) => i <= from) ?? starts[0] ?? from
  return clipText(text, max - (end - at)) + '……' + wholeRange(text, at, end).text
}

// 短的那几处（memory、醒来、回顾、自动递的）跟在原话后面的一句：约好的事后来取消了，不能只递出约好那半句。
// thoughts 按写下的先后。从最近一笔往前摆，摆得下几笔摆几笔，没摆全就说清一共几次。没有后来的想法时是空的
// 标了想象的不算后来：最近一笔是想象的，不能盖住前一笔「取消了」
// 最近一笔很长、前一笔很短的，给前一笔让个位子：一大段闲话不能把前面那句「取消了」挤没
// lastOnly：连前几笔都挤不下的地方用，只递最近那一笔
// order：说的是另一条的后来，比前面刚说完的那句晚（after）还是早（before）
const WHEN = {
  later: [['后来想', '后来想过'], ['thought later', ' later thoughts']],
  after: [['更晚又想', '更晚又想过'], ['thought even later', ' thoughts even later']],
  before: [['更早想过', '更早想过'], ['thought earlier', ' earlier thoughts']]
}
export function laterHint(thoughts, lang, maxChars = 120, lastOnly = false, order = 'later') {
  const all = Array.isArray(thoughts) ? thoughts.filter((s) => typeof s === 'string').map((s) => oneLine(beforeImaginedLabel(s)).trim()).filter(Boolean) : []
  if (!all.length) return ''
  const en = lang === 'en', gap = (before) => /[。！？!?.…]$/.test(before) ? (en ? ' ' : '') : en ? '; ' : '；'
  const last = all.at(-1), before = lastOnly ? undefined : all.at(-2)
  const room = before ? maxChars - before.length - gap(before).length : 0
  let text = shorten(last, room >= maxChars * 0.6 && last.length > room ? room - 2 : maxChars), shown = 1
  for (; !lastOnly && shown < all.length; shown++) {
    const before = all[all.length - 1 - shown], more = before + gap(before) + text
    if (more.length > maxChars) break
    text = more
  }
  const whole = shown === all.length, [one, many] = WHEN[order][en ? 1 : 0]
  if (en) return ' (' + (whole ? one : all.length + many + ', latest' + (shown > 1 ? ' ' + shown : '')) + ': ' + text + ')'
  return '（' + (whole ? one : many + ' ' + all.length + ' 次，最近' + (shown > 1 ? ' ' + shown + ' 次' : '一次')) + '：' + text + '）'
}

// 想通、先放下时顺手写的备注，一笔一笔当成后来的话交出去，source 是它在 unfinishedState 里的位置。没写、或者又拾起来了，就是空的。
// 「取消了」「改到三月」常写在这儿：只看 later 的地方会只剩约好那半句
export function closingNotes(row) {
  const { choice, at, day, note, earlier } = row?.unfinishedState || {}
  if (!['done', 'shelved'].includes(choice)) return []
  return [...(Array.isArray(earlier) ? earlier : []).map((one, i) => ({ ...one, source: 'unfinishedState.earlier[' + i + '].note' })), { at, day, note, source: 'unfinishedState.note' }]
    .filter((one) => typeof one.note === 'string' && one.note.trim()).map(({ at, day, note, source }) => ({ at, day, thought: note, source }))
}
// 卡片和书里，跟在「写了一句」后面：前几笔写过的
export const writtenBefore = (state, lang) => !state.earlier?.length ? '' : (lang === 'en' ? '; written before that: ' : '；之前还写过') +
  state.earlier.map(({ note, day }) => lang === 'en' ? '"' + note + '"' + (day ? ' (' + day + ')' : '') : '「' + note + '」' + (day ? '（' + day + '）' : '')).join(lang === 'en' ? ', ' : '、')
// 一条经历后来添的几笔，连同那几句备注，按先后
export const laterWithClosing = (row) => byTime([...(Array.isArray(row?.later) ? row.later : []), ...closingNotes(row).map(({ source, ...note }) => note)])
// 其中写了字的
export const afterwards = (row) => laterWithClosing(row).filter((l) => typeof l?.thought === 'string' && l.thought.trim())

// 正文写着「他说了下面这句」，原话在 quote 里：摘要里提一声，按 id 另读
export const quoteHint = (hasQuote, lang) => !hasQuote ? '' : lang === 'en' ? ' [has a quote]' : '（另有引文）'

// 引用的那件在这条写下之后又添了后记（updated 是 refs-updated.js 的 refsUpdatedOf）：短的那几处只提一声，是哪件、写了什么，按 id 去翻
export const basisHint = (updated, lang) => !updated?.length ? '' : lang === 'en' ? ' [what it was based on has newer notes]' : '（依据后来有更新）'
