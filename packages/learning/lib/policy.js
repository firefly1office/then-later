// 从结果里算三个偏重，再看要不要把哪一条提到最前。
// 每次都从头算：撤掉一份结果，就等于它从来没有算进去过。

/** 只学这三样：是不是还没弄完、写得早晚、有没有带原话 */
export const AXES = Object.freeze(['open', 'recent', 'quoted'])
/** 每种问法只看最近几次结果。人改了习惯，旧的那些会自己退出去 */
export const RECENT = 20
/** 照学到的重排这些次，要比搜索自己排的至少多对几次，才动先后 */
const WINS = 3
/** 分数不到最前那条的几成，不许顶上去 */
const NEAR = 0.5
/** 偏得不够明显，说不定只是碰巧（几倍标准差） */
const SURE = 1.5
/** 别的两样已经能说明九成以上，就分不清是哪样在起作用 */
const APART = 0.1
const LIMIT = 1.5

const none = () => ({ open: 0, recent: 0, quoted: 0 })
const I = [0, 1, 2]
const unit = (n) => I.map((i) => Number(i === n))
const dot = (a, b) => I.reduce((sum, i) => sum + a[i] * b[i], 0)
const less = (a, b, n) => a.map((x, i) => x - n * b[i])
const share = (a, b) => a.hits.some((n) => b.hits.includes(n))

// 这一次选的，比「只照分数随手挑」平均会挑到的，三样各多出多少（gap）；这一次本来能差出多少（spread）
function clue({ items, target }) {
  const chosen = items.find((x) => x.id === target)
  const rivals = items.filter((x) => x === chosen || share(x, chosen))
  const odds = rivals.map((x) => Math.exp(x.lexical))
  const total = odds.reduce((a, b) => a + b, 0)
  const rows = rivals.map((x) => AXES.map((f) => x[f]))
  const mean = I.map((i) => rows.reduce((sum, row, n) => sum + odds[n] / total * row[i], 0))
  return {
    gap: I.map((i) => chosen[AXES[i]] - mean[i]),
    spread: I.map((i) => I.map((j) => rows.reduce((sum, row, n) => sum + odds[n] / total * (row[i] - mean[i]) * (row[j] - mean[j]), 0)))
  }
}

// 把别的两样能解释的那部分先扣掉，剩下的才算这一样的功劳
function weigh(clues) {
  const gap = I.map((i) => clues.reduce((sum, c) => sum + c.gap[i], 0))
  const info = I.map((i) => I.map((j) => clues.reduce((sum, c) => sum + c.spread[i][j], 0)))
  const along = (a, b) => dot(a, info.map((row) => dot(row, b)))
  const weights = none()
  for (const f of I) {
    if (info[f][f] < 1e-9) continue
    const others = []
    for (const g of I) {
      if (g === f) continue
      let v = unit(g)
      for (const o of others) v = less(v, o, along(v, o) / along(o, o))
      if (along(v, v) > 1e-9) others.push(v)
    }
    let own = unit(f)
    for (const o of others) own = less(own, o, along(own, o) / along(o, o))
    const left = along(own, own)
    const push = dot(own, gap)
    if (left < APART * info[f][f] || push ** 2 < SURE ** 2 * left) continue
    weights[AXES[f]] = Math.max(-LIMIT, Math.min(LIMIT, push / (left + 0.5)))
  }
  return weights
}

/** 照这几个偏重，哪一条该到最前。items 是搜索给的先后；不用动就还是第一条 */
export function lead(items, weights) {
  const [first] = items
  let best = first
  let top = first.lexical + 1e-9
  for (const x of items.slice(1)) {
    // 问句里第一条碰上的词，它也得都碰上（fits）。不然问「纸灯的底面」，学到的偏重会把「木刻的底面」顶上来
    if (x.lexical < NEAR * first.lexical || !x.fits) continue
    // 分数比第一条高也不算数：宿主把它排在后面，有宿主的道理。能把它提上来的只有学到的偏重
    const value = Math.min(x.lexical, first.lexical) + AXES.reduce((sum, f) => sum + weights[f] * (x[f] - first[f]), 0)
    if (value > top) {
      top = value
      best = x
    }
  }
  return best.id
}

/** answers 是有结果的几问，旧的在前。basis 是算偏重时用上了的那几份结果，三样都分不出高下的不算 */
export function learn(answers) {
  const clues = answers.map(clue)
  const weights = weigh(clues)
  let wins = 0
  if (AXES.some((f) => weights[f] !== 0)) {
    for (const { items, target } of answers) {
      const now = lead(items, weights)
      if (now !== items[0].id) wins += Number(now === target) - Number(items[0].id === target)
    }
  }
  if (wins < WINS) return { weights: none(), basis: [] }
  return { weights, basis: answers.filter((_, n) => I.some((i) => clues[n].spread[i][i] > 1e-9)).map((x) => x.receipts.at(-1)) }
}
