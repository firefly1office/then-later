// 记下每一问给了哪几条、后来真的落在哪一条上，再从这些结果里学先后。
// 账里没有原话，只有编号、指纹、三样特征和时间。经历封存、擦掉、改动以后，靠它学到的跟着停；放回来，跟着恢复。
import { randomUUID } from 'node:crypto'
import { check, hash, idOk } from './util.js'
import { bare, observe } from './features.js'
import { lead, learn, RECENT } from './policy.js'
import { memoryStore } from './store.js'

/** 三种问法各学各的：接着做哪件、选哪一个、下一次会引用哪条 */
export const GOALS = Object.freeze(['resume', 'select', 'quote'])

const SCHEMA = 'then-later-learning/1'
// 问「下一次会引用哪条」只等十分钟，别的等一天
const WAIT = { resume: 86_400_000, select: 86_400_000, quote: 600_000 }
const SETTLED = new Set(['done', 'shelved'])
// 再早的不影响学到的东西，不留着，账就不会越写越大。还在等结果的多留些，用不上了的只留几条好查
const ANSWERED = 3 * RECENT
const WAITING = 100
// 几处同时写一本账时，撞上了重来这么多回
const TRIES = 50

// 平台的消息号有的给数字（可以是负的），有的给字符串，统一成字符串再比。
// 超出安全整数的数字已经丢了精度，两条不同的消息会变成同一个号，不认；0 和空的表示「没有」，也不认。
function messageKey(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value !== 0 ? String(value) : null
  return idOk(value) && !/^[+-]?0+$/.test(value) ? value : null
}

/**
 * read()：返回现在看得见的经历，then-later 的 selfExperience.loadAll(dir) 就是。封存的、撤回的不要给。
 * stamp()：可选，记忆没变时返回同一个值，省得每次都读一遍（then-later-learning/node 的 folderStamp）。
 * messageId(经历)：可选，这条经历来自哪条消息。只有问 quote 时才用得上。
 */
export function createLearner({ owner, read, stamp, messageId, store = memoryStore(), mode = 'shadow', now = Date.now } = {}) {
  const { account, chatKey, person, role = '', domain = '' } = owner ?? {}
  check([account, chatKey, person].every(idOk) && [role, domain].every((x) => x === '' || idOk(x)), 'OWNER')
  check(['shadow', 'recommend'].includes(mode), 'MODE')
  check(typeof read === 'function' && typeof now === 'function' && ['read', 'save'].every((k) => typeof store?.[k] === 'function') &&
    [stamp, messageId].every((f) => f === undefined || typeof f === 'function'), 'OPTIONS')
  const scope = hash('scope', account, chatKey, person, role, domain)

  // ---- 现在看得见什么 ----

  let entries = new Map()
  let cards = new Map()
  let mark
  let unread = false

  function look() {
    let seen
    try { seen = stamp?.() } catch { /* 算不出来就当变了 */ }
    if (seen !== undefined && seen === mark) return
    entries = new Map()
    cards = new Map()
    mark = undefined
    try {
      // 标着 duplicateOf 的是同一条的副本，略过。没标、又有两条用着同一个编号的，分不清哪条是原件，只把这个编号当作看不见
      const once = new Map()
      const twice = new Set()
      for (const e of read()) {
        if (!e?.then?.text?.trim() || e.legacy || e.duplicateOf) continue
        if (once.has(e.id)) twice.add(e.id)
        once.set(e.id, e)
      }
      for (const id of twice) once.delete(id)
      entries = once
      mark = seen
      unread = false
    } catch { unread = true /* 这回读不出来，就当一条都看不见；没记下记号，下回会再读 */ }
  }

  function card(id) {
    if (!cards.has(id)) {
      const e = entries.get(id)
      const { text, thought = '', unfinished = '', quote } = e?.then ?? {}
      const said = quote?.text ?? ''
      cards.set(id, e && {
        id, at: Date.parse(e.at), text: (text + '\n' + (thought ?? '')).slice(0, 4096), unfinished: unfinished ?? '', quote: said,
        closed: SETTLED.has(e.unfinishedState?.choice), print: hash('memory', id, e.at, text, thought, unfinished, said)
      })
    }
    return cards.get(id)
  }

  const live = (ask) => ask.items.every((x) => card(x.id)?.print === x.print)

  // ---- 账 ----

  const load = () => {
    const state = store.read(scope) ?? { schema: SCHEMA, revision: 0, asks: [], forgotten: [] }
    check(state.schema === SCHEMA, 'BAD_SCHEMA')
    return state
  }

  function trim(state) {
    // 报过结果、又撤回了的，跟有结果的放在一堆：还能重报，靠它学到的那几问也还看得出「凭的那份没了」
    const had = (x) => x.receipts.length > 0
    const waiting = (x) => x.state === 'waiting' && !had(x)
    const keep = new Set(state.asks.filter((x) => !had(x) && !waiting(x)).slice(-RECENT))
    for (const goal of GOALS) {
      const own = state.asks.filter((x) => x.goal === goal)
      for (const x of [...own.filter(had).slice(-ANSWERED), ...own.filter(waiting).slice(-WAITING)]) keep.add(x)
    }
    if (keep.size === state.asks.length) return
    // 算着数、只是太旧被清掉的收据，别处也不再提它，不然会被当成「凭的那份后来没了」。撤回了的是真没了，不抹
    const gone = new Set(state.asks.filter((x) => !keep.has(x) && x.target).map((x) => x.receipts.at(-1)))
    state.asks = state.asks.filter((x) => keep.has(x))
    for (const x of state.asks) x.basis = x.basis.filter((r) => !gone.has(r))
  }

  // 读出来、改、存回去，一口气做完。中间被别处写过，就重读一遍再改，谁也不盖掉谁
  function change(job) {
    look()
    for (let left = TRIES; ; left--) {
      const state = load()
      const before = JSON.stringify(state)
      const out = job(state)
      if (JSON.stringify(state) === before) return out
      trim(state)
      try {
        store.save(scope, state.revision, { ...state, revision: state.revision + 1 })
        // 后来已有六十问报过结果，这次补报的旧问题可能刚被清掉。
        if (out.status === 'observed' && !state.asks.some((x) => x.id === out.forId)) return unknown('too-late')
        return out
      } catch (error) {
        if (error?.code !== 'WRITE_CONFLICT' || !left) throw error
      }
    }
  }

  // 算数的结果，旧的在前。同一句问话、同一条旧事，重复多少次都只算最近那一次
  function answers(state, goal) {
    const out = []
    const seen = new Set()
    for (const ask of state.asks.filter((x) => x.goal === goal && x.target).reverse()) {
      if (!live(ask)) continue
      const repeated = seen.has(ask.key) || seen.has(ask.target)
      seen.add(ask.key).add(ask.target)
      if (repeated) continue
      out.unshift(ask)
      if (out.length === RECENT) break
    }
    return out
  }

  const time = () => {
    const t = Math.floor(now())
    check(Number.isSafeInteger(t) && t > 0, 'BAD_TIME')
    return t
  }
  const unknown = (reason) => ({ id: null, status: 'unknown', reason })

  function settle(ask, target) {
    ask.target = target
    ask.state = 'observed'
    ask.receipts.push('result-' + randomUUID())
    return { id: ask.receipts.at(-1), status: 'observed', forId: ask.id, target }
  }

  return Object.freeze({
    /**
     * 先选，后知道结果。items 是搜索给的几条，排在前面的更像；每条要有 id，score 可有可无。
     * 有看不见的就只按原顺序交回可见的。都看得见时，最多把学到的那条提到最前。
     * 出什么错都不抛，原样交回，只多带一个代号。
     */
    ask(input) {
      let items = []
      const same = (reason, more) => ({ id: null, items, changed: false, reason, basis: [], ...more })
      try {
        items = input?.items ?? []
        const { question, goal = 'select', within = WAIT[goal] } = input ?? {}
        const ids = Array.isArray(items) ? items.map((x) => x?.id) : []
        if (ids.length < 2 || new Set(ids).size !== ids.length || !ids.every(idOk)) return same('no-choice')
        check(GOALS.includes(goal), 'BAD_GOAL')
        check(goal !== 'quote' || messageId, 'NEEDS_MESSAGE_ID')
        check(Number.isFinite(within) && within >= 1, 'BAD_WINDOW')
        check(typeof question === 'string' && bare(question) !== '', 'NO_QUESTION')
        const scores = items.map((x) => x.score)
        return change((state) => {
          const at = time()
          check(Number.isSafeInteger(at + Math.floor(within)), 'BAD_WINDOW')
          if (unread) return same('unavailable', { code: 'READ_FAILED' })
          const visible = items.filter((_, i) => card(ids[i]) && !state.forgotten.includes(hash('forgotten', scope, ids[i])))
          if (visible.length !== items.length) return same('not-visible', { items: visible })
          const slate = observe(question, ids.map((id, i) => ({ ...card(id), score: scores[i] })))
          if (slate.length < 2 || slate[0].id !== ids[0]) return same('not-comparable')
          const { weights, basis } = learn(answers(state, goal))
          const best = basis.length ? lead(slate, weights) : ids[0]
          const moved = best !== ids[0]
          // 引用只算答最近这一问，前头还在等的就不等了
          if (goal === 'quote') for (const x of state.asks) if (x.goal === 'quote' && x.state === 'waiting') x.state = 'superseded'
          const ask = { id: 'ask-' + randomUUID(), goal, key: hash('question', scope, goal, bare(question)), at, until: at + Math.floor(within), mode,
            items: slate, lead: moved ? best : null, basis: moved ? basis : [], state: 'waiting', receipts: [], seen: [] }
          state.asks.push(ask)
          if (!moved) return same(basis.length ? 'no-change' : 'nothing-learned', { id: ask.id })
          if (mode !== 'recommend') return same('shadow', { id: ask.id, would: best, basis })
          return { id: ask.id, items: [items[ids.indexOf(best)], ...items.filter((x, i) => ids[i] !== best)], changed: true, reason: 'learned', basis }
        })
      } catch (error) {
        let code
        try { code = error?.code } catch { /* 错误对象也可能读不了 */ }
        return same('unavailable', { code: typeof code === 'string' ? code : 'INTERNAL' })
      }
    },

    /** 这一问后来真的落在哪一条上。只报对方自己做出来的，别把自己给的那条报回来 */
    result: ({ forId, target }) => change((state) => {
      const ask = state.asks.find((x) => x.id === forId)
      if (!ask) return unknown('no-such-question')
      if (ask.goal === 'quote') return unknown('wrong-goal')
      if (ask.state !== 'waiting') return unknown(ask.state === 'shown' ? 'shown' : 'closed')
      // 及时报过、后来撤回来重报的，不再看时间
      if (!ask.receipts.length && time() > ask.until) return unknown('too-late')
      if (!live(ask)) return unknown('not-visible')
      if (!idOk(target)) return unknown('no-match')
      if (ask.items.some((x) => x.id === target)) return settle(ask, target)
      ask.state = 'no-match'
      return unknown('no-match')
    }),

    /** 把其中哪一条给对方看过了：这一问后来的结果不再算数。看过再选，说不清是自己选的还是被带的 */
    showed: ({ forId }) => change((state) => {
      const ask = state.asks.find((x) => x.id === forId)
      if (ask?.state !== 'waiting') return { status: 'ignored' }
      ask.state = 'shown'
      return { status: 'noted' }
    }),

    /** 收到一条消息就递进来，它自己认是不是引用了哪一条。只算最近那一问之后的下一次引用；引用不等于觉得对 */
    quoted: (message) => {
      const { account: to, chatKey: chat, senderId, self, recalled, mid, replyMid, ts } = message ?? {}
      const own = messageKey(mid)
      const target = messageKey(replyMid)
      const [bot, room, from] = [to, chat, senderId].map((x) => (typeof x === 'number' ? messageKey(x) : x))
      // 没引用谁的平常话，到这儿就回去了，不碰账
      if (bot !== account || room !== chatKey || from !== person || from === account || self !== false || recalled ||
        own === null || target === null || own === target || !Number.isSafeInteger(ts)) return { id: null, status: 'ignored' }
      return change((state) => {
        const print = hash('message', scope, own)
        if (state.asks.some((x) => x.seen.includes(print))) return unknown('repeated-message')
        const ask = state.asks.find((x) => x.goal === 'quote' && x.state === 'waiting' && ts > x.at && ts <= x.until)
        if (!ask || !messageId || !live(ask)) return unknown('no-question-waiting')
        ask.seen.push(print)
        const hits = ask.items.filter((x) => messageKey(messageId?.(entries.get(x.id))) === target)
        if (hits.length === 1) return settle(ask, hits[0].id)
        ask.state = 'no-match'
        return unknown('no-match')
      })
    },

    /** 撤回一份结果，就当没报过：报错了，撤回来重报。引用只能撤，不能重报，免得把下一句引用算到这一问头上 */
    takeBack: (receipt) => change((state) => {
      const ask = state.asks.find((x) => x.target && x.receipts.at(-1) === receipt)
      if (!ask) return unknown('no-such-result')
      delete ask.target
      ask.state = ask.goal === 'quote' ? 'superseded' : 'waiting'
      return { id: receipt, status: 'withdrawn', forId: ask.id }
    }),

    /** 忘掉一条经历或一问，连同靠它得来的一切，以后也不再拿它学。收不回来；记忆库里的原件不归这里管 */
    forget: (id) => change((state) => {
      check(idOk(id), 'BAD_ID')
      const gone = state.asks.filter((x) => x.id === id || x.items.some((y) => y.id === id))
      const print = hash('forgotten', scope, id)
      if (!gone.some((x) => x.id === id) && !state.forgotten.includes(print)) state.forgotten.push(print)
      const receipts = gone.flatMap((x) => x.receipts)
      state.asks = state.asks.filter((x) => !gone.includes(x))
      for (const ask of state.asks) if (ask.basis.some((x) => receipts.includes(x))) Object.assign(ask, { lead: null, basis: [] })
      return { status: 'forgotten', count: gone.length }
    }),

    /** 学到了什么、凭哪几份、每一问后来怎样。里头有东西封存着的那几问不露面，也不说有几问 */
    report() {
      look()
      const state = load()
      const shown = state.asks.filter(live)
      const good = new Set(shown.filter((x) => x.target).map((x) => x.receipts.at(-1)))
      const at = time()
      return {
        mode,
        goals: Object.fromEntries(GOALS.map((goal) => {
          const used = answers(state, goal)
          const tried = shown.filter((x) => x.goal === goal && x.target && x.lead)
          return [goal, { results: used.length, ...learn(used), tried: tried.length,
            gain: tried.filter((x) => x.lead === x.target).length, harm: tried.filter((x) => x.items[0].id === x.target).length }]
        })),
        asks: shown.map((x) => {
          const solid = x.basis.every((r) => good.has(r))
          return { id: x.id, goal: x.goal, at: x.at, until: x.until, mode: x.mode, first: x.items[0].id,
            lead: solid ? x.lead : null, basis: solid ? x.basis : [], basisGone: !solid,
            items: x.items.map(({ id, lexical, open, recent, quoted }) => ({ id, lexical, open, recent, quoted })),
            state: x.state === 'waiting' && !x.receipts.length && at > x.until ? 'expired' : x.state, target: x.target ?? null, receipt: x.target ? x.receipts.at(-1) : null }
        })
      }
    }
  })
}
