import { writtenOn } from './as-of.js'
import { readLayers, sourcedVisibleRows } from './memory-layers.js'
import { hasReminders, sortByDay, stillOpen } from './remind.js'
import { recallDual } from './dual-recall.js'
import { isPrivateKey } from './waking.js'
import { withConsistentReadAsync } from './consistent-read.js'
import { basisHint, joinLines, laterHint, theirWords } from './stored-lines.js'

const DAY = 86400000
// 递出来的那句前面的标签：zh（默认，原样不变）/ en
const LABELS = {
  zh: {
    working: '我先前记下的未完事项：', episodic: '相关经历的原文：', theirs: '相关经历的原文，', reflective: '我记录过的想法或感受：',
    then: '我当时记下的想法或感受：', later: '我后来记下的想法或感受：'
  },
  en: {
    working: 'Left unfinished earlier: ', episodic: 'Original text of a related experience: ', theirs: 'Original text of a related experience. ', reflective: 'A thought or feeling on record: ',
    then: 'A thought or feeling recorded at the time: ', later: 'A thought or feeling recorded later: '
  }
}

// One controller per authenticated conversation. The host supplies the scope
// and invokes this hook on incoming turns or wake events, before building context.
export function createActiveMemory(dir, { chatKey, allows, port, embed, prefixes, now = Date.now, lang = 'zh' }) {
  if (typeof allows !== 'function') throw Error('a host visibility predicate is required')
  const seen = new Map()
  const dueShown = new Map()
  let lastWakeId = null
  let latestTurn = -1
  return async function onEvent({ turn, trigger, text = '', context = '' }, signal) {
    const quiet = reason => ({ block: '', reason })
    if (!isPrivateKey(chatKey)) return quiet('not-private')
    if (!['wake', 'message'].includes(trigger)) throw Error('unknown memory trigger')
    if (!Number.isSafeInteger(turn) || turn < 0) throw Error('turn must be a nonnegative integer')
    if (turn <= latestTurn) return quiet('already-processed')
    // 直接交给数组 map 的，第二个参数是下标，不是取消信号
    if (typeof signal?.throwIfAborted !== 'function') signal = undefined
    const options = { allows, port, embed, prefixes, context, signal, deep: false }
    // 重试期间只读 seen / lastWakeId，不推进轮次。核验通过后才统一提交一次。
    const planned = await withConsistentReadAsync(dir, async () => {
      const time = now()
      const recent = id => seen.has(id) && time - seen.get(id) < DAY
      let item
      if (trigger === 'wake') {
        const open = readLayers(dir, { ...options, layer: 'working' })
        const start = open.findIndex(r => r.id === lastWakeId) + 1
        // 写了哪天想起的：没到不递，到了排在前头；好几件都到了，就轮着来，最久没递过的先
        const { due, waiting } = sortByDay(hasReminders(dir) ? sourcedVisibleRows(dir, { allows }).filter(stillOpen) : [], new Date(time))
        due.sort((a, b) => (dueShown.get(a.id) ?? 0) - (dueShown.get(b.id) ?? 0))
        const early = new Set(waiting.map(r => r.id))
        const turn = due.map(r => open.find(o => o.id === r.id)).filter(Boolean).concat(open.slice(start), open.slice(0, start))
        const row = turn.find(r => !recent(r.id) && !early.has(r.id))
        if (row) item = { id: row.id, layer: 'working', passage: row.fields[0], due: due.some(r => r.id === row.id) }
      } else {
        const hit = (await recallDual(dir, text, options)).items[0]
        if (hit) item = { id: hit.id, layer: hit.layer, passage: hit.passages[0] }
      }
      if (!item || recent(item.id)) return { result: quiet('nothing-due') }
      const row = readLayers(dir, { ...options, includeDay: true }).find(r => r.id === item.id)
      const field = row?.fields.find(f => f.source === item.passage.source && f.text.includes(item.passage.text))
      if (!field) {
        return { result: quiet('no-longer-open') }
      }
      const labels = LABELS[lang === 'en' ? 'en' : 'zh']
      const date = writtenOn(field.day, lang)
      // 递的已经是最近那笔想法的全文，就不用再说一遍
      const later = row.fields.filter(f => /^(?:later\[\d+\]\.thought|unfinishedState\.(?:earlier\[\d+\]\.)?note)$/.test(f.source)), last = later.at(-1)
      const said = last && field.source === last.source && item.passage.text.includes(last.text)
      const hint = said ? '' : laterHint(later.map(f => f.text), lang)
      // 原话是对方说的就写明，不然里面的「我」会当成她自己；她自己的想法、待办照旧
      const theirs = row.speaker === 'user' && field.source === 'then.text'
      const result = { block: joinLines([(theirs ? labels.theirs + theirWords(true, lang) : labels[item.layer]) + item.passage.text + date + hint + basisHint(row.refsUpdated, lang)]), id: item.id, source: item.passage.source,
        ...(theirs ? { speaker: 'user' } : {}), layer: item.layer, reason: item.layer === 'working' ? 'open-item' : 'related-passage' }
      return { result, item }
    }, { retry: trigger === 'wake' })
    // 另一个异步轮次先完成时，旧轮次不能倒着覆盖新状态。
    signal?.throwIfAborted()
    if (turn <= latestTurn) return quiet('superseded')
    latestTurn = turn
    // 等待期间别的轮次可能已递出同一件事。按提交时的记录复核，不用旧快照覆盖它。
    const delivered = now()
    for (const [id, at] of seen) if (delivered - at >= DAY) seen.delete(id)
    if (planned.item) {
      if (seen.has(planned.item.id)) return quiet('nothing-due')
      seen.set(planned.item.id, delivered)
      // 到日子的那件不算轮到了哪儿：不然它天天排头，后面总从它的下一件起，别的几件一周都轮不上
      if (planned.item.due) dueShown.set(planned.item.id, delivered)
      else if (trigger === 'wake') lastWakeId = planned.item.id
    }
    return planned.result
  }
}
