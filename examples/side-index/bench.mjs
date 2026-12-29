// 只在新建的系统临时目录里造数据。每个阶段可单独运行。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadAll, internals, recall } from '../../packages/core/lib/self-experience.js'
import { plan } from './query.mjs'

const places = '海边 车站 码头 山顶 公园 广场 茶楼 书房 校园 大桥 小路 湖畔 花园 田野 机场 天台 竹林 古镇 剧院 画室 阳台 浴场 厨房 商店 集市 操场 客厅 林场 窗台 路口 展馆 山谷 酒店 农场 隧道 沙滩 旅店 后院 长廊 渡口'.split(' ')
const things = '灯塔 风铃 雨伞 笛子 相机 白猫 邮票 红豆 荷花 蜡烛 钢琴 皮球 彩虹 贝壳 茶杯 围巾 竹篮 苹果 月亮 松鼠 橙子 吉他 石榴 孔雀 榕树 木船 鲸鱼 铜镜 雪人 萤火 蝴蝶 柠檬 落叶 砚台 星光 纸鹤 窗帘 铃铛 毛笔 蘑菇'.split(' ')
const words = 'piano comet train camera coffee kite lighthouse pepper cookie lantern violin cloud sunset fox beach parrot oak paper sparrow tulip turtle mint compass rocket marble notebook coral dolphin plum fern thunder apricot river feather candle garden scarf shell bread storm'.split(' ')
const questions = things.flatMap((thing, i) => [
  thing, thing[0], '你还记得那次' + thing + '吗？', 'Tell me about ' + words[i],
  i % 5 ? places[i] + '的' + thing : '没见过的水獭' + thing
])
if (new Set(questions).size !== 200) throw Error('问句重复')

function generate(n) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tl-side-'))
  const fd = fs.openSync(path.join(dir, 'self-experience.jsonl'), 'wx')
  let seed = 73
  const pick = list => list[(seed = seed * 16807 % 2147483647) % list.length]
  let lines = ''
  for (let i = 0; i < n; i++) {
    const at = new Date(Date.UTC(2024, 0, 1) + i * 60000).toISOString()
    const text = pick(places) + pick(['散步，看到', '偶遇', '拍下', '画了', '找到了']) + pick(things)
    const thought = pick(words) + ' ' + pick(['sketch', 'trip', 'notes', 'photo'])
    const weight = pick(['normal', 'normal', 'normal', 'minor', 'important'])
    lines += JSON.stringify({ id: 'exp_' + i, at, day: at.slice(0, 10), weight, then: { text, thought }, later: [] }) + '\n'
    if (i % 2000 === 1999) { fs.writeSync(fd, lines); lines = '' }
  }
  if (lines) fs.writeSync(fd, lines)
  fs.closeSync(fd)
  console.log(dir)
}

const [stage, dir, start, count = '200'] = process.argv.slice(2)
const peak = () => process.resourceUsage().maxRSS / 1024
const cache = dir && path.join(dir, 'cache')
const file = dir && path.join(cache, 'postings.bin')

function samples(name) {
  const lines = fs.readFileSync(path.join(dir, name + '.jsonl'), 'utf8').trim().split('\n')
  const rows = lines.map(line => JSON.parse(line)).sort((a, b) => a.i - b.i)
  if (rows.some((r, i) => r.i !== i || r.q !== questions[i])) throw Error('记录重复或不连续')
  const times = rows.map(r => r.ms).sort((a, b) => a - b)
  const mid = Math.floor(times.length / 2)
  console.log(name, { n: rows.length, medianMs: (times[mid] + times[times.length - mid - 1]) / 2,
    maxMs: times.at(-1), peakMiB: Math.max(...rows.map(r => r.peak)), openMs: rows[0].openMs })
  return rows
}

async function indexed() {
  const { openIndex } = await import('./side-index.mjs')
  const host = openIndex(dir, cache, { onFallback() { throw Error('计时期间索引失效') } })
  host.sync()
  return host
}

const begin = performance.now()
if (stage === 'generate' && ['100000', '300000'].includes(dir)) {
  generate(Number(dir))
} else if (stage === 'build') {
  if (fs.existsSync(file)) throw Error('测首次建立请用新生成的库')
  await indexed()
  const build = { buildMs: performance.now() - begin, bytes: fs.statSync(file).size, peakMiB: peak() }
  fs.writeFileSync(path.join(dir, 'build.json'), JSON.stringify(build))
  console.log(build)
} else if (stage === 'report') {
  console.log(fs.readFileSync(path.join(dir, 'build.json'), 'utf8'))
  const scan = samples('scan')
  const index = samples('index')
  if (scan.length !== 200 || index.length !== 200) throw Error('需要两组各 200 句')
  const differs = r => JSON.stringify(r.ids) !== JSON.stringify(index[r.i].ids)
  const diff = scan.filter(differs)
  for (const r of diff) console.log(r.q, r.ids, index[r.i].ids)
  console.log({ same: 200 - diff.length, empty: scan.filter(r => !r.ids.length).length })
  if (fs.existsSync(path.join(dir, 'recall.jsonl'))) {
    const direct = samples('recall')
    console.log({ directSame: direct.filter(r => !differs(r)).length })
  }
  const plain = path.join(dir, 'plain.jsonl')
  if (fs.existsSync(plain)) {
    const baseline = fs.readFileSync(plain, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    if (baseline.length !== 200 || baseline.some((r, i) => r.i !== i || r.q !== questions[i])) throw Error('默认口径对照不完整')
    const changed = baseline.filter(differs)
    console.log({ defaultSame: 200 - changed.length, differences: changed.map(r => r.q) })
  }
} else if (stage === 'plain') {
  // 只重跑宿主改了问句或门槛的题，其余题本来就是核心默认的字面排序。
  const scan = samples('scan')
  if (scan.length !== 200) throw Error('请先跑完 scan')
  const log = path.join(dir, 'plain.jsonl')
  const next = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').length : 0
  const rows = loadAll(dir)
  for (const { i, q, ids } of scan.slice(next)) {
    const p = plan(q)
    const result = p.q === q && p.options.minOverlap === 1 ? ids : internals.literalRank(rows, q, { limit: 5 }).map(r => r.id)
    fs.appendFileSync(log, JSON.stringify({ i, q, ids: result }) + '\n')
    if (performance.now() - begin > 38000 || i === 199) { console.log(i); break }
  }
} else if (stage === 'scan' || stage === 'index' || stage === 'recall') {
  const log = path.join(dir, stage + '.jsonl')
  const next = fs.existsSync(log) ? samples(stage).length : 0
  if (start !== undefined && Number(start) !== next) throw Error('请从第 ' + next + ' 句继续')
  const end = Math.min(200, next + Number(count))
  if (next >= end) process.exit(0)
  let search
  if (stage === 'scan') {
    const rows = loadAll(dir)
    search = query => {
      const { q, options } = plan(query)
      return internals.literalRank(rows, q, options)
    }
  } else if (stage === 'recall') {
    search = query => {
      const { q, options } = plan(query)
      return recall(dir, q, options)
    }
  } else {
    if (!fs.existsSync(file)) throw Error('请先跑 build')
    const host = await indexed()
    search = q => host.search(q)
  }
  const openMs = performance.now() - begin
  for (let i = next; i < end; i++) {
    const q = questions[i]
    const t = performance.now()
    const result = search(q)
    const ms = performance.now() - t
    const sample = { i, q, ms, ids: result.map(r => r.id), peak: peak(), openMs }
    fs.appendFileSync(log, JSON.stringify(sample) + '\n')
    console.log(i, ms.toFixed(2), sample.ids.length, peak().toFixed(1))
    if (performance.now() - begin > 38000) break
  }
} else {
  throw Error('generate 100000|300000 / build|plain|report DIR / scan|index|recall DIR [START COUNT]')
}
