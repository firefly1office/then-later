// 给「按意思找」补算向量：缺的补上，不该留的清掉（封存了、撤回了的，换了模型的，坏了的行）。
// 向量要等人家算，所以这一步是异步的，跟查询分开：searchMemory 还是同步的，只读这里存好的。
import fs from 'node:fs'
import path from 'node:path'
import { askTwice, malformed, maybeTooLong } from './embed-error.js'
import { quiz } from './embed-quiz.js'
import { isLockTimeout, withWriteLock, writeFileAtomic } from './file-lock.js'
import { appendLog } from './append-line.js'
import { fileVersion, isAppendOnly } from './file-version.js'
import { migratedSearch, searchError, searchablePassages } from './memory-search.js'
import { PROBE, VECTORS_FILE, keyOf, packVector, readVectors, sameModel, unit, unpackVector } from './vector-file.js'
import { SMALL_TALK, SMALL_TALK_BATCH, SMALL_TALK_LINES } from './small-talk.js'
import { checkPrefixes, samePrefixes } from './embed-prefixes.js'

const BATCH = 9 // 加上认模型那句是十段：有的服务一次最多收十段，多一段就整批不收
const SAVE_EVERY = 256
const CALM_SAVE = 45 // 闲话攒够这么多句就存一回：半路被杀掉，下回接着来
const SAVE_AFTER = 5000 // 慢的服务攒不够数，过了这么多毫秒也存一回
const SHORTEST = 200 // 太长、服务收不下的，减半再试；减到这么多字还不行，才算这段算不出
const OPTION_KEYS = new Set(['embed', 'embedKind', 'max', 'prefixes'])

// 要算哪些字，全看这几个文件。它们没变，就不用再读一遍库
export const SOURCES = ['self-experience.jsonl', 'later-events.jsonl', 'seal-events.jsonl', 'tombstones.jsonl']
const statOf = (dir, name) => fs.statSync(path.join(dir, name), { throwIfNoEntry: false })
export const stamp = (dir, names) => names.map((name) => {
  const stat = statOf(dir, name)
  return stat ? stat.size + '@' + stat.mtimeMs : '-'
}).join(' ')
// 封存、撤回都要写这两个文件。写新的、添后记不写它们，只在别的文件末尾往后添
const HIDES = ['seal-events.jsonl', 'tombstones.jsonl']
const GROWS = SOURCES.filter((name) => !HIDES.includes(name))
const versions = (dir) => GROWS.map((name) => fileVersion(path.join(dir, name)))

const head = (text, count) => Array.from(text).slice(0, count).join('')

/**
 * refreshVectors 的里子，参数已经核过。另外多收几样，给 search-by-meaning.js 用：
 * skip（Set）：算不出的那几段的键，这回不试；这回算不出的也记进去。signal：中止了，就算到手上这一批为止，存好再回来。
 * lockWait：写锁最多等几毫秒，不给就照库里的。only：回来一个键的 Set，这一趟只补这几段，别的都算在 left 里。
 * skipCalm：这一趟不补闲话，缺的也算在 left 里。calmPace：一批闲话最多占住服务几毫秒，慢的服务就一批少送几句，不给就不管；clock 是拿来量的钟。
 * 给了 calmPace 的，补闲话时库一变就先停下，多回一个 yielded：新写的那条要先补。
 * 回来的多一个 left：还有几段该试、这回没试成，是 max 到了、叫停了，或者赶上服务出错。
 */
function requireFileOnly(dir) {
  if (migratedSearch(dir)) throw searchError('SEARCH_BACKEND_UNSUPPORTED')
}

export async function fillVectors(dir, options) {
  requireFileOnly(dir)
  try { return await fillFileVectors(dir, options) } catch (error) {
    requireFileOnly(dir)
    throw error
  }
}

async function fillFileVectors(dir, { embed, embedKind, max = Infinity, skip = new Set(), signal = null, lockWait, only = null, prefixes = { query: '', text: '' }, skipCalm = false, calmPace = Infinity, clock = () => performance.now() }) {
  let size = 0
  const ask = async (texts, kind = 'text') => {
    // 宿主按长度截字，会把一个表情劈成两半；有的服务一见半个就整批不收
    requireFileOnly(dir)
    const vectors = await embed(texts.map((text) => {
      const prefix = text === PROBE ? prefixes.text : kind === 'none' ? '' : prefixes[kind]
      return (prefix + text).toWellFormed()
    }))
    requireFileOnly(dir)
    if (!Array.isArray(vectors) || vectors.length !== texts.length) throw malformed('embed must return one vector per text')
    return vectors.map((vector) => {
      let packed
      try { packed = packVector(vector) } catch (error) { throw malformed(error.message) }
      size ||= vector.length
      if (vector.length !== size) throw malformed('embed returned vectors of different sizes')
      return packed
    })
  }
  const askProbe = async () => (await askTwice(() => ask([PROBE])))[0]
  // 服务底下可能半路换了模型。每一批都带着认模型那句一起问，对不上，这一批说不清是谁算的，不要
  let probe
  const check = (again) => { if (!sameModel(unpackVector(probe), unpackVector(again))) throw Object.assign(Error('embedding model changed'), { changed: true }) }
  // 单独一段。算出来是 { vector }；嫌太长、只拿开头去算的，多一个 cut，是送去的字数。
  // 算不出是 { refused }：true 是服务不肯收，再试也一样；false 是它出了错，下回还该试。
  // 还没算出来就看不见了的，是 { gone: true }
  const computeOne = async (text, visible, kind = 'text') => {
    const { length } = Array.from(text)
    for (let cut = length; ; cut = Math.max(SHORTEST, Math.ceil(cut / 2))) {
      if (!visible()) return { gone: true }
      try {
        const [vector] = await ask([head(text, cut)], kind)
        return cut < length ? { vector, cut } : { vector }
      } catch (error) {
        const refused = maybeTooLong(error)
        if (!refused || cut <= SHORTEST) return { refused }
      }
    }
  }
  // 一批报错，就一段一段试：认模型那句还算得出，是这一段自己算不出；连它也算不出，是服务断了，抛错。
  // 等的时候封存了、撤回了的不再送：visible(n) 是第 n 段现在还看不看得见
  const compute = async (texts, visible = () => true, kind = 'text') => {
    try {
      const vectors = await ask([...texts, PROBE], kind)
      check(vectors.pop())
      return vectors.map((vector) => ({ vector }))
    } catch (error) { if (error?.changed) throw error }
    check(await askProbe())
    const out = []
    for (const [n, text] of texts.entries()) out.push(await computeOne(text, () => visible(n), kind))
    check(await askProbe())
    return out
  }

  const locked = (run) => {
    try { return withWriteLock(dir, run, { timeoutMs: lockWait }) } catch (error) { throw isLockTimeout(error) ? searchError('SEARCH_STORE_BUSY') : error }
  }
  // 现在该有哪几段：键 → { id, text }。库没变就用上回读的
  let seen = null
  let current = null
  let hides = null
  let was = null
  const read = () => {
    const now = stamp(dir, SOURCES)
    if (now !== seen) {
      // 样子都在读之前记：读到一半又变了的，下回看得出来
      const before = [now, stamp(dir, HIDES), versions(dir)]
      const all = searchablePassages(dir)
      const next = new Map()
      // 线索排在最后：按意思找只等原文和后记补齐。跟原文一字不差的，算原文
      for (const passage of [...all.filter(({ cue }) => !cue), ...all.filter(({ cue }) => cue)]) {
        const key = keyOf(passage.id, passage.text)
        if (!next.has(key)) next.set(key, passage)
      }
      current = next
      ;[seen, hides, was] = before
    }
    return current
  }
  // 没拿写锁，读的时候可能正赶上别人在写：那就拿着锁再读一遍
  const passages = () => {
    try { return read() } catch (error) {
      if (error?.code !== 'SEARCH_STORE_BUSY') throw error
      return locked(read)
    }
  }
  // 往外送之前，原来看得见的现在还看不看得见：封存、撤回的记录没动，别的文件还是那一个、只在末尾添过（导入会换掉整个文件），就还是上回读的那些，
  // 不为别人刚写的一条把整个库再读一遍。封存、撤回的记录最后看，紧挨着送
  const still = () => versions(dir).every((now, n) => isAppendOnly(was[n], now)) && stamp(dir, HIDES) === hides ? current : passages()
  // 库读不出来就早说，不先去麻烦向量服务
  passages()
  // 认模型那句之外又送了 sent 句，一共用了 took 毫秒，下一批闲话送几句。来回一趟本来就要花的（alone）跟多送一句多花的（each）分开算：
  // 送几句都差不多久的服务，送少了只会拖得更长。光一趟就占掉一半工夫的，少送也让不出来，多花不到一半就照送。一回最多加一倍，免得头一趟量得不准
  let alone = Infinity
  const paceOf = (took, sent) => {
    alone = Math.min(alone, took)
    const each = sent ? (took - alone) / sent : took
    const room = Math.max(calmPace - alone, alone / 2)
    return Math.max(1, Math.min(BATCH, sent ? sent * 2 : BATCH, Math.floor(room / each) || 1))
  }
  const started = clock()
  let saved = started
  try { probe = await askProbe() } catch { throw searchError('SEARCH_EMBED_FAILED') }
  let step = paceOf(clock() - started, 0)
  // 每回往外送原文之前都现看一眼：等服务答话的工夫，可能又封存了、撤回了
  const planned = passages()
  const plannedAt = seen

  // 存着的里头哪几行还能用（kept）。tidy 为真、又一行不差都能用，就没有要清的
  const look = (now) => {
    const old = readVectors(dir, embedKind)
    const same = sameModel(old.probe, unpackVector(probe)) && samePrefixes(old.prefixes, prefixes)
    const kept = new Map(same ? [...old.lines].filter(([key]) => now.has(key)) : [])
    const calm = new Map(same ? [...old.calm].filter(([key]) => key.startsWith(SMALL_TALK_BATCH + '\n')) : [])
    return { kept, calm, same, languages: old.languages, texts: old.texts, calmTexts: old.calmTexts, tidy: same ? old.tidy : !old.texts && !old.calmTexts && !old.probe }
  }
  const { kept, calm: keptCalm, same, languages: known, texts, tidy } = look(planned)
  // 头一回用这个模型，先考它认不认得中文、英文。考过的记在头一行，模型没换就不再考
  const examine = async (sentences) => {
    const out = []
    for (let i = 0; i < sentences.length; i += BATCH) out.push(...await compute(sentences.slice(i, i + BATCH), () => true, 'none'))
    return out.map(({ vector, refused }) => vector ? unit(unpackVector(vector)) : refused ? null : undefined)
  }
  const languages = same ? known : await quiz(examine).catch(() => { throw searchError('SEARCH_EMBED_FAILED') })
  // 只算了开头的那些：拿一段，照当初没收下的长短再问一声。收下了，就是换了个收得更长的服务，这些全部重算。有人等着答的那一趟不问，留给下一趟
  const short = [...kept].filter(([, { cut }]) => cut)
  const longer = !only && short.length > 0 && await ask([head(planned.get(short[0][0]).text, short[0][1].cut * 2)]).then(() => true, () => false)
  const wanted = [...planned].filter(([key]) => !kept.has(key) && !skip.has(key))
    .concat(longer ? short.map(([key]) => [key, planned.get(key)]) : [])
  const calmMissing = planned.size ? SMALL_TALK_LINES.map((text, index) => [SMALL_TALK_BATCH + '\n' + index, { text, index }])
    .filter(([key]) => !keptCalm.has(key) && !skip.has(key)) : []
  const calmWanted = skipCalm ? [] : calmMissing
  const calmShort = planned.size ? SMALL_TALK_LINES.length - keptCalm.size : 0
  const done = { added: 0, removed: 0, failed: 0, missing: 0, calm: calmShort, truncated: 0, languages,
    left: wanted.length + calmMissing.length + (only && short.length ? 1 : 0) }
  let fresh = new Map()
  let freshCalm = new Map()
  // 等向量的时候库可能变了：写之前拿着写锁重新看一遍，这会儿封存了、撤回了的不写。
  const save = () => locked(() => {
    requireFileOnly(dir)
    const now = read()
    const { kept, calm: oldCalm, same, texts, calmTexts, tidy } = look(now)
    const keptCalm = now.size ? oldCalm : new Map()
    const add = []
    const addCalm = []
    for (const [key, { vector, cut }] of fresh) {
      const old = kept.get(key)
      // 已经有了的不重写。原来只算了开头、这回算得更长的才换
      if (!now.has(key) || (old && !(old.cut < (cut ?? Infinity)))) continue
      kept.delete(key)
      const { id } = now.get(key)
      add.push({ cut, line: JSON.stringify({ v: 1, type: 'text', id, hash: key.slice(id.length + 1), model: embedKind, cut, vector }) })
    }
    for (const [key, { vector, index }] of freshCalm) {
      if (!now.size || keptCalm.has(key)) continue
      addCalm.push({ line: JSON.stringify({ v: 1, type: 'calm', model: embedKind, batch: SMALL_TALK_BATCH, index, vector }) })
    }
    const file = path.join(dir, VECTORS_FILE)
    const lines = [...kept.values(), ...add]
    const calmLines = [...keptCalm.values(), ...addCalm]
    if (!tidy || kept.size !== texts || keptCalm.size !== calmTexts || !same) {
      // 带前缀的写成 v 2：0.52 和更早的不认得前缀，让它当这份没有，别把没带前缀的掺进来
      const first = JSON.stringify({ ...((prefixes.query || prefixes.text) ? { v: 2, prefixes } : { v: 1 }), type: 'probe', model: embedKind, languages, vector: probe })
      const nl = Buffer.from('\n')
      const chunks = [Buffer.from(first + '\n')]
      for (const { bytes } of kept.values()) chunks.push(bytes, nl)
      for (const { line } of add) chunks.push(Buffer.from(line + '\n'))
      for (const { bytes, line } of calmLines) chunks.push(bytes || Buffer.from(line), nl)
      requireFileOnly(dir)
      writeFileAtomic(file, Buffer.concat(chunks))
    } else if (add.length || addCalm.length) appendLog(file, [...add, ...addCalm].map(({ line }) => line + '\n').join(''))
    fresh = new Map()
    freshCalm = new Map()
    saved = clock()
    done.added += add.length
    done.removed += texts - kept.size
    done.missing = now.size - lines.length
    done.calm = now.size ? SMALL_TALK_LINES.length - calmLines.length : 0
    done.truncated = lines.filter(({ cut }) => cut).length
  })

  const keys = only?.()
  const todo = (keys ? wanted.filter(([key]) => keys.has(key)) : wanted).slice(0, max)
  // 没有要补的，也没有要清的：不拿锁，不碰文件。考试刚考完、别的还等着补的，先把结论存下
  if (!todo.length && !calmWanted.length && tidy && kept.size === texts && (same || !wanted.length)) {
    done.missing = planned.size - kept.size
    done.truncated = short.length
    return done
  }
  let down = false
  const overdue = () => clock() - saved >= SAVE_AFTER
  for (let i = 0; i < todo.length && !signal?.aborted; i += BATCH) {
    const batch = todo.slice(i, i + BATCH)
    const now = still() // 一批只看一回：一段一段看，看到后面的时候，前面放行过的可能又封存了
    const some = batch.filter(([key]) => now.has(key))
    done.left -= batch.length - some.length
    if (!some.length) continue
    const results = await compute(some.map(([, { text }]) => text), (n) => still().has(some[n][0])).catch(() => null)
    down = !results
    if (down) break
    some.forEach(([key], n) => {
      const { vector, cut, refused, gone } = results[n]
      if (vector) fresh.set(key, { vector, cut })
      else if (!gone) done.failed++
      if (refused) skip.add(key)
      if (vector || refused || gone) done.left--
    })
    // 原文刚补齐，往后只剩线索的，也先存一回：按意思找这就能用
    const next = todo[i + BATCH]?.[1]
    if (fresh.size >= SAVE_EVERY || (next?.cue && !batch[0][1].cue) || (fresh.size && overdue())) save()
  }
  // 先把记忆段落盘：闲话还没算完就叫停，也不丢掉这次已经补好的原文。
  if (fresh.size) save()
  // 闲话不占 max，也不改变原文段的 added / missing；有记忆时才需要这道门槛。
  for (let i = 0; i < calmWanted.length && !down && !signal?.aborted;) {
    if (calmPace < Infinity && stamp(dir, SOURCES) !== plannedAt) {
      done.yielded = true
      break
    }
    const batch = calmWanted.slice(i, i + step)
    i += batch.length
    const begun = clock()
    const results = await compute(batch.map(([, { text }]) => text), () => true, 'query').catch(() => null)
    step = paceOf(clock() - begun, batch.length)
    down = !results
    if (down) break
    batch.forEach(([key, { index }], n) => {
      const { vector, refused } = results[n]
      if (vector) freshCalm.set(key, { vector, index })
      if (refused) skip.add(key)
      // 服务出了一次错的，跟原文一样留在 left 里，下回再试
      if (vector || refused) done.left--
    })
    if (freshCalm.size >= CALM_SAVE || (freshCalm.size && overdue())) save()
  }
  save()
  if (down) throw searchError('SEARCH_EMBED_FAILED')
  return done
}

/**
 * refreshVectors(dir, { embed, embedKind, max, prefixes }) → { added, removed, failed, missing, calm, truncated, languages }。
 * truncated：有几段太长、服务收不下，只算了开头。languages：{ zh, en }，这个模型认不认得中文、英文；
 * 不认得的那种，searchMemory 遇到那种话的问句就照字面排。
 * embed：收一批字，还一批向量（可以是 Promise），一段一个。它会拿到库里全部没封存的原文、记的时候留的线索，另有 200 句固定的闲话，接外面的服务就等于发出去。
 * embedKind：模型的名字，跟 searchMemory 用同一个。max：这回最多算几段，不给就全算。
 * prefixes：{ query, text }，e5 一类模型要在问句和存的前面各加一段字；换了就全部重算。calm：定门槛用的闲话还差几句，不占 max。
 */
export async function refreshVectors(dir, options = {}) {
  const { embed, embedKind, max } = options ?? {}
  const prefixes = checkPrefixes(options?.prefixes)
  if (typeof dir !== 'string' || dir === '' || typeof embed !== 'function' || typeof embedKind !== 'string' || !embedKind.trim() || !prefixes ||
    (max !== undefined && !(Number.isSafeInteger(max) && max >= 1)) ||
    Reflect.ownKeys(options).some((key) => !OPTION_KEYS.has(key))) throw searchError('SEARCH_ARG_INVALID')
  const { left, ...done } = await fillVectors(dir, { embed, embedKind, max, prefixes })
  return done
}
