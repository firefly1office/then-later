# Retrieve the originals behind a revision

`revisionEvidence` is an experimental, read-only helper for hosts that already
record explicit changes to a single decision. It takes a snapshot in memory.
It does not open a store, classify a conversation, infer a speaker, or generate
an answer.

```js
import { revisionEvidence } from 'then-later'

const scope = { person: 'ember', matter: 'map club', aspect: 'venue' }
const source = { ...scope, speaker: scope.person }
const records = [
  { ...source, id: 'a', seq: 1, kind: 'base', text: 'Meet in the east wing.' },
  { ...source, id: 'b', seq: 7, kind: 'change', target: 'a', text: 'Move to the courtyard.' },
  { ...source, id: 'c', seq: 9, kind: 'reference', target: 'b', text: 'Keep that arrangement.' }
]
const result = revisionEvidence({
  query: { ...scope, asOf: 9 }, coverage: 'complete', limit: 3, records
})
// result.status === 'intact'
// result.ids is ['a', 'b', 'c']. result.items contains each original { id, text }.
```

Here the last sentence is insufficient on its own. With a limit of two, the
result is `unknown` with reason `limit`, `missing: 1` and empty arrays. At cutoff 7 the first two records suffice.
A terminal `cancel` still delivers the whole chain, with status `cancelled`.
A cancellation ends only the decision in this scope. Cancelling a venue does
not imply that the event itself was cancelled. To retract the latest statement
without deciding a new value, mark the retraction as `withdraw`. This returns
`unknown` with reason `withdrawn`. Neither action restores an earlier value.
Use a new decision key after termination.

## Trust and visibility

The calling host supplies **only** data permitted to influence this question
in one authorization scope. Recheck permissions and provenance for every call.
Do not pass protected text, private metadata, a user-supplied assertion of
completeness, or a top-k search result labelled as a complete history.

* Use `coverage: 'complete'` only when the caller can attest that the whole
  relevant history through the requested cutoff is accounted for. Use
  `'partial'` when in doubt. Partial coverage always returns `unknown`.
* When the fact of a gap is itself permitted, supply only a header with
  `visible: false`, without body or change type. Such a gap in the selected
  history blocks delivery, including fallback to earlier values. This is
  different from a decision to cancel. If even the existence of an entry
  is private, never derive or expose a marker for it. Apply a uniform
  scope policy upstream and decline incomplete scopes.
* The exact nonblank strings `person`, `matter`, `aspect` identify one decision.
  Use stable identifiers for all three. Supply an explicit `speaker` even for
  a gap header. A different speaker cannot confirm a decision on someone's
  behalf. Nonblank string IDs are unique within that person's decision chain.
  The same source can participate in several chains. Targets refer only to
  the same scope. A record under a different key cannot update or invalidate
  this history, even if the ID happens to match. If inconsistent labels or
  spelling variants might have split a history, do not claim completeness.
* `seq` is the order in which evidence became known. It and the inclusive
  cutoff `asOf` are positive safe integers on the same timeline. Input order
  is immaterial. The limit is a positive safe integer counting whole records.
  It does not limit bytes already held by the caller.
* One `base` without a target must come first. Each `change`, `reference`,
  `cancel` or `withdraw` must have a strictly later sequence number and point via
  `target` to the immediately preceding ID. A tie, fork, missing link,
  unavailable original, or continuation after cancellation yields
  `unknown` with a reason and empty `ids` and `items`.

The reasons distinguish `incomplete` coverage, `invalid` input, an `empty`
applicable history, a permitted `gap`, a `broken` chain, a `withdrawn`
decision, a `limit` shortfall, and an `unavailable` body. Only a structurally
intact but oversized chain reports the number of extra records needed.
An unknown result is not evidence that an event never happened.

An intact chain preserves original wording and order. It makes no claim about
the truth of the statements, their validity at a separate date, or whether a
recipient should act. For natural-language matches use `searchMemory`. For
host-labelled facts with separate knowledge and validity times see
[the current evidence option](search-evidence-zh.md).
