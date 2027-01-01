// 回忆线索只是将来可能听见的话，不是经历原文；展示路径一律不取它。
import { inputError } from './write-receipt.js'

export const RECALL_CUE_LIMITS = Object.freeze({ count: 5, minChars: 2, maxChars: 120 })

function usable(value) {
  if (typeof value !== 'string' || !value.isWellFormed()) return null
  const text = value.trim()
  const size = [...text].length
  if (size < RECALL_CUE_LIMITS.minChars || size > RECALL_CUE_LIMITS.maxChars || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(text)) return null
  return text
}

/** 写入时逐句核，坏一句就整件不写；去重只认去空白后的原句。 */
export function recallCuesState(value) {
  if (value === undefined || value === null || (Array.isArray(value) && value.length === 0)) return {}
  if (!Array.isArray(value)) throw inputError('recallCues must be a list of strings.（recallCues 要写成一列字符串。）')
  const cues = []
  for (const given of value) {
    const cue = usable(given)
    if (cue === null) throw inputError('recallCues items must be strings of 2 to 120 characters after trimming, without newlines or control characters.（recallCues 每句要是字符串，去掉首尾空白后 2 到 120 个字，不能有换行和控制字符。）')
    if (!cues.includes(cue)) cues.push(cue)
  }
  if (cues.length > RECALL_CUE_LIMITS.count) throw inputError('recallCues takes up to 5 distinct items.（recallCues 最多写 5 句不同的线索。）')
  return cues.length ? { recallCues: cues } : {}
}

/** 宿主直接写过 state 也只读安全的那几句；读坏了当没有，不能挡住召回。 */
export function cuesOf(row) {
  try {
    const given = row?.then?.state?.recallCues
    if (!Array.isArray(given)) return []
    const cues = []
    for (const value of given) {
      const cue = usable(value)
      if (cue !== null && !cues.includes(cue)) cues.push(cue)
      if (cues.length === RECALL_CUE_LIMITS.count) break
    }
    return cues
  } catch { return [] }
}
