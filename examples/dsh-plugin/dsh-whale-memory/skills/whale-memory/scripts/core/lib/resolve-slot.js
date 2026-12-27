// 只处理宿主已授权、明确标注的单值事实。没有文件访问、自动抽取、权威排序或隐式恢复。
// 查询视角 = 当前权限下、截至 knownAt 得知的材料，对 validAt 时点能作出的判断。
import { parseTime } from './instant.js'

const label = s => typeof s === 'string' && s.trim() !== ''
const coordinate = obj => label(obj?.scope) && label(obj.subject) && label(obj.slot)
const ms = stamp => parseTime(stamp)?.ms
const unknown = (reason, evidence = []) => ({ status: 'unknown', reason, evidence })
const invalid = () => unknown('invalid')
const compare = (a, b) => a.recorded - b.recorded || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

function decode(event, recorded, start) {
  const { id, kind, source, value, at, validFrom = at, validUntil, supersedes, target } = event
  if (!label(id) || !label(source)) return null
  const end = validUntil === undefined ? Infinity : ms(validUntil)
  if (!(start < end)) return null
  const common = { id, source, at, validFrom, kind, recorded, start, end, ...(validUntil === undefined ? {} : { validUntil }) }
  if (kind === 'withdraw') {
    if (!label(target) || value !== undefined || supersedes !== undefined || validUntil !== undefined) return null
    return { ...common, targets: [target] }
  }
  if (!['confirm', 'deny', 'proposal'].includes(kind) || !label(value) || target !== undefined) return null
  if (supersedes !== undefined && (kind === 'proposal' || !Array.isArray(supersedes))) return null
  const targets = Array.from(supersedes || [])
  if (!targets.every(label) || new Set(targets).size !== targets.length) return null
  return { ...common, value, targets }
}

// 同时刻的两条记录也能有显式方向，必须把环与缺口排除。线性遍历，不递归追长链。
function closed(pool) {
  const counts = new Map()
  const dependents = new Map()
  const ready = []
  for (const row of pool.values()) {
    counts.set(row.id, row.targets.length)
    if (!row.targets.length) ready.push(row.id)
    for (const id of row.targets) {
      const target = pool.get(id)
      if (!target || target.recorded > row.recorded || !['confirm', 'deny'].includes(target.kind)) return false
      if (!dependents.has(id)) dependents.set(id, [])
      dependents.get(id).push(row.id)
    }
  }
  for (let i = 0; i < ready.length; i++) for (const id of dependents.get(ready[i]) || []) {
    const left = counts.get(id) - 1
    counts.set(id, left)
    if (!left) ready.push(id)
  }
  return ready.length === pool.size
}

export function resolveSlot(events, question) {
  if (!Array.isArray(events) || !coordinate(question)) return invalid()
  const known = ms(question.knownAt)
  const valid = ms(question.validAt === undefined ? question.knownAt : question.validAt)
  if (known === undefined || valid === undefined) return invalid()
  // 例如宿主只拿到了 Top K、发生撤权后缺少完整重建，都不能假装事实全集仍在。
  if (question.coverage !== 'complete') return unknown('incomplete')
  const pool = new Map()
  for (const event of events) {
    if (!coordinate(event)) return invalid()
    if (event.scope !== question.scope || event.subject !== question.subject || event.slot !== question.slot) continue
    const recorded = ms(event.at)
    if (recorded === undefined) return invalid()
    if (recorded > known) continue
    const start = event.validFrom === undefined ? recorded : ms(event.validFrom)
    if (start === undefined) return invalid()
    const row = decode(event, recorded, start)
    if (!row || pool.has(row.id)) return invalid()
    pool.set(row.id, row)
  }
  // 先检查截至 knownAt 已知的同一字段的全部声明。若先消去尚未生效的取代边，
  // 两个相互取代的错误声明只需错开生效时刻，就能伪装成一条有效确认。
  if (!closed(pool)) return unknown('unresolved')
  // 已知但还没生效的预告可以被提前取消。只在被当期事件点名时保留其出处，
  // 不启动预告自己的取代边。若它从未生效，过了原计划的日期也不能追溯废止其他记录。
  const applied = new Map()
  const ended = new Map()
  const byStart = [...pool.values()].sort((a, b) => a.start - b.start || compare(a, b))
  for (const row of byStart) {
    if (row.start > valid) break
    const cut = ended.get(row.id)
    if (cut && pool.get(cut[0]).start < row.start) continue
    applied.set(row.id, row)
    // 生效过的取代永久结束旧版本。新版本过期、被撤销或再被取代都不自动恢复旧版本。
    for (const id of row.targets) {
      if (!ended.has(id)) ended.set(id, [])
      ended.get(id).push(row.id)
    }
  }
  if (!applied.size) return unknown('missing')
  for (const id of ended.keys()) if (!applied.has(id) && pool.has(id)) {
    applied.set(id, { ...pool.get(id), targets: [] })
  }
  const ordered = [...applied.values()].sort(compare)
  const positive = new Set()
  const negative = new Set()
  const evidence = ordered.map(row => {
    const { id, source, kind, at, validFrom, validUntil, targets } = row
    const ref = { id, source, kind, at, validFrom,
      ...(validUntil === undefined ? {} : { validUntil }),
      ...(targets.length ? { targets } : {}) }
    if (kind === 'withdraw') return { ...ref, state: 'action' }
    // 只返回历史出处和关系，不把旧值、提议重新混进现行值。
    if (ended.has(id)) return { ...ref, state: 'ended', endedBy: ended.get(id) }
    if (row.end <= valid) return { ...ref, state: 'expired' }
    if (kind === 'proposal') return { ...ref, state: 'proposed' }
    const values = kind === 'confirm' ? positive : negative
    values.add(row.value)
    return { ...ref, state: 'active', value: row.value }
  })
  const [value] = positive
  if (positive.size > 1 || negative.has(value)) return { status: 'conflict', evidence }
  if (positive.size === 1) return { status: 'known', value, evidence }
  if (negative.size) return unknown('denied', evidence)
  if (evidence.some(row => row.state === 'expired' && row.kind !== 'proposal')) return unknown('expired', evidence)
  if (evidence.some(row => row.state === 'action')) return unknown('withdrawn', evidence)
  return unknown('proposal', evidence)
}
