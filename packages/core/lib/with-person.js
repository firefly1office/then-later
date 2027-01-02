// 跟谁：一条经历是跟哪几个人的，写在 then.state.personId 里。一个人写一个编号，几个人都在场就写一列。
// 库不猜是谁：没写的就是没写，按人翻的时候不会出来。
import { dayOf, timeOf } from './as-of.js'
import { parseTime } from './instant.js'
import { inputError } from './write-receipt.js'

// 编号一律当字符串，两头的空格去掉。存 42、查 '42' 要是对不上，交回的空表跟「没有」分不出来
const named = (one) => (typeof one === 'string' || typeof one === 'number') && String(one).trim() !== ''
export const peopleOf = (value) => [...new Set([].concat(value ?? []).filter(named).map((one) => String(one).trim()))]

/** 要翻跟谁的，写全了没有。空的多半是宿主没取到编号：丢掉它，就成了只看剩下那几个，会多交。 */
export const allNamed = (value) => {
  if (!Array.isArray(value)) return named(value)
  // every 跳过空位；从原型上读到的名字也不是调用方填的。
  for (let i = 0; i < value.length; i++) if (!Object.hasOwn(value, i) || !named(value[i])) return false
  return value.length > 0
}

// loadAll 交回的行，状态在 then.state；交给 allows 的行，状态直接在 state。后两处是旧写法
export const peopleIn = (row) => {
  const state = row?.then?.state ?? row?.state
  for (const value of [state?.personId, state?.person, row?.personId]) {
    const people = peopleOf(value)
    if (people.length) return people
  }
  return []
}

/** 是不是跟这个人的。给了几个人，就要他们都在场，免得把一个人的事递给另一个。 */
export function withPeople(personId) {
  const asked = allNamed(personId) ? peopleOf(personId) : []
  if (!asked.length) throw inputError('The person to look for cannot be blank, and neither can any name in a list; leave it out to read everyone\'s.（要翻跟谁的，不能写成空的，一列里也不能夹着空的；想看全部就别写。）')
  return (row) => { const there = peopleIn(row); return asked.every((one) => there.includes(one)) }
}

/** 翻跟这个人的时，旁边可以附带哪些：跟这个人的，和没写跟谁的（多半是她自己的草稿）。写明了是别人的不带；
 * 旧格式的行换成现在的样子时没留下人名，说不准是谁的，也不带。导出不用这条，那边从严。 */
export const besides = (isWith) => (row) => isWith(row) || (!row.legacy && !peopleIn(row).length)

// 旧行内的后记可以没写编号；写了就得属于这条经历。默认读出来的已经在 self-experience 的 laterNotes 挑过，
// 这里管的是按人导出全量那一路。ids：这条经历认得的全部编号；同一编号记过两行的，旧编号不止一个
export const ownNotes = (row, ids = new Set([row.id, row.formerId])) => {
  const belongs = note => !note?.id || ids.has(note.id)
  return row.later?.every(belongs) ? row.later : row.later?.filter(belongs)
}

/** 按人挑行。不传 personId 就原样交回；null 不算没传，多半是宿主没取到编号。 */
export const onlyPeople = (rows, personId) => personId === undefined ? rows : rows.filter(withPeople(personId))

/** 事情发生的时间：宿主写了 state.at 按它，没写按记下的时间。 */
export const happenedAt = (row) => timeOf(row?.then?.state?.at) ?? timeOf(row?.at) ?? 0

// 时间末尾写的时区，差世界时几分钟：Z 和 +00:00 是 0，没写是 null
const zoneOf = (at) => {
  const [, zone, hours, minutes = 0] = /[T ].*(Z|([+-]\d{2})(?::?(\d{2}))?)$/i.exec(at) || []
  return !zone ? null : !hours ? 0 : Number(hours) * 60 + (zone[0] === '-' ? -minutes : Number(minutes))
}

// 写着的时间指的是哪天：只写日子的就是那天，宿主照自己时区写的按它写的那天，写世界时的换成本机那天。没有的日子（2 月 30 日）不算
export const dayNamed = (at) => {
  const date = /^(\d{4}-\d{2}-\d{2})(?:$|[T ])/.exec(typeof at === 'string' ? at : '')?.[1]
  if (!date || !parseTime(date + 'T00:00Z') || timeOf(at) === null) return null
  return zoneOf(at) === 0 ? dayOf(timeOf(at)) : date
}

/** 事情是哪天的。跟记下那天是同一天就给 null：补记旧事的才要另说一声，不然光看记下的日子，先后是反的。 */
export function happenedOn(row) {
  const at = row?.then?.state?.at, day = dayNamed(at)
  if (!day || day === row.day) return null
  // row.day 是机器那边的日子，宿主可能照用户的时区写：机器在世界时，北京零点刚过的事，两边差一天。
  // 所以写了时区的，把记下那刻换到同一个时区再比，是同一天就不是补记
  const zone = zoneOf(at), wrote = timeOf(row.at)
  if (zone === null || wrote === null) return day
  const there = zone ? new Date(wrote + zone * 60000).toLocaleDateString('sv-SE', { timeZone: 'UTC' }) : dayOf(wrote)
  return day === there ? null : day
}

/** 按事情发生的先后排，最新的在最后：前后说法不一样时，模型容易照最后看到的那条做。 */
export const inOrder = (rows) => [...rows].sort((a, b) => happenedAt(a) - happenedAt(b))

/** 一样像的几件，后发生的排前头。跟 inOrder、lastMentionOf 是同一个先后：按写下的时刻比，补记的旧事会被当成最新，
 * 同一毫秒写下的几件又会把头一件当成最新。重复的行排在最后。 */
export function newestFirst(rows) {
  const place = new Map(inOrder(rows.filter((row) => !row.duplicateOf)).map((row, i) => [row.id, i]))
  return (a, b) => (place.get(b.id) ?? -1) - (place.get(a.id) ?? -1)
}

/** 跟这个人最近的几件。旧库里重复的行只算一件。 */
export const latestWith = (rows, personId, limit) => (limit > 0 ? inOrder(onlyPeople(rows, personId).filter((row) => !row.duplicateOf)).slice(-limit) : [])

// 名字拆开比：汉字一个一个比，别的文字一个词一个词比
const bits = (name) => name.normalize('NFKC').toLowerCase().match(/\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu) ?? []
const alike = (a, b) => a === b || (Math.min(a.length, b.length) > 1 && (a.startsWith(b) || b.startsWith(a)))

/** 名字写得不一样，一条都翻不到时用：写过的人里头，跟要找的沾边的那几个，最近打过交道的在前。只提沾边的，不把所有人报一遍。 */
export function similarPeople(rows, personId, limit = 5) {
  const asked = peopleOf(personId)
  const wanted = asked.flatMap(bits)
  const people = new Set(inOrder(rows).reverse().flatMap(peopleIn))
  return [...people].filter((one) => !asked.includes(one) && bits(one).some((bit) => wanted.some((want) => alike(bit, want)))).slice(0, limit)
}
