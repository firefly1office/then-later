// 「翻回那天的自己」用的时间口径：只在这里定义一次
// 「2026-11-15」= 那天本地时间的最后一刻；也接受完整的 ISO 时间
// 没有时间戳的记录无法放到时间线上：截断时一律不算在"那时"里

export function parseAsOf(v) {
  if (v === undefined || v === null || v === '') return null
  if (v instanceof Date) {
    const t = v.getTime()
    if (!Number.isFinite(t)) throw new Error('Invalid as-of time.（as-of 时间不合法。）')
    return t
  }
  const s = String(v).trim()
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (day) {
    const [y, m, d] = [Number(day[1]), Number(day[2]), Number(day[3])]
    // 午夜拨钟时，最后一小时可能重复或不存在。
    const end = new Date(new Date(y, m - 1, d + 1).getTime() - 1)
    if (end.getFullYear() !== y || end.getMonth() !== m - 1 || end.getDate() !== d) throw new Error('as-of date does not exist: ' + s + '（as-of 日期不存在：' + s + '）')
    return end.getTime()
  }
  const t = Date.parse(s)
  if (!Number.isFinite(t)) throw new Error('Cannot parse as-of time: ' + s + ' (use a date like 2026-11-15, or a full ISO time).（as-of 时间看不懂：' + s + '（用 2026-11-15 这样的日期，或完整的 ISO 时间））')
  return t
}

// 这条记录在截断时刻之前（含）发生过吗？until 为 null 表示不截断
export function before(row, until) {
  if (until === null || until === undefined) return true
  const t = Date.parse(String((row && row.at) || ''))
  return Number.isFinite(t) && t <= until
}

export function writtenOn(day, lang) {
  if (!day) return lang === 'en' ? ' (date unknown)' : '（日期不详）'
  return lang === 'en' ? ' (written ' + day + ')' : '（' + day + ' 写的）'
}

export const dayOf = (ms) => new Date(ms).toLocaleDateString('sv-SE')

// 日记和旧记录可能只有日期，按 UTC 零点解析会把它挪到前一天。
export function localDay(at) {
  const s = String(at || '')
  if (s.length <= 10) return s
  const t = Date.parse(s)
  return Number.isFinite(t) ? dayOf(t) : s.slice(0, 10)
}

/** 认不出的时间给 null。1970-01-01 也是时间，不能当成没写。只认文字：写坏成对象的，拿去解析会当场抛错，连累整库读不了 */
export const timeOf = (value) => { const time = typeof value === 'string' ? Date.parse(value) : NaN; return Number.isFinite(time) ? time : null }

// 后来的几笔按写下的先后排。同一刻有人写 +08:00、有人写 Z，按字面排会把先后弄反，最近那句就不是最近的了。
// 只写了日子的，算那天刚开始；前一笔就在那天的，跟在它后面。都认不出的跟着前一笔走，不然会把两头本来排得对的也搅乱。一样早的照原来的次序
export function byTime(notes, noteOf = (x) => x) {
  let last = -Infinity, lastDay
  return notes.map((x, n) => {
    const { at, day } = noteOf(x) || {}, start = /^\d{4}-\d{2}-\d{2}$/.test(day) ? timeOf(day + 'T00:00') : null
    const time = timeOf(at) ?? (start === null || day === lastDay || day === dayOf(last) ? null : start)
    last = time ?? last
    if (time !== null || start !== null) lastDay = start === null ? undefined : day
    return { x, n, t: last }
  }).sort((a, b) => (a.t === b.t ? 0 : a.t - b.t) || a.n - b.n).map((one) => one.x)
}
