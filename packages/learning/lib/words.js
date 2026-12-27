// 切词：中日韩文字按相邻两个字切，别的文字按整词。隔着标点、空格的不拼成一个词。
const CJK = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}'
const UNITS = new RegExp(`[${CJK}]|[^${CJK}]+`, 'gu')
const IS_CJK = new RegExp(`^[${CJK}]$`, 'u')

// 冠词、助动词、连词、疑问词：有没有它，说的还是那件事。从来不算词
const EMPTY = new Set(('a an the am is are was were be been being do does did have has had ' +
  'will would can could should shall may might must and or but if so ' +
  'what which who whom whose when where why how s d m ll re ve').split(' '))

// 英文只去掉复数和词尾的 e，好让 lantern 和 lanterns、house 和 houses 对得上
function stem(word) {
  if (!/^[a-z]{4,}$/.test(word)) return word
  if (/ies$/.test(word)) return word.replace(/ies$/, 'y')
  return (/(s|x|z|ch|sh)es$/.test(word) ? word.slice(0, -2) : word.replace(/([^s])s$/, '$1')).replace(/e$/, '')
}

// 到处都有的词：两条记录都碰上，也说明不了它们说的是一件事。可 before 换成 after，意思就反了，不能当它不在
const COMMON = new Set(('this that these those me my you your he him his she her it its we us our they them their ' +
  'of to in on at by for from with about into over after before up down out off not no yes ' +
  'here there then than as just also too very').split(' ').map(stem))

/** 两条都碰上这个词，能不能说明它们在说一件事。单个数字、单个字母也不能 */
export const telling = (word) => word.length > 1 && !COMMON.has(word)

function tokens(text) {
  const out = []
  for (const run of String(text ?? '').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    const units = run.match(UNITS)
    for (const [i, unit] of units.entries()) {
      const cjk = IS_CJK.test(unit)
      if (!cjk && !EMPTY.has(unit)) out.push(stem(unit))
      if (i && (cjk || IS_CJK.test(units[i - 1]))) out.push(units[i - 1] + unit)
    }
  }
  return out
}

export const words = (text) => new Set(tokens(text))

/** 没给搜索分数时用的字面分：标准 BM25（k1 = 1.2，b = 0.75）。只在这一批里比大小。 */
export function lexicalScores(texts, question) {
  const docs = texts.map((text) => {
    const bag = new Map()
    const list = tokens(text).filter(telling)
    for (const word of list) bag.set(word, (bag.get(word) ?? 0) + 1)
    return { bag, size: list.length }
  })
  const df = new Map()
  for (const { bag } of docs) for (const word of bag.keys()) df.set(word, (df.get(word) ?? 0) + 1)
  const mean = docs.reduce((sum, d) => sum + d.size, 0) / docs.length || 1
  return docs.map(({ bag, size }) => {
    let score = 0
    for (const word of [...words(question)].filter(telling)) {
      const n = bag.get(word)
      if (n) score += Math.log((docs.length + 1) / (df.get(word) + 0.5)) * 2.2 * n / (n + 1.2 * (0.25 + 0.75 * size / mean))
    }
    return score
  })
}
