#!/usr/bin/env node
// 拿编出来的人试：学了以后，第一条比搜索自己排的多对几次、少对几次。约十秒。 Run with `en` for English.
// 编出来的人不是真人。这里看的是「学得到」和「不帮倒忙」，看不出真用起来准不准。
import { AXES, lead, learn } from '../lib/policy.js'

const en = process.argv.includes('en')
let seed = 7
function random() {
  seed = (seed + 0x6D2B79F5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const luck = () => -Math.log(-Math.log(random() * 0.999998 + 1e-6))

// 一个人：多看重搜索给的分数，多偏没弄完的，多偏写得晚的（负的是反过来），多信搜索给的先后
const plain = [[0, 0, 0], [3, 0, 0], [6, 0, 0]]
const picky = [[1, 4, 0], [1, 1.5, 0], [1, 0.7, 0], [1, -1.5, 0], [1, 0, 4], [1, 0, -2], [1, 2, 2], [4, 2, 0]]
// 搜索的脾气：分数拉得多开；没弄完的那条是不是总低一截、总高一截；是不是多半也是最新的
const searches = [{}, { wide: 0.5 }, { bias: -0.3 }, { bias: 0.3 }, { fresh: 0.8 }]

function slate({ wide = 0.12, bias = 0, fresh = 0 }) {
  const rows = Array.from({ length: 2 + Math.floor(random() * 4) }, (_, id) => {
    const open = Number(random() < 0.4)
    return { id, hits: [0], fits: 1, open, quoted: Number(random() < 0.3), lexical: 1 - random() * wide + bias * open, at: random() + (random() < fresh ? open : 0) }
  }).sort((a, b) => b.lexical - a.lexical)
  const best = rows[0].lexical
  const times = rows.map((x) => x.at).sort((a, b) => a - b)
  return rows.map((x) => ({ ...x, lexical: x.lexical / best, recent: times.indexOf(x.at) / (rows.length - 1) }))
}
function pick(items, [score, open, recent, trust = 0]) {
  let best
  let top = -Infinity
  for (const [i, x] of items.entries()) {
    const value = score * x.lexical + open * x.open + recent * x.recent - trust * i + luck()
    if (value > top) { top = value; best = x.id }
  }
  return best
}

// 每个人从头过一遍，走到要看的那几次，拿八个新问题考一考。交回第一条多对了百分之几、搜索自己本来对百分之几
const LIVES = 300
const TESTS = 8
function live(personAt, search, checks) {
  const extra = checks.map(() => 0)
  const plainly = checks.map(() => 0)
  for (let n = 0; n < LIVES; n++) {
    const answers = []
    for (let k = 0; k <= checks.at(-1); k++) {
      const person = personAt(k)
      const spot = checks.indexOf(k)
      if (spot >= 0) {
        const { weights } = learn(answers.slice(-20))
        for (let i = 0; i < TESTS; i++) {
          const items = slate(search)
          const target = pick(items, person)
          extra[spot] += Number(lead(items, weights) === target) - Number(items[0].id === target)
          plainly[spot] += Number(items[0].id === target)
        }
      }
      const items = slate(search)
      answers.push({ items, target: pick(items, person), receipts: [k] })
    }
  }
  const percent = (list) => list.map((x) => 100 * x / LIVES / TESTS)
  return { extra: percent(extra), plainly: percent(plainly) }
}

const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length
const show = (n) => (Math.abs(n) < 0.05 ? '0.0' : (n > 0 ? '+' : '') + n.toFixed(1)).padStart(6)
function table(title, checks, runs) {
  const at = (i) => runs.map((r) => r.extra[i])
  console.log(title)
  console.log((en ? '  results so far  ' : '  有过几次结果　') + checks.map((x) => String(x).padStart(6)).join(''))
  console.log((en ? '  average         ' : '  平均　　　　　') + checks.map((_, i) => show(mean(at(i)))).join(''))
  console.log((en ? '  worst kind      ' : '  最差的一种　　') + checks.map((_, i) => show(Math.min(...at(i)))).join(''))
}
const every = (people) => people.flatMap((p) => searches.map((s) => [p, s]))
const checks = [3, 5, 8, 12, 20, 40]
console.log(en ? 'How much more often the first item is the right one, in percentage points\n' : '第一条放对的，比搜索自己排的多几个百分点\n')
table(en ? 'People with a real preference' : '真有偏好的人', checks, every(picky).map(([p, s]) => live(() => p, s, checks)))
table(en ? 'People with none' : '没有偏好的人', checks, every(plain).map(([p, s]) => live(() => p, s, checks)))
const after = [30, 35, 40, 45, 50]
table(en ? 'Went for unfinished things, then changed to finished ones after 30' : '原来偏没弄完的，第 30 次以后改成偏收好的', after,
  searches.map((s) => live((k) => (k < 30 ? [1, 3, 0] : [1, -3, 0]), s, after)))

// 同样有偏好的八种人，搜索不变，人越来越听它排的先后，头一条也就越来越多半是对的：好处还剩多少
const trusting = [0, 0.3, 0.6, 1, 1.5, 2].map((trust) => picky.map((p) => live(() => [...p, trust], {}, [20])))
console.log(en ? "Same preferences, following the search's order more and more (after 20 results)" : '同样的偏好，越来越听搜索排的先后（有过 20 次结果以后）')
console.log((en ? '  search was right' : '  本来就对的％　') + trusting.map((runs) => mean(runs.map((r) => r.plainly[0])).toFixed(0).padStart(6)).join(''))
console.log((en ? '  average         ' : '  平均　　　　　') + trusting.map((runs) => show(mean(runs.map((r) => r.extra[0])))).join(''))
if (AXES.length !== 3) throw new Error('AXES')
