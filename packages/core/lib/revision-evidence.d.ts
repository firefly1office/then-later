export interface RevisionScope {
  person: string
  matter: string
  aspect: string
}
type Header = RevisionScope & {
  id: string
  seq: number
  /** Explicit attribution from the trusted host. */
  speaker: string
}
export type RevisionRecord = Header & (
  | { visible: false }
  | ({ visible?: true, text: string } & (
      | { kind: 'base', target?: never }
      | { kind: 'change' | 'reference' | 'cancel' | 'withdraw', target: string }
    ))
)
export interface RevisionRequest {
  query: RevisionScope & { asOf: number }
  /** Only records or gap markers permitted to affect this question. */
  records: readonly RevisionRecord[]
  /** Caller attests that the relevant history is complete through asOf. */
  coverage: 'complete' | 'partial'
  /** Maximum number of whole records, never a truncation request. */
  limit: number
}
export type RevisionResult =
  | { status: 'unknown', reason: 'incomplete' | 'invalid' | 'empty' | 'gap' | 'broken' | 'withdrawn' | 'unavailable', ids: [], items: [] }
  | { status: 'unknown', reason: 'limit', missing: number, ids: [], items: [] }
  | { status: 'intact' | 'cancelled', ids: string[], items: Array<{ id: string, text: string }> }

/** Experimental. Returns evidence for one explicit linear history, without inferring an answer. */
export function revisionEvidence(request: RevisionRequest): RevisionResult
