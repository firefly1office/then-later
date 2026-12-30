// 只收本次 searchMemory 已经做过权限检查、出处闭包与白名单投影的行。
// 不碰文件，不读反向引用，不把相似内容连起来，不跟着出处再找出处。
import { projectRecord } from './search-core.js'
import { jsonText } from './stored-lines.js'

export const BASIS_LIMITS = Object.freeze({ min: 128, max: 8000 })

// 保守按 MCP 的可读 JSON 计费，连键名、缩进、转义、换行一起算。外层 RPC 的传输字节另计。
function fits(basis, budget) {
  const text = jsonText({ basis }, 1)
  return text.length <= budget || (text.length <= 2 * budget && [...text].length <= budget)
}

export function directBasis(items, rows, budget) {
  const present = new Set()
  const anchors = []
  for (const group of items) {
    for (const record of group.records) {
      if (!record.truncated) present.add(record.id)
      anchors.push(record)
    }
    for (const record of group.after || []) present.add(record.id)
  }
  const byId = new Map()
  for (const row of rows) byId.set(row.id, byId.has(row.id) ? null : row)
  const edges = []
  const sources = []
  const seen = new Set()
  // 预算不够时整份退回，绝不单截肯定句、藏住末尾的否定或只给最后一条后记。
  const partial = reason => ({ scope: 'direct', delivery: 'partial', reason,
    ...(anchors.some(record => record.refsUpdated?.some(p => !p.through)) ? { newer: true } : {}) })
  let lowerBound = 0
  for (const anchor of anchors) {
    const row = byId.get(anchor.id)
    if (!row) return partial('unavailable')
    const refs = row.then.refs
    if (!refs?.length) continue
    if (anchor.truncated || row.then.state?.speaker === 'assistant') return partial('anchor')
    const changes = new Map(anchor.refsUpdated?.filter(p => !p.through).map(p => [p.id, p.count]))
    for (const id of new Set(refs)) {
      const source = byId.get(id)
      if (!source || id === anchor.id || source.then.state?.speaker === 'assistant') return partial('unavailable')
      lowerBound += 20 + (anchor.id.length + id.length) / 2
      if (lowerBound > budget) return partial('budget')
      edges.push({ from: anchor.id, to: id, newerNotes: changes.get(id) || 0 })
      if (seen.has(id)) continue
      seen.add(id)
      const { meta, fields } = projectRecord(source)
      if (!fields.length) return partial('unavailable')
      const entry = { id, when: meta.when, speaker: meta.speaker }
      if (present.has(id)) sources.push({ ...entry, inText: true })
      else {
        for (const field of fields) {
          lowerBound += 15 + field.text.length / 2
          if (lowerBound > budget) return partial('budget')
        }
        sources.push({ ...entry, fields })
      }
    }
  }
  if (!edges.length) return null
  const basis = { scope: 'direct', delivery: 'complete', edges, sources }
  return fits(basis, budget) ? basis : partial('budget')
}
