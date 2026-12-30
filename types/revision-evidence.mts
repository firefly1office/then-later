import { revisionEvidence, type RevisionRecord, type RevisionRequest, type RevisionResult } from 'then-later'

const scope = { person: 'reader', matter: 'map club', aspect: 'venue' }
const source = { ...scope, speaker: scope.person }
const originals: readonly RevisionRecord[] = [
  { ...source, id: 'a', seq: 4, kind: 'base', text: 'Courtyard' },
  { ...source, id: 'b', seq: 5, kind: 'cancel', target: 'a', text: 'Cancelled' },
  { ...source, id: 'c', seq: 7, visible: false }
]
const request: RevisionRequest = {
  query: { ...scope, asOf: 6 }, records: originals, coverage: 'complete', limit: 2
}
const result: RevisionResult = revisionEvidence(request)
if (result.status !== 'unknown') result.items.map(item => item.text)
// @ts-expect-error A reference must identify its predecessor.
const broken: RevisionRecord = { ...source, id: 'f', seq: 8, kind: 'reference', text: 'Same' }
// @ts-expect-error A record budget is mandatory.
revisionEvidence({ query: request.query, records: originals, coverage: 'partial' })
// @ts-expect-error The speaker must be explicit even for the first decision.
const unverified: RevisionRecord = { ...scope, id: 'u', seq: 10, kind: 'base', text: 'Unverified' }
if (result.status === 'unknown' && result.reason === 'limit') result.missing.toFixed()
