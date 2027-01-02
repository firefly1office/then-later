import { internals as expInternals } from './self-experience.js'
import { readAll as readTombstones } from './tombstones.js'
import { byTime, localDay } from './as-of.js'
import { beforeImaginedLabel } from './event-evidence.js'
import { withConsistentRead } from './consistent-read.js'
import { happenedOn } from './with-person.js'
import { closingNote, saidByThem } from './stored-lines.js'
import { refsUpdatedOf } from './refs-updated.js'

export const layers = ['working', 'episodic', 'reflective', 'then', 'later']

const initialAnchor = /当时|那(?:个?时候|时|会儿?)|起初|最初|一开始|最开始|刚[^，。！？；\n]{0,28}?(?:时(?:候)?|那会儿)/
const laterAnchor = /后来|事后|过后|之后|再回(?:想|看)|回头(?:看|想)|如今|现在/
const mental = /觉得|觉着|感觉|感受|想法|看法|心(?:里|情|境)|认为|以为|意识到|我(?:才)?发现|喜欢|担心|害怕|紧张|安心|开心|难过|高兴|激动|失望|放[心松]|松了?口气|(?:怎么|怎样|如何)(?:想|看待)|想(?:的是什么|些什么|什么)/
const elliptical = /^(?:那|所以|那么)?(?:当时|那时(?:候)?|后来|之后|现在)(?:呢|怎么样)?[呀啊呢？?。\s]*$/
const factSlot = /谁|何(?:人|时|处)|哪(?:里|儿|个|天|位|一|种|张)|几(?:点|个|位)|什么/

function asksAboutReflection(focus) {
  // A feeling can describe the object of a factual question. In “我喜欢的
  // 那本书是谁写的”, the relative clause identifies the book; the slot asks
  // for its author. Keep nominalized predicates such as “我担心的是谁”.
  const relative = /的(?!是|有|[吗呢呀啊？?]|$)(.+)/.exec(focus)
  if (relative && factSlot.test(relative[1])) focus = relative[1]
  if (/^(?:当时|那时候?|后来)?(?:究竟|到底)?(?:是)?(?:谁|哪[个位]人?)(?:当时|后来)?(?:觉得|感到|感觉|认为|喜欢|担心)/.test(focus)) return false
  return mental.test(focus)
}

function anchor(text) {
  const then = initialAnchor.test(text)
  const later = laterAnchor.test(text)
  return then === later ? null : then ? 'then' : 'later'
}

// Time words also occur in questions about repairs, places and people. Only
// restrict an all-layer query if the requested answer is a thought or feeling.
export function resolveRecallLayer(query, layer = 'all', context = '') {
  if (layer !== 'all' && layer !== 'reflective') return layer
  const clauses = query.trim().split(/[，,。；;！!？?\n]+/).map(s => s.trim()).filter(Boolean)
  const focus = clauses.at(-1) || ''
  const asksReflection = layer === 'reflective' || asksAboutReflection(focus) ||
    (elliptical.test(query.trim()) && asksAboutReflection(context))
  if (!asksReflection) return layer
  return anchor(query) || layer
}

export const isThenable = (value) => {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return false
  try { return typeof value.then === 'function' } catch { return true }
}

// 宿主的可见性判断要当场回答。异步函数给的 Promise 总是真值，照单全收就把别的聊天里的事递出来了。
// 先接住它的 rejection 再报错：没人接的 rejection 会让宿主进程退出。
function answered(out) {
  if (!isThenable(out)) return out
  try { Promise.resolve(out).then(undefined, () => {}) } catch { }
  throw Object.assign(new TypeError('The visibility check (allows) must return true or false synchronously.（可见性判断 allows 要同步返回 true 或 false。）'), { code: 'SEARCH_ALLOWS_INVALID' })
}

// A reflection may cite another event. Admit it only after every cited
// source is visible. Missing sources and cycles cannot establish provenance.
function sourcedRows(rows, allows, retired, keep) {
  // keep 在前、allows 在后：visibleEvents 的 keep 恒真，宿主 allows 被调用的次数和先后不变
  const available = rows.filter(row => !retired.has(row.id) && !row.sealed && !row.duplicateOf && keep(row) && answered(allows(row)))
  const aliases = new Map()
  for (const row of available) {
    aliases.set(row.id, row.id)
    if (row.formerId && !retired.has(row.formerId)) aliases.set(row.formerId, row.id)
  }
  const ready = []
  const waiting = new Map()
  const children = new Map()
  for (const row of available) {
    const refs = new Set(row.then.refs || [])
    if (!refs.size) ready.push(row.id)
    waiting.set(row.id, refs.size)
    for (const ref of refs) {
      const parent = aliases.get(ref)
      if (!parent) continue
      if (!children.has(parent)) children.set(parent, [])
      children.get(parent).push(row.id)
    }
  }
  for (let i = 0; i < ready.length; i++) for (const child of children.get(ready[i]) || []) {
    const remaining = waiting.get(child) - 1
    waiting.set(child, remaining)
    if (!remaining) ready.push(child)
  }
  const admitted = new Set(ready)
  return available.filter(row => admitted.has(row.id))
}

// 默认视图 + 墓碑 + 出处规则。visibleEvents 和 searchMemory（memory-search.js）都走这一条，规则只有一份。
// 只从选项里取列明的键，别的键一律不往下传。不写进 memory-layers.d.ts：公开的 memoryLayers 运行时
// 导出的是 public-memory-layers.js，那里没有它。
// 经历、墓碑和来源闭包在同一次一致读里完成；读的过程中库变了就整次重算一次，再变抛 MEMORY_CHANGED。
export function sourcedVisibleRows(dir, options = {}) {
  return withConsistentRead(dir, () => sourcedVisibleRowsOnce(dir, options), { strictEvidence: options.strictEvidence === true })
}

function sourcedVisibleRowsOnce(dir, { asOf = null, backend = 'file', allows = () => true, keep = () => true, strictEvidence = false } = {}) {
  // 默认视图（封存按现在算）；引用了看不见的经历的回想也一起关掉（出处规则，见 visibility.js 的 closeDependents）
  const rows = expInternals.loadView(dir, { asOf, backend, closeDependents: true, strictEvidence })
  const tombstones = readTombstones(dir, { strictUtf8: strictEvidence })
  if (tombstones.bad) throw Error('unreadable memory tombstone')
  const retired = new Set()
  for (const mark of tombstones.rows) {
    retired.add(mark.id)
    for (const id of mark.ids || []) retired.add(id)
    // After erasure a surviving legacy row may appear to own a once-shared id.
    // Such an id still cannot establish the source of a derived memory.
    if (mark.ambiguousIds !== undefined && !Array.isArray(mark.ambiguousIds)) throw Error('invalid tombstone aliases')
    for (const id of mark.ambiguousIds || []) retired.add(id)
  }
  return sourcedRows(rows, allows, retired, keep)
}

// Views share an event id and its seal. Keep original field paths for citations.
export function visibleEvents(dir, { asOf = null, backend = 'file', allows = () => true, includeDay = false } = {}) {
  return sourcedVisibleRows(dir, { asOf, backend, allows }).map(row => {
    // loadAll also attaches backlinks and summaries of other events. The
    // recall boundary exports only this event's fields and admitted source ids.
    const { text, scene, thought, quote, feeling, refs } = row.then
    const closed = ['done', 'shelved'].includes(row.unfinishedState?.choice)
    // state 不往外给，只说这两样：事情是哪天的、是不是对方说的
    const happened = happenedOn(row)
    // includeDay：自动递的那条路自己用，另带上引用的那几件后来有没有添后记
    const updated = includeDay ? refsUpdatedOf(row) : []
    return { id: row.id, at: row.at, day: row.day, ...(happened ? { happened } : {}), ...(saidByThem(row) ? { speaker: 'user' } : {}), kind: row.kind, weight: row.weight,
      then: { text, scene, thought, quote: quote && { text: quote.text, source: quote.source }, feeling, refs,
        unfinished: closed ? '' : row.then.unfinished },
      later: row.later.map(({ at, day, thought, feeling }) => ({ at, day, thought, feeling })),
      ...(closed ? { unfinishedState: { ...row.unfinishedState } } : {}), ...(updated.length ? { refsUpdated: updated } : {}) }
  })
}

function projectLayers(dir, options, includeBackground) {
  const { layer = 'all' } = options
  if (layer !== 'all' && !layers.includes(layer)) throw Error('unknown memory layer')
  const entries = []
  for (const row of visibleEvents(dir, options)) {
    const fields = []
    const add = (kind, source, raw, record = row) => {
      // 0.40：「（想象）」标签后面的部分不当作可引用的原文（见 event-evidence.js）
      const text = typeof raw === 'string' ? beforeImaginedLabel(raw) : raw
      if ((layer === 'all' || layer === kind) && typeof text === 'string' && text.trim()) {
        // 旧后记可能没写时间。at 照旧给经历的时间；它自己是哪天写的看 day，不知道就是空的
        fields.push({ layer: kind, source, text, at: record.at ?? row.at, ...(options.includeDay && { day: record.day || localDay(record.at) }) })
      }
    }
    const t = row.then
    add('working', 'then.unfinished', t.unfinished)
    add('episodic', 'then.text', t.text)
    add('episodic', 'then.scene', t.scene)
    add('episodic', 'then.quote.text', t.quote?.text)
    add('episodic', 'then.quote.source', t.quote?.source)
    const then = layer === 'then' ? 'then' : 'reflective'
    const later = layer === 'later' ? 'later' : 'reflective'
    add(then, 'then.thought', t.thought)
    for (const [i, word] of (t.feeling || []).entries()) add(then, 'then.feeling[' + i + ']', word)
    // 结掉时写的那句备注按日子插进去，出处写它自己的位置；后记的编号不挪
    const notes = [...row.later.map((note, i) => ({ note, source: 'later[' + i + '].thought', i })), ...closingNote(row).map(note => ({ note, source: 'unfinishedState.note' }))]
    for (const { note, source, i } of byTime(notes, one => one.note)) {
      add(later, source, note.thought, note)
      for (const [j, word] of (note.feeling || []).entries()) add(later, 'later[' + i + '].feeling[' + j + ']', word, note)
    }
    const contextual = includeBackground && (layer === 'then' || layer === 'later')
    // A named event without a thought at this time is a legitimate reason to
    // abstain. Let it compete for event identity without supplying an answer.
    if (!fields.length && !contextual) continue
    const entry = { id: row.id, sourceIds: row.then.refs || [], ...(row.happened ? { happened: row.happened } : {}), ...(row.speaker ? { speaker: row.speaker } : {}), ...(row.refsUpdated ? { refsUpdated: row.refsUpdated } : {}), fields }
    if (contextual) {
      entry.background = []
      for (const key of ['text', 'scene']) {
        const value = typeof t[key] === 'string' ? beforeImaginedLabel(t[key]) : ''
        if (value.trim()) {
          entry.background.push({ source: 'then.' + key, text: Array.from(value).slice(0, 160).join(''), at: row.at })
        }
      }
      if (!fields.length && !entry.background.length) continue
    }
    entries.push(entry)
  }
  return entries
}

export function readLayers(dir, options = {}) {
  return projectLayers(dir, options, false)
}

// Background helps resolve a pronoun in a short thought. It is never one of
// the answer fields in this view, and the public layer reader omits it.
export function readRecallLayers(dir, options = {}) {
  return projectLayers(dir, options, true)
}
