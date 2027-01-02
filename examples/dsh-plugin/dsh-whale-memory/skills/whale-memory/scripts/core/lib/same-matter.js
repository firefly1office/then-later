// 约好了一件事，后来另记了一条「取消了」：认得出说的是同一件，想起约好那句时才带得上。
import { contentUnits } from './query-match.js'
import { skipEnglishRankingToken } from './search-tokens.js'

// 写着变了的说法：取消、改期、又约回来。只拿来认是不是同一件事、排先后，不拿来断定真取消了。
// 前一份几乎只拿来说安排，短短半句也认；后一份常说别的（「小林改去北京上学了」），得拿整句比
const SOON = '(?=\\s*(?:[下这本明后周月\\d一二三四五六七八九十早晚上中]|星期|礼拜|next|this|tomorrow|noon|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)))'
const ENDS = '(?=\\s*(?:for\\b|again\\b|[,.!?;]|$))'
const PLANS = [
  '取消|作废|推迟|延期|泡汤|黄了|算了|退[了掉]|改[期天]|(?:改|提前)到' + SOON,
  '先?不[去来]了|[去来]不[了成]|没[去来]成|照[常旧样]|又.{0,8}约[好了上在]|重新约',
  "cancel\\w*|postpon\\w*|reschedul\\w*|call(?:ed|ing)? (?:it )?off|(?:got )?pushed (?:back )?to|(?:got )?moved (?:back )?to" + SOON + "|fell through|can['’]?t make it|not going|(?:back|still) on" + ENDS
].join('|')
const OTHERS = '提前到|改[到在成去]|换[到成]|不[办约要]了|[赶办]不[了成]|没[办约]成|还是要?去|又.{0,8}说好|恢复|moved (?:back )?to|instead|after all' + ENDS
const PLAN_CHANGED = new RegExp(PLANS, 'iu'), CHANGED = new RegExp(PLANS + '|' + OTHERS, 'iu'), EVERY_CHANGED = new RegExp(CHANGED, 'giu')
// 改到哪天、换成什么是新的，不算在「说的是哪件」里
const MOVED = /^(?:推迟|延期|提前|改|换|postpon|reschedul|(?:got )?(?:moved|pushed))/iu
// 「不爬山了」「没去爬山」「爬不了山」：后面得紧跟着那件事。「小林不在」「小林没来」说的是别的
const DENIED = /不[了成]|(?:先?不|(?<!还)没)(?:用|必|想|能|再)?[去来办约要]?|\b(?:no|not|won['’]t)\b/iu
// 哪天、跟谁、「约好」这些，别的安排里也常有，光对上它们不算对准
const ASIDE = new RegExp([
  '[下上这本]*(?:周|星期|礼拜)[一二三四五六日天末]|下+周|[今明后昨][天晚早]|[早晚]上|[上下中]午|(?:\\d+|[零一二三四五六七八九十两]+)[点月号日]',
  '(?:和|跟|陪|约了|答应|给)(?:[\\p{Script=Han}]{1,2}(?:老师|医生|阿姨|叔叔|师傅|先生|女士|同学)|[\\p{Script=Han}]{2})|约[好了定]|说好|答应|[订定]了',
  '\\b(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|weekend|today|tonight|tomorrow|with (?:my )?[a-z]+|agreed|booked|planned)\\b'
].join('|'), 'giu')
export const saysChanged = row => CHANGED.test(row.then.text)
// 说的是不是同一件事，拿两件自己的话比。0 不是；1 是，没说变了；2 像是变了，拿不太准；3 写着变了，也对得准。
// 整句比：至少共用两个词，话短的那件有一半说的是它。写着取消、改期的常常还搭上个缘故（「青岛不去了，小雨要加班」），够三分之一就算。
// 半句比：除了写着变了的那几个字，讲的全是对方那件（「爬山取消了」「小林说不爬山了」），共用一个词也算；只对上哪天、跟谁的给 2
export function sameMatterAs(row) {
  const unitsOf = text => contentUnits(text).filter(x => !x.word || !skipEnglishRankingToken(x.u))
  const wordsOf = units => new Set(units.flatMap(x => x.word ? [x.u] : x.pairs))
  const sizeOf = units => new Set(units.map(x => x.u)).size
  const own = unitsOf(row.then.text), known = [...wordsOf(own)], ownUnits = new Set(own.map(x => x.u))
  const core = wordsOf(unitsOf(row.then.text.replace(ASIDE, '\n')))
  const onlyIt = text => {
    const units = unitsOf(text), shared = [...wordsOf(units)].filter(word => known.includes(word))
    if (!shared.length || !units.every(x => ownUnits.has(x.u) || /^(?:说|said|says)$/.test(x.u))) return 0
    return shared.some(word => core.has(word)) ? 3 : 2
  }
  const half = part => {
    const left = part.replace(EVERY_CHANGED, word => MOVED.test(word) ? '\n' : '').split('\n', 1)[0]
    if (PLAN_CHANGED.test(part)) return onlyIt(left)
    const no = DENIED.exec(left)
    if (!no) return 0
    const before = left.slice(0, no.index), after = left.slice(no.index + no[0].length).trimStart()
    return known.some(word => after.startsWith(word) || (before.slice(-1) + after).startsWith(word)) ? Math.min(2, onlyIt(before + after)) : 0
  }
  return ({ then: { text } }) => {
    // 一库里绝大多数跟它不相干，先看有没有一样的词，省得条条切词
    const lower = String(text || '').toLowerCase()
    if (!known.some(word => lower.includes(word))) return 0
    let short = 0
    for (const part of lower.split(/[，。！？；,.!?;\n]+/u)) if ((short = Math.max(short, half(part))) === 3) return 3
    const changed = CHANGED.test(lower), units = unitsOf(text), words = wordsOf(units), shared = known.filter(word => words.has(word))
    const said = new Set(shared.flatMap(word => /^[a-z]+$/.test(word) ? [word] : [...word]))
    if (shared.length < 2 || said.size * (changed ? 3 : 2) < Math.min(sizeOf(own), sizeOf(units))) return short
    const same = shared.filter(word => core.has(word)).length
    return changed ? (same > 1 ? 3 : 2) : Math.max(short, same ? 1 : 0)
  }
}
