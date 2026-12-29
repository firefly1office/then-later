// 作选择那一刻看得见什么。这里只收问句和候选，收不到任何后来的结果。
import { lexicalScores, telling, words } from './words.js'

const MOST = 50
const HITS = 40

/** 「纸灯呢」「纸灯吗」算同一问：标点、空格、句尾的语气词都不计 */
export const bare = (text) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(/[呢嘛啊呀吧吗啦]+$/u, '')

/**
 * rows 是候选，先后就是搜索给的先后。交回能放在一起比的几条：编号、分数、三样特征、碰上了问句里第几个词，
 * 还有第一条碰上的词它是不是也都碰上了（fits，这一样连 before、not、单个数字都算）。
 * 原文和问句都不带走。一个词都没碰上的、写于什么时候都读不出来的，不参加比较，留在原来的位置上。
 */
export function observe(question, rows) {
  const asked = [...words(question)]
  const near = rows.slice(0, MOST)
  const texts = near.map((x) => [x.text, x.unfinished, x.quote].join('\n'))
  const scores = near.every((x) => Number.isFinite(x.score) && x.score >= 0) ? near.map((x) => x.score) : lexicalScores(texts, question)
  const kept = near.flatMap((x, i) => {
    const own = words(texts[i])
    const met = asked.filter((word) => own.has(word))
    const hits = met.filter(telling).map((word) => asked.indexOf(word)).slice(0, HITS)
    return hits.length && scores[i] > 0 && Number.isFinite(x.at) ? [{ ...x, met, hits, score: scores[i] }] : []
  })
  const best = Math.max(0, ...kept.map((x) => x.score))
  // 极小的正分归一化后可能舍入为零，不能再用来判断是否过半。
  if (kept.some((x) => x.score / best < 2 ** -1022)) return []
  const times = [...new Set(kept.map((x) => x.at))].sort((a, b) => a - b)
  return kept.map((x) => ({
    id: x.id, print: x.print, hits: x.hits,
    fits: Number(kept[0].met.every((word) => x.met.includes(word))),
    lexical: x.score / best,
    recent: times.length < 2 ? 0 : times.indexOf(x.at) / (times.length - 1),
    open: Number(x.unfinished.trim() !== '' && !x.closed),
    quoted: Number(x.quote.trim() !== '')
  }))
}
