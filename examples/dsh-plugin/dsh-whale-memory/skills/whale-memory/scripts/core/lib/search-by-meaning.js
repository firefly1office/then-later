// 给 memory_search 接上算向量的服务（MCP 和本机 HTTP 服务用）：查之前把库里缺的补上，服务不通就照字面答，不让人干等。
// 库函数 searchMemory 不管这些，那边由宿主自己先 refreshVectors，再把问句的向量交进来。
import { askTwice, maybeTooLong } from './embed-error.js'
import { checkSearchOptions, migratedSearch, searchError, searchMemory, searchablePassages } from './memory-search.js'
import { SOURCES, fillVectors, stamp } from './refresh-vectors.js'
import { PROBE, VECTORS_FILE, keyOf, packVector, unpackVector } from './vector-file.js'
import { checkPrefixes } from './embed-prefixes.js'

const FIRST = 27 // 查之前最多补这么多段（三批），剩下的后台接着补
const LOCK_WAIT = 200 // 查一次不该卡在写锁上；别人正在写，就过一会儿再补

/**
 * createMeaningSearch(dir, { embed, embedKind, readonly, signal }) → async (query, options) → searchMemory 的结果。
 * vectors 里多一种没用上的原因 service：算向量的服务不通，或者 wait 毫秒里没答上来。之后 quiet 毫秒不再去问，照字面答。
 * embed(texts, signal)：signal 中止了，手上的请求也该停下。readonly 时不补、不写文件，已经算好的照用。
 */
export function createMeaningSearch(dir, { embed, embedKind, readonly = false, signal = null, wait = 2000, quiet = 60000, now = () => performance.now(), prefixes: givenPrefixes } = {}) {
  const prefixes = checkPrefixes(givenPrefixes)
  if (!prefixes) throw searchError('SEARCH_ARG_INVALID')
  const skip = new Set() // 算不出的那几段（截短了也不收），这个进程里不再试
  let askAgain = 0 // 服务不通，到这一刻再去问
  let fillAgain = 0 // 补的时候出了别的错（盘满、写锁被占着，单单哪一段赶上服务出错），到这一刻再补
  let settled = '' // 上次补完时那几个文件的样子
  let first = null // 正在补的这一趟里，头 27 段那一截。整趟补完才清掉
  let whole = null // 正在补的这一整趟，连后台那截
  let apart = false // 这个服务一次只收一段

  // 问句的向量、认模型那句的向量。两段一起送；一起送不收、分开送收的，往后都分开
  async function askBoth(query, signal) {
    // 第一次调用、重试和拆分之间都可能完成迁移。
    const ask = (texts) => askTwice(() => {
      if (migratedSearch(dir)) throw searchError('SEARCH_BACKEND_UNSUPPORTED')
      return embed(texts.map(text => (text === PROBE ? prefixes.text : prefixes.query) + text), signal)
    })
    const together = !apart
    if (together) {
      try {
        const both = await ask([query, PROBE])
        if (both.length === 2) return both
      } catch (error) { if (!maybeTooLong(error)) throw error }
    }
    const both = []
    for (const text of [query, PROBE]) both.push((await ask([text]))[0])
    if (together) apart = true
    return both
  }

  // 补一趟，回来的是头一截：只补这一问看得见的，不然别的会话排在前头，他那几段一直缺着，也看得出库里还有别人的话。
  // 还有剩的在后台接着补。正在补就不另起一趟，后台那截也不用等
  function fill(options, signal) {
    if (first || now() < fillAgain || stamp(dir, [...SOURCES, VECTORS_FILE]) === settled) return first
    const part = async (max, only, more) => {
      const before = stamp(dir, SOURCES)
      const { left, yielded } = await fillVectors(dir, { embed: (texts) => embed(texts, signal), embedKind, max, skip, signal, lockWait: LOCK_WAIT, only, prefixes, ...more })
      if (!left) settled = before + ' ' + stamp(dir, [VECTORS_FILE]) // 该试的都试过了
      return yielded ? 0 : left // 给新写的让路才停下的，不是出了错：下一问就接着补
    }
    first = (async () => {
      const visible = new Set(searchablePassages(dir, options).map(({ id, text }) => keyOf(id, text)))
      // 闲话都留给后台：有词对得上的问句用不着门槛，别让它干等
      return part(FIRST, () => visible, { skipCalm: true })
    })()
    // 后台补闲话时又有人问，那一问排在这一批后头：一批最多占掉它能等的一半工夫
    whole = first.then((left) => left && part(undefined, null, { calmPace: wait / 2, clock: now })).then((left) => { if (left) fillAgain = now() + quiet }).catch((error) => {
      if (signal?.aborted) return
      if (error?.code === 'SEARCH_EMBED_FAILED') askAgain = now() + quiet
      else fillAgain = now() + quiet
    }).then(() => { first = whole = null })
    return first
  }

  return async function search(query, options, requestSignal) {
    const active = signal && requestSignal && AbortSignal.any
      ? AbortSignal.any([signal, requestSignal]) : requestSignal || signal
    checkSearchOptions(dir, query, options)
    if (migratedSearch(dir)) return searchMemory(dir, query, options)
    const byWording = () => {
      const reply = searchMemory(dir, query, options)
      return reply.storage ? reply : { ...reply, vectors: { used: false, reason: 'service' } }
    }
    if (now() < askAgain) return byWording()
    const asked = (async () => {
      // 认模型那句每回都跟着问：服务底下换了模型，名字、长短又都没变的，只有这样看得出来
      const [vector, probe] = await askBoth(query.toWellFormed(), active)
      // askBoth 已分别接上 query / text 前缀，认模型那句始终按原文段处理。
      packVector(vector) // 不能用的在这里抛：是服务的毛病，别到了查的时候报成参数不对
      const got = { vector, probe: unpackVector(packVector(probe)) }
      askAgain = 0 // 来晚了也算数：服务通了，下一问就用得上
      return got
    })()
    const filled = asked.then(() => readonly || active?.aborted ? null : fill(options, active)).catch(() => {})
    let timer
    // 库大时补算、查询会把主线程占住几秒，到点了，回音可能早到了、还没来得及收：先收一轮，再算没答上来
    const late = new Promise((resolve) => { timer = setTimeout(() => { timer = setTimeout(resolve, 20) }, wait) })
    try {
      const got = await Promise.race([asked.catch(() => null), late])
      active?.throwIfAborted()
      if (migratedSearch(dir)) return searchMemory(dir, query, options)
      if (!got) {
        apart = false // 分开问还赶不上的，下一问重新一起问：也许只是那一回没收
        askAgain = now() + quiet
        return byWording()
      }
      await Promise.race([filled, late])
      active?.throwIfAborted()
      const find = () => searchMemory(dir, query, { ...options, vector: got.vector, embedKind }, got.probe, prefixes)
      let found = find()
      // 一个词都没对上（只对上单独写的一个字也算），原文或者门槛又还没算齐：后台正在补，剩下的工夫都等它
      const waiting = found.vectors.reason === 'line' || (found.vectors.reason === 'missing' && (!found.items.length || found.vectors.wording === false))
      if (waiting && whole && await Promise.race([whole.then(() => true), late.then(() => false)])) {
        active?.throwIfAborted()
        if (migratedSearch(dir)) return searchMemory(dir, query, options)
        found = find()
      }
      if (found.vectors.reason === 'model') settled = '' // 换了模型：下一问全部重算
      return found
    } finally { clearTimeout(timer) }
  }
}
