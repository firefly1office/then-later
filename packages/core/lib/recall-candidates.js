import { clipText } from './text-boundary.js'
import { loadAll, recall } from './self-experience.js'
import { readOnlyOptions } from './recall-view.js'
import { tokensOf, buildIndex, bm25Scores } from './hybrid-recall.js'
import { queryTerms, matchedTerms, contentUnits, coverage } from './query-match.js'
import { evidenceWindows } from './evidence-windows.js'
import { beforeImaginedLabel } from './event-evidence.js'
import { withConsistentRead } from './consistent-read.js'
import { timeOf } from './as-of.js'
import { happenedAt, onlyPeople, peopleOf } from './with-person.js'
import { FUNCTION_CHARS, tokensOf as wordsOf } from './search-tokens.js'

// 0.40：每个字段先截掉「（想象）」标签及其后面的部分——候选和它的原文窗口都不从想象里出（见 event-evidence.js）。
// 没有标签的字段逐字不变。
const joined = (values) => values.map((v) => (typeof v === 'string' && v ? beforeImaginedLabel(v) : v)).filter(Boolean).join('\n')
const saidThen = ({ then: t }) => joined([t.text, t.thought, ...(t.feeling || []), t.quote?.text, t.quote?.source])
const saidLater = (note) => joined([note.thought, ...(note.feeling || [])])
const searchableText = (row) => [saidThen(row), ...row.later.map(saidLater)].filter(Boolean).join('\n')

const HAN = /\p{Script=Han}/u

// 挖掉名字再比字词：件件都写着「小周」，算上就件件沾边；汉字的名字留下半截（「周说」）也会撞上
function besidesNames(names) {
  const own = names.flatMap((name) => [name, ...wordsOf(name)]).sort((a, b) => b.length - a.length)
  const bare = (text) => own.filter((part) => HAN.test(part)).reduce((left, part) => left.replaceAll(part, ' '), text)
  return { bare, words: (text) => wordsOf(bare(text)).filter((word) => !own.includes(word)) }
}

// 单写一个字的（「小周 糖」「小周的茶」），按两个字连着切会整个漏掉。两头的虚字不算
const aloneIn = (text) => text.split(/[\s\p{P}\p{S}]+/u).flatMap((run) => {
  const chars = [...run]
  while (FUNCTION_CHARS.has(chars[0])) chars.shift()
  while (FUNCTION_CHARS.has(chars.at(-1))) chars.pop()
  return chars.length === 1 && HAN.test(chars[0]) ? chars : []
})

/** 跟这个人的里头，最后一回沾到这回事的那件。沾到＝去掉名字，跟问句还有连着的两个字一样；单写一个字的，那个字一样；英文是有个词一样。
 * 旧话记得多了，后来改口的那句常常过不了门槛，或者排不进前几名，得另外找。后来补的话，按补的时候算。
 * 它不一定是改口；换了说法、字词都不沾的，这样找不到。问句去掉名字没剩能比的，给 null。
 * 沾着的是后来补的话，就把那句放进 matchedLater 一起交出来，卡片才摆得出它。原来的行不动。 */
export function lastMentionOf(rows, personId, query) {
  const { bare, words } = besidesNames(peopleOf(personId))
  const asked = new Set(words(query))
  const alone = aloneIn(bare(query))
  if (!asked.size && !alone.length) return null
  const touches = (text) => alone.some((char) => bare(text).includes(char)) || words(text).some((word) => asked.has(word))
  const said = onlyPeople(rows, personId).filter((row) => !row.duplicateOf).flatMap((row) => [
    { row, at: happenedAt(row), text: () => saidThen(row) },
    // 只比补的那句话，不比补的感觉词：卡上不一定摆得出，沾上了也看不出为什么
    ...row.later.map((note) => ({ row: { ...row, matchedLater: [note] }, at: timeOf(note.at) ?? 0, text: () => joined([note.thought]) }))
  ])
  return said.sort((a, b) => a.at - b.at).findLast(({ text }) => touches(text()))?.row ?? null
}

function candidateEvidence(text, query, matched) {
  const { windows } = evidenceWindows(text, query, matched, 240, 2)
  if (windows.length) return windows
  const prefix = clipText(text, 240)
  return [{ offset: 0, end: prefix.length, text: prefix }]
}

export function recallWithCandidates(dir, query, opts = {}) {
  // 基础命中和候选池是两次读取，必须作为一个整体重试。
  return withConsistentRead(dir, () => recallWithCandidatesOnce(dir, query, opts))
}

function recallWithCandidatesOnce(dir, query, opts = {}) {
  const options = readOnlyOptions(opts)
  const { k = 3, floor = 1 / 3 } = options
  if (!Number.isSafeInteger(k) || k < 0) throw new RangeError('k must be a non-negative integer')
  if (!Number.isFinite(floor) || floor < 0 || floor > 1) throw new RangeError('floor must be between 0 and 1')
  const hits = recall(dir, query, options)
  const seen = new Set(hits.map(row => row.id))
  const { terms } = queryTerms(query)
  if (!k || !terms.size) return { hits, candidates: [] }
  const pool = onlyPeople(loadAll(dir, { asOf: options.asOf, backend: options.backend }), options.personId).filter(row => !row.sealed && !seen.has(row.id))
  const texts = pool.map(searchableText)
  const scores = bm25Scores(buildIndex(texts), tokensOf(query))
  const threshold = floor * scores.reduce((max, s) => Math.max(max, s), 0)
  const units = contentUnits(query)
  const ranked = []
  for (let i = 0; i < pool.length; i++) {
    if (scores[i] <= 0 || scores[i] < threshold) continue
    const matched = [...matchedTerms(terms, texts[i])]
    if (matched.length) ranked.push({ i, matched, score: scores[i] })
  }
  ranked.sort((a,b) => b.score - a.score || String(pool[b.i].at).localeCompare(String(pool[a.i].at)) || pool[a.i].id.localeCompare(pool[b.i].id))
  const candidates = ranked.slice(0, Math.min(k, 5)).map(({ i, matched, score }) => ({
    id: pool[i].id, day: pool[i].day, score, matched, cover: coverage(units, texts[i]),
    evidence: candidateEvidence(texts[i], query, matched), status: 'unconfirmed'
  }))
  return { hits, candidates }
}
