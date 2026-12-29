// 专给受信宿主使用。调用者负责“这是一条确认 / 取代”的语义，
// 这里只绑定本次可见的原话，既不解析正文，也不从 MCP 接收这些标注。
import { parseTime } from './instant.js'
import { projectRecord } from './search-core.js'
import { resolveSlot } from './resolve-slot.js'
import { jsonText } from './stored-lines.js'
import { BASIS_LIMITS } from './direct-basis.js'

const label = s => typeof s === 'string' && s.trim() !== ''
export function currentProblem(request, asOf) {
  if (!parseTime(asOf)) return ['asOf', 'a full timestamp with time zone for current', '查询 current 时需要带时区的完整时间']
  if (!request || typeof request !== 'object' || Array.isArray(request)) return ['current', 'an object', '对象']
  for (const key of ['scope', 'subject', 'slot']) {
    if (!label(request[key])) return ['current.' + key, 'a nonblank string', '非空白字符串']
  }
  if (request.chatKey != null && typeof request.chatKey !== 'string') return ['current.chatKey', 'a string or null', '字符串或 null']
  if (!['complete', 'partial'].includes(request.coverage)) return ['current.coverage', 'complete or partial', 'complete 或 partial']
  if (!Array.isArray(request.events)) return ['current.events', 'an array', '数组']
  if (request.validAt !== undefined && !parseTime(request.validAt)) return ['current.validAt', 'a full timestamp with time zone', '带时区的完整时间']
  if (!Number.isSafeInteger(request.maxChars) || request.maxChars < BASIS_LIMITS.min || request.maxChars > BASIS_LIMITS.max) {
    const range = BASIS_LIMITS.min + '–' + BASIS_LIMITS.max
    return ['current.maxChars', 'an integer in ' + range, range + ' 之间的整数']
  }
  return null
}

export function validCurrent(request, asOf) {
  return !currentProblem(request, asOf)
}

const unknown = reason => ({ status: 'unknown', reason, evidence: [] })

export function currentEvidence(result, rows, request, asOf) {
  if (request.coverage !== 'complete') return unknown('incomplete')
  const { scope, subject, slot, validAt, maxChars, events, chatKey = null } = request
  const known = parseTime(asOf).ms
  const anchors = new Set()
  const present = new Set()
  for (const item of result.items) {
    for (const r of item.records) if (!r.truncated) {
      anchors.add(r.id)
      present.add(r.id)
    }
    for (const r of item.after || []) present.add(r.id)
  }
  if (!anchors.size) return unknown('missing')
  const byId = new Map()
  for (const row of rows) {
    if ((row.chatKey ?? null) !== chatKey || row.then.state?.speaker === 'assistant') continue
    byId.set(row.id, byId.has(row.id) ? null : row)
  }
  const mapped = []
  const sources = new Map()
  let anchored = false
  for (const e of events) {
    // 先按原始来源过滤。被封存、撤回、无权看到的绑定和根本没给绑定等价。
    if (!e || !byId.has(e.source)) continue
    if (e.scope !== scope || e.subject !== subject || e.slot !== slot) continue
    const row = byId.get(e.source)
    const time = parseTime(e.at)
    if (!time) return unknown('invalid')
    if (time.ms > known) continue
    const written = parseTime(row?.at)
    if (!written || time.ms < written.ms) return unknown('unresolved')
    if (!sources.has(row.id)) sources.set(row.id, projectRecord(row))
    const source = sources.get(row.id)
    // 只核对原话中的取值，不把“出现过这些字”当作真实性证明。错配或晚到的标注不能带入历史。
    if (e.kind !== 'withdraw' && (!label(e.value) || !source.fields.some(f =>
      f.kind !== 'quoteSource' && (f.laterIndex === undefined || (f.laterAt && parseTime(f.laterAt).ms <= time.ms)) &&
      f.text.includes(e.value)))) return unknown('unresolved')
    mapped.push(e)
    if (anchors.has(row.id)) anchored = true
  }
  if (!anchored) return unknown('missing')
  const verdict = resolveSlot(mapped, { scope, subject, slot, knownAt: asOf, validAt, coverage: 'complete' })
  if (!verdict.evidence.length) return verdict
  if (!verdict.evidence.some(e => anchors.has(e.source))) return unknown('missing')
  // 主文已经完整交过的只定位，不复制。编号必须指向这次返回的主文、依据块或本块原话。
  const earlier = new Set(result.basis?.sources?.map(r => r.id))
  const included = new Set()
  const originals = []
  let minimum = 0
  for (const { source: id } of verdict.evidence) {
    minimum += 20
    if (minimum > maxChars) return unknown('budget')
    if (included.has(id)) continue
    included.add(id)
    const { meta, fields } = sources.get(id)
    const entry = { id, when: meta.when, speaker: meta.speaker }
    if (present.has(id)) originals.push({ ...entry, inText: true })
    else if (earlier.has(id)) originals.push({ ...entry, inBasis: true })
    else {
      for (const f of fields) minimum += f.text.length / 2
      if (minimum > maxChars) return unknown('budget')
      originals.push({ ...entry, fields })
    }
  }
  const current = { ...verdict, sources: originals }
  const json = jsonText({ current }, 1)
  return json.length > 2 * maxChars || [...json].length > maxChars ? unknown('budget') : current
}
