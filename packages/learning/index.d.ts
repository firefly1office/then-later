/**
 * One ledger per person, conversation and character. Change any of these and it learns separately.
 * 一本账管一个角色在一段对话里对一个人。换一样就是另一本，各学各的。
 */
export interface Owner {
  /** The bot account that receives the messages. 收消息的那个账号 */
  account: string
  /** Which conversation: a group, a private chat, an app session. 哪一段对话 */
  chatKey: string
  /** Who is choosing: the sender id your platform gives. 谁在选：平台给的发送人编号 */
  person: string
  /** Which character, when one account plays several. 一个账号演几个角色时，是哪一个 */
  role?: string
  /** Any extra split you want. 还想再分细一点时用 */
  domain?: string
}

/** resume: which one to pick back up. select: which one to choose. quote: which one gets quoted next.
 *  接着做哪件；要哪一个；下一次会引用哪条。三种各学各的。 */
export type Goal = 'resume' | 'select' | 'quote'
/** open: still unfinished. recent: written later. quoted: carries someone's exact words.
 *  还没弄完；写得晚；带原话 */
export type Axis = 'open' | 'recent' | 'quoted'
/** shadow (default): the order stays as it was. recommend: use what was learned.
 *  旁观（默认），先后不动；真的按学到的给 */
export type Mode = 'shadow' | 'recommend'

export const GOALS: readonly Goal[]
export const AXES: readonly Axis[]

/** The parts of a then-later experience that are read. then-later 的一条经历，只用到这几样 */
export interface Experience {
  id: string
  at: string
  legacy?: boolean
  /** A copy of another entry, as marked by then-later. Skipped. 同一条的副本，then-later 会标出来，这里略过 */
  duplicateOf?: string
  then: { text: string; thought?: string | null; unfinished?: string | null; quote?: { text?: string } | null }
  unfinishedState?: { choice?: string } | null
}

export interface LearnerOptions<E extends Experience = Experience> {
  owner: Owner
  /** Every experience visible right now. Leave out sealed and withdrawn ones. If it throws, nothing is visible this time.
   *  现在看得见的经历，封存的、撤回的不要给。抛错时这一回当成一条都看不见 */
  read: () => readonly E[]
  /** Same value as long as the memories have not changed; saves rereading. See folderStamp in then-later-learning/node.
   *  记忆没变时返回同一个值，省得每次重读 */
  stamp?: () => string | number | undefined
  /** Id of the chat message an experience came from. Needed for `quote`.
   *  这条经历来自哪条消息。问 quote 时必须有 */
  messageId?: (experience: E) => string | number | null | undefined
  /** In memory by default, gone when the process ends. 默认放在内存里，关了就没有 */
  store?: Store
  mode?: Mode
  now?: () => number
}

export interface Candidate {
  id: string
  /** Search score, higher is closer. Give one for every item or for none. 搜索给的分数，越大越像。要么都给，要么都不给 */
  score?: number
}

export type AskReason =
  /** The learned one was moved to the front. 学到的那条提到了最前 */
  | 'learned'
  /** Learning would pick another one (see `would`), but it is only watching. 学到的会选另一条，看 would；现在只旁观 */
  | 'shadow'
  /** Something was learned; here the search's first item still comes first. 学到了东西，但这回还是搜索的第一条在前 */
  | 'no-change'
  | 'nothing-learned'
  /** Fewer than two items, or repeated or missing ids. Not recorded. 不到两条、编号重了或缺了。不记 */
  | 'no-choice'
  /** One of them is sealed, erased or forgotten, or two entries share its id. Not recorded.
   *  有一条封存、擦掉或忘掉了，或者有两条经历用着它的编号。不记 */
  | 'not-visible'
  /** Cannot compare the first item with a rival (e.g. zero score, invalid date or no keyword match).
   *  第一条没有可比的对手，如零分、日期无效或没匹配到关键词。不记 */
  | 'not-comparable'
  /** Something went wrong; see `code`. READ_FAILED means the memories could not be read. BAD_WINDOW includes unsafe deadlines.
   *  出了错，看 code。READ_FAILED 是经历没读出来。BAD_WINDOW 包括截止时间超出安全整数范围 */
  | 'unavailable'

export interface Asked<T extends Candidate> {
  /** Pass this to result(). null when nothing was recorded; result() accepts that and does nothing.
   *  报结果时用。没记下时是 null，照样递给 result() 也没关系，它什么都不做 */
  id: string | null
  /** `not-visible` keeps only visible items in input order. 返回 not-visible 时只留可见的原对象，顺序不变 */
  items: readonly T[]
  changed: boolean
  reason: AskReason
  /** Receipts of the results it relied on. 凭哪几份结果 */
  basis: string[]
  would?: string
  code?: string
}

export type UnknownReason =
  | 'no-such-question' | 'no-such-result'
  /** A quote question; use quoted(). 问的是 quote，要用 quoted() */
  | 'wrong-goal'
  /** This question already has its result, or was used up. 这一问已经有结果，或者用掉了 */
  | 'closed'
  | 'shown' | 'too-late' | 'not-visible'
  /** It landed on something that was not among the compared items. 落在了没拿来比的一条上 */
  | 'no-match'
  | 'no-question-waiting' | 'repeated-message'

export interface Unknown { id: null; status: 'unknown'; reason: UnknownReason }
/** `id` is the receipt: pass it to takeBack() if this turns out to be wrong. id 是收据，报错了拿它撤回 */
export interface Observed { id: string; status: 'observed'; forId: string; target: string }

export interface ChatMessage {
  account: string | number
  chatKey: string | number
  senderId: string | number
  mid: string | number
  replyMid?: string | number | null
  /** Milliseconds. 毫秒 */
  ts: number
  /** Sent by the character itself? Must be explicitly false to count. 是不是角色自己发的。必须明说 false 才认 */
  self: boolean
  recalled?: boolean
}

export interface Learner {
  /** Ask first, learn the outcome later. Never throws. `within` is how long to wait, in ms: a day, or ten minutes for `quote`.
   *  先问，后知道结果。不抛错。within 是等多久（毫秒）：默认一天，quote 是十分钟 */
  ask<T extends Candidate>(input: { question: string; items: readonly T[]; goal?: Goal; within?: number }): Asked<T>
  /** Which item the person ended up with, on their own. For `resume` and `select`. Throws if the ledger cannot be read or saved.
   *  对方自己落在了哪条上。账读不了、存不了时会抛错，下面几个也一样 */
  result(input: { forId: string | null; target: string }): Observed | Unknown
  /** Call before reporting a result. Ignored after settlement. 展示后要在报结果前调用，已报的要撤回 */
  showed(input: { forId: string | null }): { status: 'noted' | 'ignored' }
  /** Hand over every message you receive, before asking about it; it recognises quotes itself. For `quote`.
   *  收到的消息都递进来，它自己认。要先递进来，再拿这句话去问 */
  quoted(message: ChatMessage): Observed | Unknown | { id: null; status: 'ignored' }
  /** Undo a result as if it had never been reported. You can report again, except for quotes.
   *  撤回一份结果，就当没报过，可以重报；引用的只能撤 */
  takeBack(receipt: string): { id: string; status: 'withdrawn'; forId: string } | Unknown
  /** Forget an experience or a question with everything the ledger still shows was learned from it, for good.
   *  This ledger only; your memory library is not touched.
   *  忘掉一条经历或一问，连同账里还查得到的、靠它学到的，收不回来。只管这一本账，记忆库里的原件不动 */
  forget(id: string): { status: 'forgotten'; count: number }
  report(): Report
}

export function createLearner<E extends Experience = Experience>(options: LearnerOptions<E>): Learner

export interface GoalReport {
  /** Results that count right now, the latest 20 at most. 现在算数的结果，最多最近二十次 */
  results: number
  /** All zero until something is learned. 没学到时全是零 */
  weights: Record<Axis, number>
  basis: string[]
  /** Times it put, or would have put, another item first and the outcome is known. Last 60 answered questions in question order, including withdrawals.
   *  换了（旁观时是「会换」）第一条、后来也知道结果的次数。按提问顺序取最近六十问报过结果的，撤回也占名额 */
  tried: number
  /** …and the new first item was the right one. 其中换对了的 */
  gain: number
  /** …and the search's own first item had been right. 其中本来对、换错了的 */
  harm: number
}

export interface AskReport {
  id: string
  goal: Goal
  at: number
  until: number
  mode: Mode
  /** The search's own first item. 搜索自己的第一条 */
  first: string
  /** What learning put first, or would have; null on agreement or if basisGone is true. 跟搜索一样或依据失效时为 null */
  lead: string | null
  basis: string[]
  /** Something it relied on has since been taken back, sealed or erased. 当时凭的结果里，有的后来撤回、封存或擦掉了 */
  basisGone: boolean
  items: Array<{ id: string; lexical: number; open: 0 | 1; recent: number; quoted: 0 | 1 }>
  state: 'waiting' | 'expired' | 'observed' | 'shown' | 'no-match' | 'superseded'
  target: string | null
  receipt: string | null
}

export interface Report {
  mode: Mode
  goals: Record<Goal, GoalReport>
  /** Questions with something sealed or erased in them are left out, without saying how many.
   *  里头有东西封存、擦掉了的那几问不列出来，也不说有几问 */
  asks: AskReport[]
}

/** One JSON value per scope. `save` must refuse with code WRITE_CONFLICT when the stored revision is not `previous`.
 *  每个 scope 存一份 JSON。存着的版本不是 previous 时，save 要报 WRITE_CONFLICT，不能盖掉 */
export interface Store {
  read(scope: string): { revision: number } | null
  save(scope: string, previous: number, state: { revision: number }): void
}

export function memoryStore(): Store
