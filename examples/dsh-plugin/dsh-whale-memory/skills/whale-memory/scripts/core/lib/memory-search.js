// 主动查询档（实验层）：把 search-core.js 的 searchRows 接到真库上。
// 只读「现在看得见、出处也都看得见」的经历：取行走 memory-layers.js 的 sourcedVisibleRows（跟 visibleEvents
// 同一份规则），再加一道 keep（旧格式、旧别名、会话键不是字符串、没有可交付内容的行都不进，也不能当出处），
// 交给 searchRows 之前按白名单裁字段。只读不写，不调模型，不联网。
import fs from 'node:fs'
import path from 'node:path'
import { parseAsOf } from './as-of.js'
import { isThenable, sourcedVisibleRows } from './memory-layers.js'
import { laterNoteHasContent, passagesOf, projectRecord, searchRows } from './search-core.js'
import { DB_FILE, checkFileSources, missingSourceMessage } from './sqlite-store.js'
import { notesSince, sourceGraph, updatedThrough } from './refs-updated.js'
import { keyOf, readVectors, sameModel, unit } from './vector-file.js'
import { languageOf } from './embed-quiz.js'
import { BASIS_LIMITS, directBasis } from './direct-basis.js'
import { currentEvidence, currentProblem } from './current-evidence.js'
import { parseTime } from './instant.js'
import { allNamed, besides, ownNotes, withPeople } from './with-person.js'

// 报错只用这几种。message 固定：不带路径、条数、原文，也不带 cause 和宿主的错误原文
export const SEARCH_ERROR_MESSAGES = Object.freeze({
  SEARCH_ARG_INVALID: 'The search arguments are invalid.（查询参数不对。）',
  SEARCH_BACKEND_UNSUPPORTED: 'This database cannot be used for this operation.（此库无法用于本次操作。）',
  SEARCH_ALLOWS_INVALID: 'The visibility check (allows) must return true or false synchronously.（可见性判断 allows 要同步返回 true 或 false。）',
  SEARCH_STORE_UNREADABLE: 'The memory store could not be read, so nothing is returned.（记忆库读不出来，这次什么都不交出。）',
  SEARCH_STORE_BUSY: 'The memory store changed while it was being read; search again shortly.（读的过程中记忆库变了，稍后再查。）',
  SEARCH_EMBED_FAILED: 'The embedding function did not return usable vectors.（向量服务没给出能用的向量。）',
  SEARCH_INTERNAL: 'Internal error in search.（查询内部出错。）'
})

export function searchError(code, missing) {
  const known = Object.prototype.hasOwnProperty.call(SEARCH_ERROR_MESSAGES, code) ? code : 'SEARCH_INTERNAL'
  const error = new Error(known + '：' + SEARCH_ERROR_MESSAGES[known])
  error.code = known
  // 只从计数重建说明，不能透传路径或原文。
  if (known === 'SEARCH_STORE_UNREADABLE' && Number.isSafeInteger(missing) && missing > 0) {
    error.missing = missing
    error.message = known + '：' + missingSourceMessage(missing)
  }
  // HTTP 那边 serve 的 classify 先按 SEARCH_* 分流，不会因为这个标记把库坏了当成 400
  error.publicMessage = true
  return error
}

const OPTION_KEYS = new Set(['allows', 'limit', 'maxChars', 'asOf', 'lang', 'vector', 'embedKind', 'basisChars', 'current', 'limitByOrigin', 'personId'])
const DAY = /^\d{4}-\d{2}-\d{2}$/
const codePoints = (text) => [...text].length
const plainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value))

// 直接使用与查询投影、时效判断相同的完整时点文法。
const fullTime = (value) => Boolean(parseTime(value))

function checkAsOf(value) {
  if (typeof value !== 'string' || !(DAY.test(value) || fullTime(value))) return false
  // 再交给库里的 parseAsOf 试一次：0099-12-31 这类写法文法认、库里不认
  try { parseAsOf(value) } catch { return false }
  return true
}

// 问句的向量归一了再用；不是一串有限的数、全是 0 的，算参数不对
function queryVector(value) {
  const list = value !== null && typeof value === 'object' ? Array.from(value) : []
  return list.every(Number.isFinite) ? unit(list) : null
}

// 只用已知字段和固定范围。未知键也可能是正文，列出允许的字段，不照抄键或值。
function invalid(field, en, zh) {
  const error = searchError('SEARCH_ARG_INVALID')
  error.message = error.code + '：' + field + ' requires ' + en + '.（' + field + ' 需要' + zh + '。）'
  throw error
}

function readOptions(dir, query, options) {
  if (typeof dir !== 'string' || dir === '') invalid('dir', 'a nonempty directory string', '非空目录字符串')
  if (typeof query !== 'string' || !query.trim() || codePoints(query) > 500) invalid('query', 'a nonblank string of 1–500 characters', '1–500 字的非空白字符串')
  if (!plainObject(options)) invalid('options', 'a plain object', '普通对象')
  const given = {}
  for (const key of Reflect.ownKeys(options)) {
    if (typeof key !== 'string' || !OPTION_KEYS.has(key)) {
      const fields = [...OPTION_KEYS].join(', ')
      invalid('options', 'only known fields: ' + fields, '使用以下字段：' + fields)
    }
    const value = options[key]
    if (value === undefined || (key === 'asOf' && value === null)) continue
    given[key] = value
  }
  const { allows = null, limit = 10, asOf = null, lang = 'zh' } = given
  const maxChars = given.maxChars === undefined ? (lang === 'en' ? 32000 : 16000) : given.maxChars
  // allows 必填：一个库装着几段对话时，不传就等于全放行（A 设计 v0.4 第三节第 5 条）
  if (typeof allows !== 'function') invalid('allows', 'a function returning true or false synchronously', '同步返回 true 或 false 的函数')
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 20) invalid('limit', 'an integer from 1 to 20', '1 到 20 之间的整数')
  if (maxChars !== null && (!Number.isSafeInteger(maxChars) || maxChars < 2000)) invalid('maxChars', 'an integer >= 2000 or null', '不小于 2000 的整数或 null')
  if (lang !== 'zh' && lang !== 'en') invalid('lang', 'zh or en', 'zh 或 en')
  if (asOf !== null && !checkAsOf(asOf)) invalid('asOf', 'YYYY-MM-DD, a full timestamp with time zone, or null', '有效日期 YYYY-MM-DD、带时区的完整时间或 null')
  const { basisChars, current, limitByOrigin = false, personId } = given
  if (personId !== undefined && !allNamed(personId)) invalid('personId', 'a nonblank id, or a list of nonblank ids', '非空的编号，或一列编号，里头也不能有空的')
  if (typeof limitByOrigin !== 'boolean') invalid('limitByOrigin', 'true or false', 'true 或 false')
  if (current !== undefined) {
    const problem = currentProblem(current, asOf)
    if (problem) invalid(...problem)
  }
  if (basisChars !== undefined && (!Number.isSafeInteger(basisChars) ||
    basisChars < BASIS_LIMITS.min || basisChars > BASIS_LIMITS.max)) {
    const range = BASIS_LIMITS.min + '–' + BASIS_LIMITS.max
    invalid('basisChars', 'an integer in ' + range, range + ' 之间的整数')
  }
  const common = { allows, limit, maxChars, asOf, lang, ...(current ? { current } : {}),
    ...(basisChars ? { basisChars } : {}), limitByOrigin, ...(personId === undefined ? {} : { personId }) }
  if (!('vector' in given) && !('embedKind' in given)) return common
  // 按意思找：向量和算它的模型的名字，要一起给
  const vector = queryVector(given.vector)
  const { embedKind } = given
  if (!vector) invalid('vector', 'a nonzero vector of finite numbers with embedKind', '非零的有限数值向量，与 embedKind 一起给')
  if (typeof embedKind !== 'string' || !embedKind.trim()) invalid('embedKind', 'a nonblank model name string with vector', '非空白模型名，与 vector 一起给')
  return { ...common, vector, embedKind }
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Reflect.ownKeys(value)) deepFreeze(value[key])
  }
  return value
}

// 宿主的 allows：每行交给它一份全新的、整份深冻结的拷贝；只认严格的 true / false。
// 返回 thenable 时先接住它的 rejection，再报错：没人接的 rejection 会让宿主进程退出。
function guardAllows(allows, marker) {
  const invalid = () => {
    const error = searchError('SEARCH_ALLOWS_INVALID')
    marker.add(error)
    return error
  }
  return (row) => {
    const { id, source, chatKey, at, day, kind } = row
    const view = deepFreeze(structuredClone({ id, source, chatKey, at, day, kind, state: row.then?.state }))
    let out
    try { out = allows(view) } catch { throw invalid() }
    if (out === true || out === false) return out
    if (isThenable(out)) {
      try { Promise.resolve(out).then(undefined, () => {}) } catch { }
    }
    throw invalid()
  }
}

// 进不了的行也不能当出处：引用它们的行一并进不来（keep 在 sourcedRows 里跟封存、撤回同一处判）
function eligible(row) {
  if (row.legacy || typeof row.id !== 'string' || row.id === '' || row.formerId) return false
  if (row.chatKey !== undefined && row.chatKey !== null && typeof row.chatKey !== 'string') return false
  return projectRecord(row).hasContent
}

// refsUpdated：引用的那件在这条写下之后又添了后记。byId 只有放行的行，也只数交得出去的后记。
// 隔着别的依据引用到的排在后面，多一个 through：从直接引用的那条起、一路经过的编号。
const graphs = new WeakMap()
function refsUpdated(row, byId) {
  const notesOf = (id) => (byId.get(id)?.later || []).filter((note) => plainObject(note) && laterNoteHasContent(note))
  if (!graphs.has(byId)) {
    graphs.set(byId, sourceGraph(byId.keys(), (id) => byId.has(id) ? { key: id, id, refs: byId.get(id).then?.refs, notes: () => notesOf(id) } : null))
  }
  const direct = (Array.isArray(row.refsInfo) ? row.refsInfo : []).flatMap((p) => {
    const since = p.laterSince && notesSince(notesOf(p.id), row.at)
    return since ? [{ id: p.id, count: since.count, latest: since.last.at }] : []
  })
  return [...direct, ...updatedThrough(row.id, row.then?.refs, row.at, graphs.get(byId))
    .map(({ node: source, since, through }) => ({ id: source.id, count: since.count, latest: since.last.at, through }))]
}

// 白名单投影：别的经历的字段（反向引用、联想、章节、摘要）、refs、unfinished 一律不交进去。
// 后记先筛再交：没有可交付字段的整条去掉，laterIndex 只数留下来的后记。
function projectRow(row, lang, byId, withRefs = false) {
  const updated = refsUpdated(row, byId)
  const then = row.then || {}
  const { quote } = then
  // 中文附块、显式请求的直接依据、名次按出处数，才需要引用边。引用标识不参与评分。
  const refs = (lang === 'en' && !withRefs) || !Array.isArray(then.refs) ? [] : then.refs.filter((id) => typeof id === 'string')
  return {
    id: row.id, source: row.source, chatKey: row.chatKey, at: row.at,
    then: { text: then.text, scene: then.scene, thought: then.thought, feeling: then.feeling,
      quote: quote && { text: quote.text, source: quote.source }, state: then.state,
      ...(refs.length ? { refs } : {}) },
    ...(updated.length ? { refsUpdated: updated } : {}),
    later: (Array.isArray(row.later) ? row.later : [])
      .filter((note) => plainObject(note) && laterNoteHasContent(note))
      .map(({ at, thought, feeling }) => ({ at, thought, feeling }))
  }
}

// 现在看得见、出处也都看得见的行。marker 认得出是 allows 自己抛的那一个
export function migratedSearch(dir) {
  let file
  try { file = fs.statSync(path.join(dir, DB_FILE), { throwIfNoEntry: false }) }
  catch { throw searchError('SEARCH_STORE_UNREADABLE') }
  if (file && (!file.isFile() || !file.size)) throw searchError('SEARCH_BACKEND_UNSUPPORTED')
  return Boolean(file)
}

function visibleRows(dir, { asOf = null, allows, strictEvidence = false } = {}, marker = null) {
  try {
    return sourcedVisibleRows(dir, { asOf, backend: 'file', allows, keep: eligible, strictEvidence })
  } catch (error) {
    if (marker?.has(error)) throw searchError('SEARCH_ALLOWS_INVALID')
    if (error?.code === 'MEMORY_CHANGED' || error?.code === 'STORE_BUSY') throw searchError('SEARCH_STORE_BUSY')
    throw searchError('SEARCH_STORE_UNREADABLE', error?.code === 'STORAGE_SOURCE_DIVERGED' ? error.missing : undefined)
  }
}

const idsOf = (rows) => new Map(rows.map((row) => [row.id, row]))

/**
 * 要算向量的字（refresh-vectors.js 用）：现在没封存、没撤回、出处也看得见的每一条，一段一个 { id, text }。
 * 不给 view，哪个会话的都在里面：向量整个库共用一份，谁能看见谁，查的时候 allows 再挡。
 * view 是 { allows, asOf }：只要这一问看得见的那几段，补算时拿它排先后。
 */
export function searchablePassages(dir, view) {
  if (migratedSearch(dir)) throw searchError('SEARCH_BACKEND_UNSUPPORTED')
  const rows = visibleRows(dir, view && { asOf: view.asOf, allows: guardAllows(view.allows, new WeakSet()) })
  if (migratedSearch(dir)) throw searchError('SEARCH_BACKEND_UNSUPPORTED')
  const byId = idsOf(rows)
  return rows.flatMap((row) => passagesOf(projectRecord(projectRow(row, 'zh', byId))).map(({ text }) => ({ id: row.id, text })))
}

// 交给 searchRows 的 meaning。文件读不出来，当作还没算：照字面排，不挡这次查询
function meaningOf(dir, query, { vector, embedKind }, probe) {
  let lines = new Map()
  let languages = null
  let stored = null
  try { ({ lines, languages, probe: stored } = readVectors(dir, embedKind)) } catch { }
  return {
    query: vector,
    same: !probe || !stored || sameModel(stored, probe),
    known: !languages || languages[languageOf(query)],
    of: (id, text) => {
      const found = lines.get(keyOf(id, text))
      return found && unit(found.vector)
    }
  }
}

/** 参数不对就抛 SEARCH_ARG_INVALID。要先等向量才查的（search-by-meaning.js），等之前拿它问一声 */
export function checkSearchOptions(dir, query, options) {
  return readOptions(dir, query, options)
}

/**
 * searchMemory(dir, query, options) → searchRows 的完整结果 { status, text, moreGroups, items }。
 * options：allows（必填，宿主的可见性判断，同步返回 true / false）、limit（1–20，默认 10）、
 * maxChars（≥ 2000 或 null 不限，默认中文 16000、英文 32000）、asOf（YYYY-MM-DD 或带时区的完整时间）、lang（zh / en）、
 * limitByOrigin（true 时 limit 数的是出处：都从同一条记录来的几条共用一个名次，见 search-core.js 的 candidatesByOrigin）、
 * personId（只查跟这个人的，看宿主写在 state.personId 里的；给一列就要他们都在场）、
 * vector 和 embedKind（一起给：问句的向量，和算它的模型的名字。先后就按字面、意思各一半排，结果多一个 vectors 说用没用上；
 * 库里那一头要先用 refreshVectors 算好）。
 * probe 只给 search-by-meaning.js 用，不算公开的：认模型那句话（PROBE）现在算出来的向量，拿来看服务底下换没换模型。
 */
export function searchMemory(dir, query, options = {}, probe = null) {
  const args = checkSearchOptions(dir, query, options)
  const migrated = migratedSearch(dir)
  const marker = new WeakSet()
  const rows = visibleRows(dir, { asOf: args.asOf, allows: guardAllows(args.allows, marker),
    strictEvidence: Boolean(args.basisChars || args.current) }, marker)
  if (migrated !== migratedSearch(dir)) throw searchError('SEARCH_STORE_BUSY')
  let storage
  if (migrated) {
    try { storage = { backend: 'file', relation: checkFileSources(dir) } }
    catch (e) { throw searchError(e.code === 'STORE_BUSY' ? 'SEARCH_STORE_BUSY' : 'SEARCH_STORE_UNREADABLE', e.missing) }
    if (storage.relation === 'none') throw searchError('SEARCH_STORE_BUSY')
  }
  try {
    const { limit, maxChars, lang, limitByOrigin } = args
    // allows 和出处检查仍看全体。按人挑过后再算更新和直接依据，引用了别人的回想本身还在。
    const isWith = args.personId === undefined ? null : withPeople(args.personId)
    const scoped = isWith ? rows.filter(besides(isWith)).map((row) => ({ ...row, later: ownNotes(row) })) : rows
    const byId = idsOf(scoped)
    const projected = scoped.map((row) => projectRow(row, lang, byId, Boolean(args.basisChars || limitByOrigin)))
    const result = searchRows(isWith ? projected.filter((_, i) => isWith(scoped[i])) : projected, query, {
      limit, maxChars, lang, limitByOrigin,
      ...(args.vector && !migrated ? { meaning: meaningOf(dir, query, args, probe) } : {}),
      ...(lang === 'en' ? { noteVariant: 'N1', packing: 'top1whole' } : { noteVariant: 'A', later: true })
    })
    const basis = args.basisChars && directBasis(result.items, projected, args.basisChars)
    const reply = { ...result, ...(basis ? { basis } : {}),
      ...(storage ? { storage, vectors: { used: false, reason: 'sqlite' } } : {}) }
    if (!args.current) return reply
    // 宿主标注的冲突不能因少看一条变成确认。用完整依据核对，涉及范围外的原文就不交付。
    const evidence = args.personId === undefined ? projected
      : projected.concat(rows.filter(row => !byId.has(row.id)).map(row => projectRow(row, lang, byId)))
    const current = currentEvidence(reply, evidence, args.current, args.asOf)
    if (current.sources?.some(source => !byId.has(source.id))) return { ...reply, current: { status: 'unknown', reason: 'incomplete', evidence: [] } }
    return { ...reply, current }
  } catch {
    throw searchError('SEARCH_INTERNAL')
  }
}
