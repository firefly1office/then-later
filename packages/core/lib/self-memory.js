// 她自己的记忆：统一读取她自己的经历、日记、自述；按相关度取回
// 匹配口径和 self-experience.recall 是同一套（query-match.js）：虚词不算、长查询要过比例门槛
import { clipText } from './text-boundary.js'
import { byTime, localDay } from './as-of.js'
import fs from 'node:fs'
import path from 'node:path'
import { loadAll } from './self-experience.js'
import { queryTerms, requiredOverlap, matchedTerms, contentUnits, coverage, MIN_COVER } from './query-match.js'
import { SAID, afterwards, basisHint, clipShown, joinLines, laterHint, saidByThem, theirWords, toldOn } from './stored-lines.js'
import { refsUpdatedOf } from './refs-updated.js'
import { happenedOn } from './with-person.js'

function readJsonl(file) {
  try {
    return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  } catch { return [] }
}

// 她自己的经历（自己的时间写的）：走 loadAll，id 和后记都与 self-experience 一致
// 她封存了的不进这里：被问到"你自己"时不该把她不想再提的事翻出来
export function loadExperiences(dir) {
  return openRows(dir).map(itemOf)
}

const openRows = (dir) => loadAll(dir).filter((r) => !r.sealed)

function itemOf(r) {
  const notes = afterwards(r).map((l) => l.thought)
  const updated = refsUpdatedOf(r)
  return {
    id: r.id,
    at: r.at || r.day || '',
    kind: r.kind || '其它',
    text: clipText(String(r.then.text || ''), 400),
    thought: clipText(String(r.then.thought || ''), 200),
    later: (r.later || []).map((l) => String(l.thought || '')).join(' '),
    ...(notes.length ? { laterNotes: notes } : {}),
    ...(updated.length ? { refsUpdated: updated } : {}),
    ...(happenedOn(r) ? { happened: happenedOn(r), day: r.day } : {}),
    ...(saidByThem(r) ? { speaker: 'user' } : {}),
    origin: 'own-time',
    author: 'self'
  }
}

// 她的日记（可能提到别人，默认只在主人私聊用）
export function loadDiaries(dir) {
  return readJsonl(path.join(dir, 'autobiography.jsonl')).map((r) => ({
    id: 'diary_' + (r.day || '') + '_' + String(r.time || '').replace(/:/g, ''),
    at: r.day || '',
    kind: '日记',
    text: clipText(String(r.event || r.text || ''), 400),
    thought: '',
    origin: 'diary',
    author: 'self'
  })).filter((r) => r.text)
}

export function recall(dir, query, { includeDiary = false, limit = 4, minOverlap = 1, minRatio = 0.6, mode = 'strict' } = {}) {
  const rowOf = new Map(openRows(dir).map((r) => [itemOf(r), r]))
  const pool = [...rowOf.keys()].concat(includeDiary ? loadDiaries(dir) : [])
  const q = String(query || '')
  const parsed = queryTerms(q)
  const required = requiredOverlap(parsed, { mode, minOverlap, minRatio })
  const units = contentUnits(q)
  const scored = pool.map((r) => { const text = [r.text, r.thought, r.later || ''].join(' '); return { r, score: q ? matchedTerms(parsed.terms, text).size : 0, cover: q ? coverage(units, text) : 0 } })
    // 与 self-experience 同一口径：strict 要求意思被接住至少 MIN_COVER
    .filter((x) => (!q ? true : mode === 'loose' ? x.score >= required : x.score >= minOverlap && x.cover >= MIN_COVER))
    .sort((a, b) => (b.score - a.score) || (String(b.r.at).localeCompare(String(a.r.at))))
  const out = [], seen = new Set()
  for (const x of scored) {
    // 比全文：条目里的正文截到 400 字，开头一样、后头不同的两件事不能只留一件
    const text = rowOf.get(x.r)?.then.text ?? x.r.text
    if (seen.has(text)) continue
    seen.add(text)
    out.push(x.r)
    if (out.length >= limit) break
  }
  return out.map((r) => withTwin(r, rowOf))
}

// 同一句记过不止一次的只摆一条。没摆的那几条里，后来又改了主意的，把最近改的那一笔附上，不然取消了也看不出
function withTwin(item, rowOf) {
  const own = rowOf.get(item)
  if (!own) return item
  const others = [...rowOf.values()].filter((row) => row !== own && row.then.text === own.then.text)
    .map((row) => ({ twin: row, last: afterwards(row).at(-1) })).filter((x) => x.last)
  const { twin, last } = byTime(others, (x) => x.last).at(-1) || {}, mine = afterwards(own).at(-1)
  if (!twin || last.thought === mine?.thought) return item
  // 两条都改过主意的，说清哪个在后：一条说照常、一条说取消，不说先后就不知道该信哪句。正着反着排都一样的才算分得出
  const [first, other] = mine ? [[mine, last], [last, mine]].map((pair) => byTime(pair)[0]) : []
  return { ...item, sameTextLater: { id: twin.id, day: twin.day || localDay(twin.at), laterNotes: afterwards(twin).map((l) => l.thought), ...(first && first === other ? { newer: first === mine } : {}) } }
}

function twinHint(twin, lang, maxChars) {
  const hint = laterHint(twin?.laterNotes, lang, maxChars, false, { true: 'after', false: 'before' }[twin?.newer])
  if (!hint) return ''
  const day = /^\d{4}-\d\d-\d\d$/.test(twin.day) && !Number.isNaN(Date.parse(twin.day)) ? twin.day.slice(5) : ''
  return lang === 'en' ? ' (also written ' + (day || 'another time') + '; ' + hint.slice(2) : '（' + (day || '另有一次') + ' 也记过这句，' + hint.slice(1)
}

const titleOf = (items, lang) => Array.isArray(items) && items.some((r) => r?.speaker === 'user')
  ? (lang === 'en' ? '[Your memories ("' + SAID.en + '" marks their words; the rest is yours)]' : '【我的记忆（「' + SAID.zh + '」是对方的话，别的是我的）】')
  : (lang === 'en' ? '[Your own memories (yours, not something someone told you)]' : '【我的记忆（我自己的，不是谁告诉我的）】')

export function renderBlock(items, { lang = 'zh', title = titleOf(items, lang), maxChars = 320 } = {}) {
  if (!items || !items.length || maxChars < 1) return ''
  const thoughtOf = (s) => (lang === 'en' ? ' (thought then: ' + s + ')' : '（当时想：' + s + '）')
  const clip = (s) => clipText(s, maxChars - 1) + '…'
  const lines = [title], shown = []
  let skipped = false
  for (const r of items) {
    const wrote = r.day || localDay(r.at), short = (day) => (!r.happened || r.happened.slice(0, 4) === wrote.slice(0, 4) ? day.slice(5, 10) : day)
    const when = r.happened ? toldOn(short(wrote), short(r.happened), lang) : short(wrote)
    const lead = '- ' + (when ? when + ' ' : '') + theirWords(r.speaker === 'user', lang), text = String(r.text), head = lead + clipShown(text, 70)
    const thought = r.thought ? thoughtOf(clipShown(String(r.thought), 40)) : ''
    const later = (n, lastOnly) => (laterHint(r.laterNotes, lang, n, lastOnly) || laterHint([r.later], lang, n)) + twinHint(r.sameTextLater, lang, n)
    const long = later()
    if (!long) {
      const now = joinLines(lines), next = joinLines([...lines, head + thought])
      if (next.length > maxChars) return now.length <= maxChars && now.length + 2 > maxChars ? now : clip(next)
      shown.push([lines.push(head + thought) - 1, r])
      continue
    }
    // 后来那笔一定跟着原话。放不下先省「当时想」，再把后来那笔缩短，还不行这条就不递：只剩前半句，取消了的约会看着还在。
    // 原话也缩短的，后来几笔得一笔不少：两头都省，中间那笔「取消了」就看不出来
    const brief = lead + clipShown(text, 30)
    const line = [head + thought + long, head + long, head + later(60), head + later(24), brief + later(Infinity), head + later(24, true)].find((s) => joinLines([...lines, s]).length <= maxChars)
    if (line) shown.push([lines.push(line) - 1, r])
    else skipped = true
  }
  if (skipped && joinLines([...lines, '…']).length <= maxChars) lines.push('…')
  // 「依据后来有更新」最后才加，只用剩下的字数：不挤掉原话，也不少摆一条
  for (const [i, r] of shown) {
    const line = lines[i]
    lines[i] += basisHint(r.refsUpdated, lang)
    if (joinLines(lines).length > maxChars) lines[i] = line
  }
  const out = joinLines(lines)
  return out.length <= maxChars ? out : clip(out)
}
