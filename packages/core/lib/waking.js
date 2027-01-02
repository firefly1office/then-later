// 醒来块：每天第一次被唤醒时，给她一条自己的时间线
import { localDay, writtenOn } from './as-of.js'
import { clipText } from './text-boundary.js'
import fs from 'node:fs'
import path from 'node:path'
import { appendLine } from './append-line.js'
import { readLogText } from './jsonl-stream.js'
import { withFileLock, withWriteLock, writeFileAtomic } from './file-lock.js'
import { assertSealReadable } from './visibility.js'
import { isPrivateScope } from './scope-key.js'
import { withConsistentRead } from './consistent-read.js'
import { sourcedVisibleRows } from './memory-layers.js'
import { happenedOn } from './with-person.js'
import { SAID, afterwards, basisHint, clipShown, joinLines, laterHint, quoteHint, saidByThem, theirWords } from './stored-lines.js'
import { refsUpdatedOf } from './refs-updated.js'
import { REMIND_LIMITS, remindDay, sortByDay, stillOpen } from './remind.js'

function readJsonl(file) {
  try {
    return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  } catch { return [] }
}

function dayStr(d = new Date()) { return d.toLocaleDateString('sv-SE') }

// 只认得出一对一的会话键（private_* / private:* / local_* / local:*）；认不出的一律当成可能有别人在，宁可不给
// 判断本身在 scope-key.js：带群标记的写法（private:group_123、local_group_1……）也不算私聊，
// 醒来块、注入、未说出口抽屉问的是同一个实现。
function mayShow(key, allowGroup) {
  return Boolean(key) && (allowGroup || isPrivateScope(key))
}

// 给宿主用的同一个判断：注入记忆前先问它，别自己写"不是群就行"
export function isPrivateKey(chatKey) {
  return mayShow(String(chatKey || '').trim(), false)
}

// 只读：算出「今天该给她看什么」，不写任何文件
// 调用方确认真的把这段注入了，再调 consumeWaking 记「已展示」
// 安全默认：没有 chatKey、或不是认得出的一对一会话（未显式 allowGroup）→ 返回空
// 醒来块里可能有昨天私下的话，默认不该流到群里
// 醒来块的文字：zh（默认，原样不变）/ en
const WAKE = {
  zh: { head: (d) => '【醒来】今天是 ' + d + '。', yesterday: '昨天你自己的时候：', none: '昨天没有要摆在这里的。', about: (d) => '（' + d + ' 的事）', note: '昨天睡前你给今天留了一句：', due: (d) => '- 你留着 ' + d + ' 想起的：', updated: '（后来又写过，没带到这里）', unfinished: '- 你还没弄完：', more: (n) => '- 没弄完的还有 ' + n + ' 件，这里没列出。', tail: '（这些是记录，不是别人告诉你的。要不要接着想，你自己定。）', mixed: '（这些是记录，标着「' + SAID.zh + '」的是对方的话。要不要接着想，你自己定。）' },
  en: { head: (d) => '[Waking up] Today is ' + d + '.', yesterday: 'Yesterday, in your own time:', none: 'Nothing from yesterday to show here.', about: (d) => ' (this was on ' + d + ')', note: 'Before sleeping you left a line for today: ', due: (d) => '- You left this to come back to on ' + d + ': ', updated: ' (updated later; not shown here)', unfinished: '- Still unfinished: ', more: (n) => '- ' + n + ' more unfinished, not listed here.', tail: '(These are your own records, not something someone told you. Whether to keep thinking about them is up to you.)', mixed: '(These are your records; words after "' + SAID.en + '" are theirs, thoughts are yours. Whether to keep thinking about them is up to you.)' }
}

// 没弄完的摆哪几件：不到三件都摆；三件以上，最新的那件天天在，另一格从更早的里头按日期一天换一件。
// 只看日期、不记轮到了哪儿：同一天看几次都一样，重启也一样，又不会让早的一直沉在底下。
function turnUnfinished(rows, now) {
  if (rows.length < 3) return rows
  const older = rows.slice(0, -1)
  const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000
  return [older[day % older.length], rows[rows.length - 1]]
}

// 只轮换同日到期、却摆不下的那一组。按本地日历算过了几天，首日从第一件开始。
function turnDue(due, today) {
  const limit = REMIND_LIMITS.due
  const shown = due.slice(0, limit)
  if (due.length <= limit || remindDay(due[limit]) !== remindDay(due[limit - 1])) return shown
  const day = remindDay(due[limit])
  const group = due.filter(r => remindDay(r) === day)
  const start = shown.findIndex(r => remindDay(r) === day)
  const offset = (Date.parse(today) - Date.parse(day)) / 86400000 * (limit - start)
  for (let i = start; i < limit; i++) shown[i] = group[(offset + i - start) % group.length]
  return shown
}

// strict：用户显式要看（CLI、MCP、本机服务）时传 true，封存日志坏行之类的读取错误照实抛出去。
// 不传（自动醒来）：读不出来就保持空白——这是契约 §3.2-7 的明确例外（见 contract-v1-zh.md），
// 但会把错误交给 onError(error)，上层据此知道「空」是因为坏行，不是没东西。
export function buildWakingBlock(dataDir, chatKey, { now = new Date(), allowGroup = false, lang = 'zh', strict = false, onError = null, session } = {}) {
  const W = WAKE[lang === 'en' ? 'en' : 'zh']
  const key = String(chatKey || '').trim()
  if (!mayShow(key, allowGroup)) return ''
  const oneToOne = isPrivateScope(key)

  const dir = path.join(dataDir, 'plugin-data', 'biomimetic-memory')
  // 显式读取（strict）：在「今天已经醒来过」这类业务性提前返回之前，先确认封存状态读得出来
  if (strict) assertSealReadable(dir)
  const today = dayStr(now)
  const dedupeKey = key + '|' + today
  if (session) {
    if (session.woken === dedupeKey) return ''
  } else {
    let flags = {}
    try { flags = JSON.parse(fs.readFileSync(path.join(dir, 'waking-flags.json'), 'utf8')) } catch {}
    if (flags[dedupeKey]) return ''
  }

  // 整个醒来块只算无副作用的展示计划；自动醒来失败仍照契约保持空白。
  try {
    return withConsistentRead(dir, () => {
      // 用合并后的视图：明确想通/暂放的不再进入未完列表；旧库没有状态事件，行为不变
      // 她封存了的经历不出现在醒来块里，昨天的、没弄完的都一样
      // 出处封存了、撤回了的，跟着它的也不出现：跟搜索、到时候想起用同一份取行
      // 后来补的想法没记是在哪个会话补的：不是一对一时只说后来写过，不带内容
      const laterOf = (r) => {
        const hint = laterHint(afterwards(r).map((l) => l.thought), lang)
        return oneToOne ? hint : hint && W.updated
      }
      // 依据后来改过的只提一声，写了什么按编号去翻。不是一对一时也提：不带内容
      const withId = (r, hint) => hint && hint + ' (' + r.id + ')'
      const rows = sourcedVisibleRows(dir).map((r) => ({
        id: r.id, day: r.day,
        chatKey: r.chatKey,
        wrote: r.day || localDay(r.at),
        text: r.then.text,
        then: r.then,
        happened: happenedOn(r),
        basis: basisHint(refsUpdatedOf(r), lang),
        later: laterOf(r),
        unfinishedState: r.unfinishedState || null
      })).filter((r) => r.text && (oneToOne || r.chatKey === key))
      const y = dayStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))
      const yRows = rows.filter((r) => r.day === y)
      // 非一对一只摆本会话写下的；留言没有来源，不能带进群里。
      const notes = oneToOne ? readJsonl(path.join(dir, 'notes-to-tomorrow.jsonl')) : []
      const lastNote = [...notes].reverse().find((n) => n.day === y)

      const lines = [W.head(today)]
      if (yRows.length) {
        lines.push(W.yesterday)
        for (const r of yRows.slice(-3)) {
          lines.push('- ' + theirWords(saidByThem(r), lang) + clipShown(String(r.text), 60) + (r.happened ? W.about(r.happened) : '') + withId(r, quoteHint(r.then.quote?.text, lang) + r.basis) + r.later)
        }
      } else {
        lines.push(W.none)
      }
      if (lastNote && lastNote.text) lines.push(W.note + clipShown(String(lastNote.text), 120))
      // 写了日子的：没到先不摆，到了排在前头，多出来的跟没到的一起算进「还有几件」
      const unfinished = rows.filter(stillOpen)
      const { due, usual } = sortByDay(unfinished, now)
      const dueNow = turnDue(due, today)
      for (const r of dueNow) lines.push(W.due(remindDay(r)) + clipShown(String(r.then.unfinished), 120) + writtenOn(r.wrote, lang) + withId(r, r.basis) + r.later)
      const shown = turnUnfinished(usual, now)
      for (const r of shown) lines.push(W.unfinished + clipShown(String(r.then.unfinished), 50) + writtenOn(r.wrote, lang) + withId(r, r.basis) + r.later)
      const left = unfinished.length - dueNow.length - shown.length
      if (left > 0) lines.push(W.more(left))
      lines.push(yRows.slice(-3).some(saidByThem) ? W.mixed : W.tail)
      return joinLines(lines)
    })
  } catch (error) {
    if (strict) throw error
    if (typeof onError === 'function') onError(error)
    return ''
  }
}

// 确认已展示：写入 flags，之后同一天同一会话不会再出
export function consumeWaking(dataDir, chatKey, { now = new Date(), allowGroup = false, session } = {}) {
  const key = String(chatKey || '').trim()
  if (!mayShow(key, allowGroup)) return false
  if (session) {
    session.woken = key + '|' + dayStr(now)
    return true
  }

  const dir = path.join(dataDir, 'plugin-data', 'biomimetic-memory')
  return withWriteLock(dir, () => {
    const flag = path.join(dir, 'waking-flags.json')
    let flags = {}
    try {
      const saved = JSON.parse(readLogText(flag))
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) flags = saved
    } catch (error) {
      // 暂时读不到时不能拿空的盖掉别的会话。内容本来就坏了的，读的那一侧也当没有，重新记起，不然每次都会再出现一遍。
      if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
    }
    flags[key + '|' + dayStr(now)] = new Date().toISOString()
    writeFileAtomic(flag, JSON.stringify(flags))
    return true
  }, { create: true })
}

export function leaveNote(dataDir, text) {
  const dir = path.join(dataDir, 'plugin-data', 'biomimetic-memory')
  fs.mkdirSync(dir, { recursive: true })
  const row = { at: new Date().toISOString(), day: dayStr(), text: clipText(String(text || ''), 300) }
  const file = path.join(dir, 'notes-to-tomorrow.jsonl')
  try {
    withFileLock(file + '.lock', () => appendLine(file, row))
  } catch (error) {
    throw Object.assign(new Error('Cannot save note.（留言写入失败。）'), { code: error.code })
  }
  return row
}