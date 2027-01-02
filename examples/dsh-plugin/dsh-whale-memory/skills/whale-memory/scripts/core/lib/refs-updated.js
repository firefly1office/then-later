// 「依据后来有更新」：一条回想写下之后，它引用的那件事又添了后记。
// 只报事实（添了几条、最近一条是哪天），不判断那条后记有没有推翻什么，也不改任何一条的正文。
// 光选了想通、放下的不算，结掉时写了话的（「取消了」）算一条；哪边的时间读不出来就不报。
// 隔着几层引用到的也看：依据自己没动，依据的依据改了，照样报，并写明隔着哪一条（做法参考「栖」0.44 的依据链，另写的）。

// notes 里严格晚于 at 的那些：{ count, last }，一条都没有返回 null。时间相同时取排在后面的
export function notesSince(notes, at) {
  const from = Date.parse(String(at || ''))
  if (!Number.isFinite(from)) return null
  let count = 0
  let last = null
  let lastMs = from
  for (const note of Array.isArray(notes) ? notes : []) {
    const ms = Date.parse(String((note && note.at) || ''))
    if (!Number.isFinite(ms) || ms <= from) continue
    count += 1
    if (ms >= lastMs) { last = note; lastMs = ms }
  }
  return count ? { count, last } : null
}

// 隔着别的依据引用到的：最多往回再看几层、一共看几条、报几条。封顶是怕一长串回想互相引用时越查越慢、提示越挂越多
export const THROUGH_LIMITS = Object.freeze({ layers: 4, visits: 64, found: 3 })

// 一次读取里共用的出处图。get(id) 给 { key, id, refs, notes }，看不见的、找不到的给 null。
// near(key, at)：往回够得着的几层里，有没有哪件在 at 之后添过后记。没有的不用去走，绝大多数条目都是这样
export function sourceGraph(ids, get) {
  const nodes = new Map()
  const node = (id) => {
    if (!nodes.has(id)) nodes.set(id, get(id) || null)
    return nodes.get(id)
  }
  let reach = null
  const build = () => {
    reach = new Map()
    const citers = new Map()
    const done = new Set()
    let layer = new Map()
    for (const id of ids) {
      const n = node(id)
      if (!n || done.has(n.key)) continue
      done.add(n.key)
      // 一条一条比，不摊开成参数：后记攒到十几万条时，摊开会把栈撑爆，整个库就读不出来了
      let last = -Infinity
      for (const note of n.notes()) {
        const ms = Date.parse(String((note && note.at) || ''))
        if (ms > last) last = ms
      }
      if (last > -Infinity) layer.set(n.key, last)
      for (const ref of Array.isArray(n.refs) ? n.refs : []) {
        const key = node(ref)?.key
        if (key === undefined) continue
        const list = citers.get(key)
        if (list) list.push(n.key)
        else citers.set(key, [n.key])
      }
    }
    // 从动过的那几件往引用它们的方向传，一层一层，只传到会去看的那么远
    for (let depth = 0; depth <= THROUGH_LIMITS.layers && layer.size; depth++) {
      const next = new Map()
      for (const [key, last] of layer) {
        for (const citer of citers.get(key) || []) {
          if (last <= (reach.get(citer) ?? -Infinity)) continue
          reach.set(citer, last)
          next.set(citer, last)
        }
      }
      layer = next
    }
  }
  return { node, near: (key, at) => { if (!reach) build(); return (reach.get(key) ?? -Infinity) > at } }
}

// 直接引用的那几条都没有新后记的话，顺着它们的出处再往回找，近的先报。看不见的那条就此打住，不绕过去。
// 某一条已经有新后记了就报它，不再往它后面找：她回头看过它，后面的变化算在那一条上。
// 返回 [{ node, since, through }]，through 是从直接引用的那条起、一路经过的编号。
export function updatedThrough(self, refs, at, graph) {
  const from = Date.parse(String(at || ''))
  if (!Array.isArray(refs) || !refs.length || !Number.isFinite(from)) return []
  const seen = new Set([self])
  let layer = []
  for (const id of refs) {
    const node = graph.node(id)
    if (!node || seen.has(node.key)) continue
    seen.add(node.key)
    if (graph.near(node.key, from) && !notesSince(node.notes(), at)) layer.push({ node, through: [node.id] })
  }
  const found = []
  let visits = 0
  for (let depth = 0; depth < THROUGH_LIMITS.layers && layer.length; depth++) {
    const next = []
    for (const { node, through } of layer) {
      for (const id of Array.isArray(node.refs) ? node.refs : []) {
        const source = graph.node(id)
        if (!source || seen.has(source.key)) continue
        if (++visits > THROUGH_LIMITS.visits) return found
        seen.add(source.key)
        const since = notesSince(source.notes(), at)
        if (since) {
          if (found.push({ node: source, since, through }) >= THROUGH_LIMITS.found) return found
        } else if (graph.near(source.key, from)) next.push({ node: source, through: [...through, source.id] })
      }
    }
    layer = next
  }
  return found
}

// 去掉「依据后来有更新」的同一条：按字数装填时先按它装原文，提示只用剩下的字数
export function withoutRefsUpdated(row) {
  if (!Array.isArray(row?.refsInfo) || (!row.refsThrough && !row.refsInfo.some((p) => p?.laterSince))) return row
  const { refsThrough, ...plain } = row
  return { ...plain, refsInfo: row.refsInfo.map((p) => { const { laterSince, ...rest } = p; return rest }) }
}

// 读出来的一条经历 → 它引用的、后来又添了后记的那几件：[{ id, count, latest }]，隔着别的依据引用到的多一个 through（CLI 和 MCP 的 read 用）
export function refsUpdatedOf(row) {
  return [row?.refsInfo, row?.refsThrough].flatMap((list) => Array.isArray(list) ? list : [])
    .filter((p) => p && p.laterSince && !p.sealed)
    .map((p) => ({ id: p.id, count: p.laterSince.count, latest: p.laterSince.at, ...(p.through ? { through: p.through } : {}) }))
}
