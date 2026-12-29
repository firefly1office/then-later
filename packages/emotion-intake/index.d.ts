export const C_HIS_DIRECT: 0.10
export const C_HER_FELT: 0.15
export const C_CONTAGION: 0.10
export const TURN_CAP: 0.15
export const COOLDOWN_TURNS: 2
export const DAY_CAP: 6
export const MOMENT_DAY_CAP: 3
export const LEXICON_WORDS: string[]

export type Source = 'other_direct' | 'other_evidence' | 'self_felt' | 'self_weak' | 'contagion'
export type CueSource = Exclude<Source, 'other_evidence'>
type Bit = 0 | 1
export interface Features {
  first_person: Bit
  degree: 'mild' | 'none'
  negation: Bit
  question: Bit
  rhetorical: Bit
  reported: Bit
  punct_bucket: 'excl' | 'q' | 'ellipsis' | 'plain'
}
export type Category = 'direct_like' | 'direct_dislike' | 'body_neg' | 'body_pos' | 'eval_neg' | 'eval_pos' | 'neutral'
export function askedSelf(text: string): boolean
export function wordsInText(text: string): string[]
export function featureFlags(text: string): Features
export function categoryOf(word: string): Category
/** 语气只会降低分数，系数在 0.5 到 1 之间。 */
export function toneFactor(clause: string): number

export type Cue = { dim: 'v'; value: number } & (
  | { source: 'self_felt'; strong: true; a: Bit }
  | { source: 'other_direct'; strong: true; a?: never }
  | { source: 'self_weak' | 'contagion'; strong: false; a?: never }
)
export interface ClauseResult {
  evidence: Array<{ word: string; strong: boolean }>
  transfer?: Array<{ word: string }>
  cue: (Cue & { source: Exclude<CueSource, 'contagion'> }) | null
  reason?: 'hearsay' | 'question' | 'direct' | 'evaluation' | 'negated' | 'his-evidence' | 'evidence' | 'self-felt' | 'weak-anchor'
}
/** 默认 speaker 为 other，prevAskedSelf 为 false。空句没有 reason。 */
export function classifyClause(clause: string, options?: { speaker?: 'other' | 'self'; prevAskedSelf?: boolean }): ClauseResult
export interface Contagion { confidence: number; push: number }
/** 置信度不足 0.4 或推力绝对值不足 0.12 时返回 null。 */
export function contagionCueOf(contagion: Contagion | null | undefined): (Cue & { source: 'contagion' }) | null
export interface TurnInput {
  otherText?: string
  selfText?: string
  prevAskedSelf?: boolean
  contagion?: Contagion | null
  tone?: boolean
}
export interface TurnScore {
  otherEvidence: string[]
  selfEvidence: string[]
  transferEvidence: string[]
  otherFeatures: Features
  selfFeatures: Features
  cues: Cue[]
  write: { dim: 'v'; value: number; source: CueSource; a: Bit } | null
  moment: boolean
  sources: Source[]
}
/** 两段文本默认空串，默认未追问、无传染、启用语气系数。只给候选，不改状态。 */
export function scoreTurn(input?: TurnInput): TurnScore

export interface WriteInput { dim: 'v' | 'a'; value: number; source: string; a?: Bit }
export interface LogEntry {
  turn: number
  day?: string
  dim?: WriteInput['dim']
  value?: number
  source?: string
}
export interface IntakeState {
  intakeLog?: LogEntry[]
  momentPairs?: Array<{ day: string; pair: string; turn?: number }>
  lastMomentTurn?: number
  momentWindow?: { turn: number; sources: string[]; last?: Record<string, number> }
}
/** 毫秒、Date 或 ISO 文字。认不出的当作时钟无效。 */
export type Time = number | string | Date
/** 数字或数字文字，记进日志时一律是数字。 */
export type TurnIndex = number | string
export interface ClockOptions { turnIndex?: TurnIndex | null; now?: Time }
export interface MomentOptions extends ClockOptions { sources?: readonly string[] }
/** turnIndex 默认 0，now 默认 Date.now()。状态、时钟无效或超出配额时返回 false。 */
export function allowWrite(state: IntakeState, options?: ClockOptions): boolean
/** 必须给时间。时钟、状态或写入无效时返回 null，不自动检查配额。新状态最多留 100 条。 */
export function recordWrite<S extends IntakeState>(state: S, options: {
  now: Time; turnIndex?: TurnIndex | null; write?: WriteInput | null
}): (Omit<S, 'intakeLog'> & { intakeLog: LogEntry[] }) | null
/** 以下来源默认空，回合默认 0，时钟默认 Date.now()。旧来源名会归一化。 */
export function momentDue(state: IntakeState, options?: MomentOptions): boolean
/** 原地追加，最多留 50 条。时钟无效时跳过，状态不可写时抛 TypeError。 */
export function recordMoment(state: IntakeState, options?: MomentOptions): void
/** 原地更新三回合窗口，状态不可写时抛 TypeError。 */
export function mergeMomentWindow(state: IntakeState, options?: Omit<MomentOptions, 'now'>): { due: boolean; sources: Source[] }
