// 回顾材料：把这几天发生过的整理出来，给她写回想用
// 只列事实——写下了什么、改过什么想法、感觉怎么变的、哪些事想通或放下了、哪些还没弄完
// 不调模型、不下结论、不替她归纳；她封存了的不列。要不要写回想、从哪几件事想到的，由她定
import { loadAll } from './self-experience.js'
import { parseAsOf, dayOf, localDay, writtenOn } from './as-of.js'
import { afterwards, basisHint, joinLines, laterHint, pointTo, quoteHint, saidByThem } from './stored-lines.js'
import { refsUpdatedOf } from './refs-updated.js'
import { happenedOn } from './with-person.js'

// 后来写过的几句，连同结掉时的备注：早先就写过「取消了」的，得跟着那件事一起递
const laterNotes = (row) => {
  const later = afterwards(row).map((l) => l.thought)
  return later.length ? { laterNotes: later } : {}
}
const snippet = (s, n = 40) => { const c = [...String(s || '')]; return c.length > n ? c.slice(0, n).join('') + '…' : c.join('') }

// days：往回看几天（1–366）；asOf：以那一刻为"今天"往回看（只看那时的她）
export function recap(dir, { days = 7, asOf = null, now = new Date() } = {}) {
  if (!Number.isInteger(days) || days < 1 || days > 366) throw new Error('days must be an integer from 1 to 366.（days 要是 1 到 366 之间的整数。）')
  const cut = parseAsOf(asOf)
  const end = cut === null ? now.getTime() : cut
  // 按自然日：含"今天"在内往回 days 天，从那天本地零点算起
  const e = new Date(end)
  const start = new Date(e.getFullYear(), e.getMonth(), e.getDate() - (days - 1)).getTime() - 1
  const within = (at) => { const t = Date.parse(String(at || '')); return Number.isFinite(t) && t > start && t <= end }
  const rows = loadAll(dir, { asOf: cut === null ? null : asOf }).filter((r) => !r.sealed)
  const head = (r) => ({
    id: r.id, day: r.day || localDay(r.at), text: snippet(r.then.text),
    ...(r.then.quote?.text ? { hasQuote: true } : {}),
    ...(happenedOn(r) ? { happened: happenedOn(r) } : {}),
    ...(saidByThem(r) ? { speaker: 'user' } : {})
  })

  const written = rows.filter((r) => within(r.at)).map((r) => ({ ...head(r), kind: r.kind, feeling: r.then.feeling || [], refs: r.then.refs || [] }))
  const revised = []
  const feelingShifts = []
  for (const r of rows) {
    const inRange = (r.later || []).filter((l) => within(l.at))
    for (const l of inRange) revised.push({ ...head(r), thought: String(l.thought || ''), feeling: l.feeling || [], at: l.at, laterDay: l.day || localDay(l.at) })
    const felt = [...inRange].reverse().find((l) => Array.isArray(l.feeling) && l.feeling.length)
    if (felt) feelingShifts.push({ ...head(r), then: r.then.feeling || [], now: felt.feeling, laterDay: felt.day || localDay(felt.at) })
  }
  const settled = []
  const reopened = []
  for (const r of rows) {
    const st = r.unfinishedState
    if (!st || !within(st.at)) continue
    const item = { ...head(r), unfinished: r.then.unfinished, choice: st.choice, stateDay: st.day }
    if (st.choice === 'reopen') reopened.push(item)
    else settled.push({ ...item, ...laterNotes(r) })
  }
  const open = rows.filter((r) => r.then.unfinished && !(r.unfinishedState && (r.unfinishedState.choice === 'done' || r.unfinishedState.choice === 'shelved')))
  // 没弄完的不管多早都列，后来的想法只列这几天的
  const stillOpen = open.slice(-5).map((r) => {
    const updated = refsUpdatedOf(r)
    return { ...head(r), unfinished: r.then.unfinished, ...laterNotes(r), ...(updated.length ? { refsUpdated: updated } : {}) }
  })
  const more = open.length - stillOpen.length

  return { from: dayOf(start + 1), to: dayOf(end), days, written, revised, feelingShifts, settled, reopened, stillOpen, ...(more ? { stillOpenMore: more } : {}) }
}

// 回顾的文字：zh（默认，原样不变）/ en。只换库写的字，她写下的原样放进去
const TEXT = {
  zh: {
    head: (rc) => '【这几天（' + rc.from + ' ~ ' + rc.to + '）】', at: (x) => pointTo(x, 'zh') + '（' + x.id + '）', sep: '、',
    quiet: '这几天没有新写下的，也没有改过想法。',
    written: (n) => '写下了 ' + n + ' 件：', felt: ' 当时的感觉：', lookBack: '（这是一条回想）',
    revised: '回头想过的：', wrote: (day, thought) => ' → ' + day + ' 写了「' + thought + '」',
    shifts: '感觉变了的：', unwritten: '没写', shift: (then, day, now) => '：当时 ' + then + ' → ' + day + ' ' + now,
    settled: '有了决定的：', done: '想通了', shelved: '先放下了', reopened: '又拾起来的：', state: (u, word, day, id) => '「' + u + '」' + word + '（' + day + '，' + id + '）',
    open: '还没弄完的：', item: (u, id) => '「' + u + '」（' + id + '）', more: (n) => '另有 ' + n + ' 件，这里没列出。',
    tail: '（这些是记录，不是结论。想写一条回想，就用 write --kind 回想 --refs 带上你想到的那几条 id；不想写也可以。）'
  },
  en: {
    head: (rc) => '[The last few days (' + rc.from + ' ~ ' + rc.to + ')]', at: (x) => pointTo(x, 'en') + ' (' + x.id + ')', sep: ', ',
    quiet: 'Nothing new was written in these days, and no view changed.',
    written: (n) => 'Written down (' + n + '):', felt: ' Felt then: ', lookBack: ' (this is a look-back)',
    revised: 'Thought about again:', wrote: (day, thought) => ' → ' + day + ' wrote "' + thought + '"',
    shifts: 'Feelings that changed:', unwritten: 'not written', shift: (then, day, now) => ': then ' + then + ' → ' + day + ' ' + now,
    settled: 'Decided:', done: ' figured out', shelved: ' set aside', reopened: 'Picked up again:', state: (u, word, day, id) => '"' + u + '"' + word + ' (' + day + ', ' + id + ')',
    open: 'Still unfinished:', item: (u, id) => '"' + u + '" (' + id + ')', more: (n) => n + ' more, not listed here.',
    tail: '(These are records, not conclusions. To write a look-back, use write --kind look-back --refs with the ids you have in mind. Leaving it is fine too.)'
  }
}

export function renderRecap(rc, { lang = 'zh' } = {}) {
  const L = TEXT[lang === 'en' ? 'en' : 'zh']
  // 英文的结尾教人写 --kind look-back，英文里就也认它
  const lookBack = (x) => x.kind === '回想' || (L === TEXT.en && x.kind === 'look-back')
  const at = x => L.at(x) + quoteHint(x.hasQuote, lang)
  const lines = [L.head(rc)]
  const empty = !rc.written.length && !rc.revised.length && !rc.settled.length && !rc.reopened.length
  if (empty) lines.push(L.quiet)
  if (rc.written.length) {
    lines.push(L.written(rc.written.length))
    for (const x of rc.written) lines.push('- ' + at(x) + (x.feeling.length ? L.felt + x.feeling.join(L.sep) : '') + (lookBack(x) ? L.lookBack : ''))
  }
  if (rc.revised.length) {
    lines.push(L.revised)
    for (const x of rc.revised) lines.push('- ' + at(x) + L.wrote(x.laterDay, snippet(x.thought, 60)))
  }
  if (rc.feelingShifts.length) {
    lines.push(L.shifts)
    for (const x of rc.feelingShifts) lines.push('- ' + at(x) + L.shift(x.then.length ? x.then.join(L.sep) : L.unwritten, x.laterDay, x.now.join(L.sep)))
  }
  if (rc.settled.length) {
    lines.push(L.settled)
    for (const x of rc.settled) lines.push('- ' + L.state(x.unfinished, x.choice === 'done' ? L.done : L.shelved, x.stateDay, x.id) + writtenOn(x.day, lang) + laterHint(x.laterNotes, lang))
  }
  if (rc.reopened.length) {
    lines.push(L.reopened)
    for (const x of rc.reopened) lines.push('- ' + L.state(x.unfinished, '', x.stateDay, x.id) + writtenOn(x.day, lang))
  }
  if (rc.stillOpen.length) {
    lines.push(L.open)
    for (const x of rc.stillOpen) lines.push('- ' + L.item(x.unfinished, x.id) + writtenOn(x.day, lang) + laterHint(x.laterNotes, lang) + basisHint(x.refsUpdated, lang))
    if (rc.stillOpenMore) lines.push('- ' + L.more(rc.stillOpenMore))
  }
  lines.push(L.tail)
  return joinLines(lines)
}
