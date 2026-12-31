// 她自己的记忆：统一读取她自己的经历、日记、自述；按相关度取回
// 匹配口径和 self-experience.recall 是同一套（query-match.js）：虚词不算、长查询要过比例门槛
import { clipText } from './text-boundary.js'
import { localDay } from './as-of.js'
import fs from 'node:fs'
import path from 'node:path'
import { loadAll } from './self-experience.js'
import { queryTerms, requiredOverlap, matchedTerms, contentUnits, coverage, MIN_COVER } from './query-match.js'
import { joinLines, laterHint } from './stored-lines.js'

function readJsonl(file) {
  try {
    return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  } catch { return [] }
}

// 她自己的经历（自己的时间写的）：走 loadAll，id 和后记都与 self-experience 一致
// 她封存了的不进这里：被问到"你自己"时不该把她不想再提的事翻出来
export function loadExperiences(dir) {
  return loadAll(dir).filter((r) => !r.sealed).map((r) => ({
    id: r.id,
    at: r.at || r.day || '',
    kind: r.kind || '其它',
    text: clipText(String(r.then.text || ''), 400),
    thought: clipText(String(r.then.thought || ''), 200),
    later: (r.later || []).map((l) => String(l.thought || '')).join(' '),
    laterNotes: (r.later || []).map((l) => String(l.thought || '')).filter((s) => s.trim()),
    origin: 'own-time',
    author: 'self'
  }))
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
  const pool = loadExperiences(dir).concat(includeDiary ? loadDiaries(dir) : [])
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
    if (seen.has(x.r.text)) continue
    seen.add(x.r.text)
    out.push(x.r)
    if (out.length >= limit) break
  }
  // 同一句记过不止一次的只摆一条。没摆的那条后来改过主意，就把那一笔附上，不然取消了也看不出
  const lastNote = (r) => r.laterNotes?.at(-1)
  return out.map((r) => {
    const twin = pool.filter((x) => x !== r && x.text === r.text && lastNote(x)).sort((a, b) => String(a.at).localeCompare(String(b.at))).at(-1)
    return twin && lastNote(twin) !== lastNote(r) ? { ...r, sameTextLater: { at: twin.at, laterNotes: twin.laterNotes } } : r
  })
}

export function renderBlock(items, { lang = 'zh', title = lang === 'en' ? '[Your own memories (yours, not something someone told you)]' : '【我的记忆（我自己的，不是谁告诉我的）】', maxChars = 320 } = {}) {
  if (!items || !items.length) return ''
  const thought = (s) => (lang === 'en' ? ' (thought then: ' + s + ')' : '（当时想：' + s + '）')
  const lines = [title]
  for (const r of items) {
    const when = (r.day || localDay(r.at)).slice(5, 10)
    const twin = r.sameTextLater
    const later = laterHint(r.laterNotes || [r.later], lang)
      + (twin ? (lang === 'en' ? ' (also written ' : '（') + localDay(twin.at).slice(5, 10) + (lang === 'en' ? '; ' : ' 也记过这句，') + laterHint(twin.laterNotes, lang).replace(/^（| \(/, '') : '')
    const line = '- ' + (when ? when + ' ' : '') + clipText(String(r.text), 70) + (r.thought ? thought(clipText(String(r.thought), 40)) : '') + later
    // 后来那笔放不下，这条就整条不递：只剩前半句，取消了的约会看着还在
    if (later && joinLines([...lines, line]).length > maxChars) {
      if (joinLines([...lines, '…']).length <= maxChars) lines.push('…')
      break
    }
    lines.push(line)
  }
  const out = joinLines(lines)
  return out.length <= maxChars ? out : clipText(out, maxChars - 1) + '…'
}