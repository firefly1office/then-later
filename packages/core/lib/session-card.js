// 开局短卡（K3）：一觉醒来的第一段话——她是谁、记忆在哪、**读不到别编**。
//
// 借自 abrahamadams2436-glitch/dsh-xiaoyu-wake 的"醒来卡"（认人 + 档案位置 + 读不到别编）与
// DISCIPLINE.md 的三档写法（MIT，只学设计，实现自写）。
//
// 为什么要有这张卡：长提示会漂，漂到最后最容易出事的是三件事——认错人、找不到档案还硬说、
// 找不到记录就编一段。短卡只钉这三件，别的都不放进来（放多了就回到"长提示会漂"）。
//
// 默认关：不传 enabled: true 就返回空串——宿主不用加分支，0.27.0 的提示词逐字不变。
// 纯函数：**不读盘、不发请求**（不 import fs / http，也不碰全局 fetch）。"档案位置"只是告诉她
// 去哪读，这张卡自己不去读——读不到时该说的是"读不到"，不是猜一个。
const MAX_CHARS = 220
const NAME_LIMIT = 24
const DIR_LIMIT = 100
const EXTRA_LIMIT = 40

// 截断：名字留头，路径留尾（路径的头是盘符和用户名，尾巴才是"记忆在哪"）。
// 上限按 **UTF-16 长度**（String.length）算，不按码点：宿主/别的语言按 length 或 token 计数时，
// "≤220 字"这个承诺也要站得住（复审抓到的：emoji 拉满时码点 218、String.length 382）。
const clipHead = (text, limit) => {
  const s = String(text || '')
  if (s.length <= limit) return s
  let out = ''
  for (const ch of Array.from(s)) {
    if (out.length + ch.length > Math.max(0, limit - 1)) break
    out += ch
  }
  return out + '…'
}
const clipTail = (text, limit) => {
  const s = String(text || '')
  if (s.length <= limit) return s
  const chars = Array.from(s)
  let out = ''
  for (let i = chars.length - 1; i >= 0; i -= 1) {
    if (out.length + chars[i].length > Math.max(0, limit - 1)) break
    out = chars[i] + out
  }
  return '…' + out
}
const oneLine = (text) => String(text || '').replace(/[\s\u001c-\u001e\u0085]+/g, ' ').trim()

/**
 * 生成开局短卡。默认返回空串（默认关）。
 *
 * @param {{ lang?: 'en'|'zh', enabled?: boolean, name?: string, memoryDir?: string, today?: string, extra?: string }} opts
 *   enabled   不传就返回空串。这是唯一的开关，宿主不加分支。
 *   name      她现在的名字（认人用）；空就不写这一行。
 *   memoryDir 记忆目录（只写进卡里当提示，函数本身不去读）。
 *   today     今天（YYYY-MM-DD 之类都行，原样写进去；不传就不写这一行，保证纯函数）。
 *   extra     一行额外提醒（上限 40 字，换行会被压成空格）。
 * @returns {string} ≤ 220 字；默认关时是 ''
 */
export function sessionCard(input) {
  // null / undefined 都当"没传"（默认关）；别的非对象入参会被解构直接抛，这里统一兜住
  if (input === null || input === undefined) return ''
  const { enabled = false, name = '', memoryDir = '', today = '', extra = '' } = input
  if (enabled !== true) return ''
  const en = input.lang === 'en'
  const lines = []
  const who = clipHead(oneLine(name), NAME_LIMIT)
  if (who) lines.push(en ? 'You are ' + who + '.' : '你是' + who + '。')
  const rule = en ? "If you can't read the record, say so. Never make it up." : '读不到别编——没找到就说这次没找到，别补。'
  // today 只取前 10 个码点（YYYY-MM-DD），不加省略号：日期被截成"2026-11-2…"像坏字（复审抓到的）
  const day = Array.from(oneLine(today)).slice(0, 10).join('')
  const more = clipHead(oneLine(extra).replace(/\n/g, ' '), EXTRA_LIMIT)
  const date = day && (en ? 'Today: ' + day + '.' : '今天：' + day + '。')
  const note = more && more + (en ? '.' : '。')
  // 英文较长。先给纪律和其余三行留足位置，必要时只缩短路径的开头。
  const tail = [rule, date, note].filter(Boolean)
  const room = MAX_CHARS - [...lines, 'Memory: ', ...tail].join('\n').length
  const dir = clipTail(oneLine(memoryDir), en ? Math.min(room, DIR_LIMIT) : DIR_LIMIT)
  if (dir) lines.push(en ? 'Memory: ' + dir : '记忆在 ' + dir + '：读得到才算数。')
  lines.push(...tail)
  const card = lines.join('\n')
  // 上限是承诺，两种口径都要站得住：码点（"字"）与 UTF-16 长度（宿主按 length/token 计时）
  const size = Math.max(Array.from(card).length, card.length)
  // 真超了宁可报错，也不悄悄截掉（截掉可能正好截在"别编"上）。调上限或改文案时也要守住长度。
  if (size > MAX_CHARS) throw new Error(en ? 'Session card exceeds 220 characters.' : '开局短卡超过 ' + MAX_CHARS + ' 字（' + size + '）：把 name / memoryDir / extra 缩短。（session card is too long）')
  return card
}

export const internals = { MAX_CHARS, NAME_LIMIT, DIR_LIMIT, EXTRA_LIMIT }