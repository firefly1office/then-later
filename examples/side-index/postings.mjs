import { normalizeText, queryTerms, wordTokens } from '../../packages/core/lib/query-match.js'

// 文件里只存数字。散列碰撞最多多取候选，由核心核对原文。散列不是加密。
function key(text) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

function keysOf({ then, later }) {
  const text = [then.text, then.thought, ...(then.feeling || []), then.quote?.text, then.quote?.source,
    ...later.flatMap(note => [note.thought, ...(note.feeling || [])])].join(' ')
  const keys = new Set()
  for (const word of wordTokens(text)) keys.add(key(word))
  // 核心按去掉标点和空格后的相邻码元匹配，不能只切原文里的连续汉字。
  const t = normalizeText(text)
  for (let i = 0; i < t.length; i++) {
    if (!/[a-z]/.test(t[i])) {
      keys.add(key(t[i]))
      if (i && !/[a-z]/.test(t[i - 1])) keys.add(key(t.slice(i - 1, i + 1)))
    }
  }
  return keys
}

export function build(rows) {
  const lists = new Map()
  rows.forEach((row, i) => {
    for (const k of keysOf(row)) {
      if (!lists.has(k)) lists.set(k, [])
      lists.get(k).push(i)
    }
  })
  for (const [k, list] of lists) lists.set(k, Uint32Array.from(list))
  return lists
}

export function candidates({ rows, lists }, query, options) {
  const terms = options.minOverlap ? queryTerms(query).terms : [query]
  const positions = new Set()
  for (const term of terms) {
    for (const i of lists.get(key(term)) || []) positions.add(i)
  }
  // 并集不截断。按可见视图的位置还原文件顺序，同分同刻也和全扫一致。
  return [...positions].sort((a, b) => a - b).map(i => rows[i])
}
