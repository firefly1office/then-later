// The host supplies a complete, authorized snapshot for one question.
// Never infer missing links, scope, or identity from the words themselves.
const label = value => typeof value === 'string' && value.trim() !== ''
const tick = value => Number.isSafeInteger(value) && value > 0
const keys = ['person', 'matter', 'aspect']
const coordinates = item => keys.every(key => label(item?.[key]))
const unknown = reason => ({ status: 'unknown', reason, ids: [], items: [] })

/**
 * Deliver the originals of one linear decision, or none. 'intact' describes
 * the chain of evidence, not the truth or present validity of a statement.
 * This function is not an authorization or identity check.
 */
export function revisionEvidence(request) {
  const { query, records, coverage, limit } = request ?? {}
  if (coverage !== 'complete') return unknown('incomplete')
  if (!coordinates(query) || !tick(query.asOf) || !tick(limit) || !Array.isArray(records)) {
    return unknown('invalid')
  }

  const selected = []
  const ids = new Set()
  for (const row of records) {
    // A clearly unrelated row cannot veto the answer. IDs and targets are
    // local to a scope: one source message can affect multiple decisions.
    if (keys.some(key => label(row?.[key]) && row[key] !== query[key])) continue
    if (!tick(row?.seq)) return unknown('invalid')
    if (row.seq > query.asOf) continue
    if (!coordinates(row) || !label(row.speaker)) return unknown('invalid')
    if (row.speaker !== query.person) continue
    if (row.visible === false) return unknown('gap')
    if (row.visible !== undefined && row.visible !== true) return unknown('invalid')
    if (!label(row.id) || ids.has(row.id)) return unknown('invalid')
    ids.add(row.id)
    selected.push(row)
  }
  if (!selected.length) return unknown('empty')

  selected.sort((a, b) => a.seq - b.seq)
  if (selected[0].kind !== 'base' || selected[0].target !== undefined) return unknown('broken')
  for (let i = 1; i < selected.length; i++) {
    const prev = selected[i - 1]
    const next = selected[i]
    if (prev.seq === next.seq || prev.kind === 'cancel' || prev.kind === 'withdraw' ||
        next.target !== prev.id || !['change', 'reference', 'cancel', 'withdraw'].includes(next.kind)) {
      return unknown('broken')
    }
  }
  const last = selected.at(-1)
  if (last.kind === 'withdraw') return unknown('withdrawn')
  if (selected.length > limit) return { ...unknown('limit'), missing: selected.length - limit }

  // No text access until the entire chain fits the delivery budget.
  const items = []
  for (const { id, text } of selected) {
    if (!label(text)) return unknown('unavailable')
    items.push({ id, text })
  }
  return {
    status: last.kind === 'cancel' ? 'cancelled' : 'intact',
    ids: items.map(item => item.id),
    items
  }
}
