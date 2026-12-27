// 查询与结构化时效判断共用带时区的完整时点。禁止按本地时区猜测或接受溢出的日历日期。
const TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/

export function parseTime(value) {
  if (typeof value !== 'string') return null
  const match = TIME.exec(value)
  if (!match) return null
  const [, ys, mos, ds, hs, mis, ss = '0', fraction = '', zone] = match
  const year = Number(ys)
  const month = Number(mos)
  const day = Number(ds)
  const hour = Number(hs)
  const minute = Number(mis)
  const second = Number(ss)
  const millisecond = Number(fraction.padEnd(3, '0') || 0)
  const offsetHour = zone === 'Z' ? 0 : Number(zone.slice(1, 3))
  const offsetMinute = zone === 'Z' ? 0 : Number(zone.slice(4, 6))
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59 ||
    offsetHour > 14 || offsetMinute > 59 || (offsetHour === 14 && offsetMinute !== 0)) return null
  const offset = zone === 'Z' ? 0 : (zone[0] === '+' ? 1 : -1) * (offsetHour * 60 + offsetMinute)
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  date.setUTCHours(hour, minute, second, millisecond)
  const ms = date.getTime() - offset * 60000
  const roundTrip = new Date(ms + offset * 60000)
  const same = roundTrip.getUTCFullYear() === year && roundTrip.getUTCMonth() + 1 === month &&
    roundTrip.getUTCDate() === day && roundTrip.getUTCHours() === hour && roundTrip.getUTCMinutes() === minute &&
    roundTrip.getUTCSeconds() === second && roundTrip.getUTCMilliseconds() === millisecond
  return same ? { raw: value, ms, zone } : null
}
