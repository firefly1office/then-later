export interface Fact {
  id: string
  subject: string
  slot?: string
  value?: unknown
  at: string
  source?: string
  supersedes?: string
}

export interface NormalizedFact extends Required<Omit<Fact, 'slot' | 'value' | 'source' | 'supersedes'>> {
  slot: string
  value: unknown
  source: string
  supersedes: string
  t: number
}

export type Verdict =
  /** conflict：更早还有值不同、没标谁取代谁的记录，都在 evidence 里；value 是最近的那条 */
  | { status: 'known'; value: unknown; fact: NormalizedFact; evidence: NormalizedFact[]; reason: string; conflict?: true }
  | { status: 'unknown'; reason: string; evidence: NormalizedFact[] }

export function normalizeFacts(facts?: Fact[]): NormalizedFact[]
export function asOf(facts: Fact[], at: string): NormalizedFact[]
export function supersessionMap(facts?: Fact[]): Map<string, NormalizedFact>
export function currentFact(facts: Fact[], opts?: { subject: string; slot?: string; at?: string }): NormalizedFact | null
export function query(facts: Fact[], opts: { subject: string; slot?: string; at?: string }): Verdict
export function hasSuccessor(facts: Fact[], id: string, at?: string): {
  ok: boolean
  reason?: string
  hasSuccessor?: boolean
  successors?: NormalizedFact[]
}
export function render(verdict: Verdict | null): string

/** Only for single-valued, equal-authority assertions within one explicit scope. */
export interface SlotCoordinate {
  scope: string
  subject: string
  slot: string
}

export type SlotEvent = SlotCoordinate & {
  id: string
  source: string
  /** When the host learned this event. All timestamps require an explicit time zone. */
  at: string
  validFrom?: string
} & (
  | { kind: 'confirm' | 'deny'; value: string; validUntil?: string; supersedes?: readonly string[] }
  | { kind: 'proposal'; value: string; validUntil?: string }
  | { kind: 'withdraw'; target: string }
)

export type SlotEvidence = {
  id: string
  source: string
  kind: SlotEvent['kind']
  at: string
  validFrom: string
  validUntil?: string
  targets?: string[]
} & (
  | { state: 'active'; value: string }
  | { state: 'ended'; endedBy: string[] }
  | { state: 'expired' | 'action' | 'proposed' }
)

export type SlotVerdict = { evidence: SlotEvidence[] } & (
  | { status: 'known'; value: string }
  | { status: 'conflict' }
  | { status: 'unknown'; reason: 'invalid' | 'incomplete' | 'missing' | 'unresolved' | 'denied' | 'expired' | 'withdrawn' | 'proposal' }
)

/** Host must supply only currently authorized events. A filtered Top K is not complete. */
export function resolveSlot(events: readonly SlotEvent[], query: SlotCoordinate & {
  knownAt: string
  validAt?: string
  coverage: 'complete' | 'partial'
}): SlotVerdict
