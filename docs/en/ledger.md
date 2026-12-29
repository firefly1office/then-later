# Four ledgers and six trust levels

English (this page) · [中文](../ledger-zh.md)

> Experimental subpath exports (see `api-tiers.json` in the package): `/ledger` and `/trust` may change names or parameters in a minor release. Pin the version if you use them.

These are two data-only models: four ledgers for promises, boundaries, refusals, and repair, plus six trust levels from stranger to confidant.

**Off by default, with no switch.** No other module calls them. They do not read or write files or generate prompts. They are not part of the package root; import the subpaths explicitly:

```js
import * as ledger from 'then-later/ledger'
import * as trust from 'then-later/trust'
```

## When to use them

- Use the ledgers when a character needs to remember what they owe: an unkept promise, a crossed boundary, a refusal, or an attempt to make amends.
- Keep these cases separate instead of combining them into an affection score. A crossed boundary and an unkept promise have different meanings and weights, and each can be left unused.
- Use trust levels when trust should rise gradually and fall quickly instead of following every score change.

If you only need to remember what happened, `selfExperience` is enough.

## Small example

```js
import * as ledger from 'then-later/ledger'

let events = []
events = ledger.record(events, 'promise', 'made', {
  id: 'p1', text: 'Review his résumé this weekend', dueAt: '2026-12-01T00:00:00Z', at: '2026-11-25T10:00:00Z'
})
events = ledger.record(events, 'promise', 'overdue', { id: 'p1', at: '2026-12-02T10:00:00Z' })
events = ledger.record(events, 'promise', 'overdue', { id: 'p1', at: '2026-12-05T10:00:00Z' })
events = ledger.record(events, 'repair', 'attempted', {
  id: 'r1', target: { book: 'promise', id: 'p1' }, scope: 'partial', at: '2026-12-06T00:00:00Z'
})

const snap = ledger.foldLedger(events)
snap.promise.get('p1')   // { status: 'overdue', overdueCount: 2, weight: 2, totalWeight: 3, ... }
snap.repair.get('r1')    // { level: 'partial', attempts: 1, ... }

ledger.overduePromises(snap, { now: Date.parse('2026-12-06T00:00:00Z') })
// [{ id: 'p1', daysLate: 5, overdueCount: 2, weight: 2, totalWeight: 3, ... }]
ledger.summarize(snap)   // Counts for all four ledgers; summarize(snap).promise.weight sums totalWeight for unresolved promises
```

`record` returns a new array and leaves the old array and events unchanged. If `at` is omitted, it uses the current time.

Trust levels:

```js
import * as trust from 'then-later/trust'

let state = trust.createTrustState()           // { level: 1, upStreak: 0, milestones: [] }
for (const score of [40, 40, 40]) {
  const r = trust.advanceTrust(state, score)   // does not change the input state
  state = r.state
  console.log(r.decision.direction, r.decision.to, r.decision.reason)
}
// hold 1 awaiting-evidence
// hold 1 awaiting-evidence
// up 2 confirmed

trust.foldTrust([40, 40, 40, 10]).state          // { level: 1, upStreak: 0, milestones: ['known'] }
```

You supply scores from 0 to 100, using your own assessment, a human rating, or another module. `trust.js` does not generate scores or read the system clock.

## Why keep four ledgers

| Ledger | What it records | How it works |
| --- | --- | --- |
| Promise | Something promised but not done | The first `overdue` event weighs 1. Each further event doubles the weight up to a cap. Time alone adds no weight. |
| Boundary | A boundary that was crossed | Counts crossings, not feelings |
| Refusal | What was refused and whether the position later changed | Refusing is not a mistake; changing one's mind is not betrayal |
| Repair | An attempt to make amends for an item in another ledger | Records how far the repair has gone |

## Event shape

Each event is a JSON object (one per line if you store it). The four envelope fields are:

| Field | Required | Meaning |
| --- | --- | --- |
| `book` | Yes | `promise` / `boundary` / `refusal` / `repair` |
| `action` | Yes | See the table below. Unknown books or actions throw an error. |
| `id` | Yes | The ledger item's opaque ID; the library does not parse its format. It must be a nonblank string and no more than 200 UTF-16 code units. |
| `at` | Yes | ISO 8601. `record` and `ledgerEvent` use the current time when omitted. |

Actions and additional fields:

| Ledger | action | Additional fields | Meaning |
| --- | --- | --- | --- |
| Promise | `made` | `text` (required, max 500 UTF-16 code units), `dueAt?` (ISO or `null`) | Make a promise. Omit `dueAt` if there is no deadline; `overduePromises` will skip it. You can still record `overdue` explicitly. |
| Promise | `kept` | `note?` (max 200 UTF-16 code units) | The promise was kept. |
| Promise | `overdue` | `note?` | It became overdue again. |
| Promise | `released` | `reason?` | Release the promise; this is not a breach of trust. |
| Boundary | `set` | `text` (required), `reason?` | Set or re-establish a boundary. |
| Boundary | `crossed` | `note?` | The boundary was crossed once. |
| Boundary | `lifted` | `reason?` | Remove the boundary. |
| Refusal | `declined` | `text` (required), `reason?` | Refuse something. |
| Refusal | `repeated` | `note?` | Refuse the same thing again without changing position. |
| Refusal | `withdrew` | `reason?` | Withdraw the refusal. |
| Repair | `attempted` | `target` (required: `{ book, id }`, one of the first three ledgers), `scope` (`partial` / `full`), `note?` (max 200 UTF-16 code units) | Make one attempt to repair an item in another ledger. |

Known string fields are kept as supplied; they are not trimmed or rewritten. `text` must be a nonblank string of at most 500 UTF-16 code units; `note` and `reason` can be at most 200. Invalid event fields (such as an overlong ID or invalid `scope`) throw `LEDGER_EVENT_INVALID` during construction. Unknown `book` or `action` values and invalid `fields` arguments (including arrays) throw errors without a code. Unknown extra fields are ignored and are not returned.

## Folded state

`foldLedger(events)` replays events in order and returns four `Map<id, state>` values:

| Ledger | State fields |
| --- | --- |
| `promise` | `book`, `id`, `text`, `dueAt`, `status` (`open` / `kept` / `overdue` / `released`), `overdueCount`, `weight`, `totalWeight`, `lastAt` |
| `boundary` | `book`, `id`, `text`, `status` (`active` / `lifted`), `crossings`, `firstCrossedAt`, `lastCrossedAt`, `lastAt` |
| `refusal` | `book`, `id`, `text`, `reason`, `status` (`held` / `withdrew`), `repeats`, `lastAt` |
| `repair` | `book`, `id`, `target`, `level` (`open` / `partial` / `repaired`), `attempts`, `lastAt` |

Some rules:

- Events are append-only. `lifted`, `withdrew`, and `released` are new events, not deletions.
- A new `made` event with the same ID sets the status back to `open`, updates the text and deadline (omitting `dueAt` clears it), and keeps the overdue history, including `overdueCount`.
- Lifting a boundary does not erase its crossing count.
- `foldLedger` throws on a bad event, with its zero-based index and `LEDGER_EVENT_INVALID`. It does not return a plausible-looking snapshot.
- A repair item can target only one ledger item. Reusing its ID with a different `target` throws during folding, without an index or error code.

### Overdue weight

The weight for the nth overdue event is 2 to the power of n−1, capped at **8** (`OVERDUE_WEIGHT_CAP`):

| Overdue event | 1 | 2 | 3 | 4 | 5 | 6 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Weight for this event | 1 | 2 | 4 | 8 | 8 | 8 |
| Cumulative `totalWeight` | 1 | 3 | 7 | 15 | 23 | 31 |

- `weight` is the latest overdue-event weight, useful in a prompt. `totalWeight` is the sum across all overdue events, useful in an admin view.
- `overduePromises(snapshot, { now })` lists unresolved promises (`open` / `overdue`) only when `dueAt` is strictly earlier than `now` (milliseconds since the Unix epoch). It sorts by cumulative weight descending, days late descending, then ID. Pass the same `now` for reproducible results. It defaults to `Date.now()`.
- A promise marked `kept` or `released` no longer contributes to `summarize(snapshot).promise.weight`, but its overdue history remains in its state.

### Three repair levels

| Level | Meaning | When it applies |
| --- | --- | --- |
| `open` | Not repaired | No attempts yet |
| `partial` | Partly repaired | At least one `partial` attempt and no `full` attempt |
| `repaired` | Repaired | At least one attempt with `scope: 'full'` |

The level only moves up. A later partial attempt does not downgrade `repaired`. To record a reversal, append a new debt event (for example, a new `overdue`) instead of rewriting the old repair.

The repair ledger records how far the attempt went, not who apologized or whether the other person accepted it. Those are part of the conversation and belong in experience records.

If you only have a list of attempts rather than the full event stream, use `repairLevelForAttempts(scopes)`.

## Six trust levels

Scores are clamped to 0 through 100; non-finite numbers throw. Each level has a minimum entry score (`enter`):

| Level | key | Name | Minimum score |
| ---: | --- | --- | ---: |
| 1 | `stranger` | Stranger | 0 |
| 2 | `acquaintance` | Acquaintance | 12 |
| 3 | `familiar` | Familiar | 30 |
| 4 | `trusted` | Trusted | 50 |
| 5 | `entrusted` | Entrusted | 70 |
| 6 | `confidant` | Confidant | 88 |

`levelForScore(score)` reports the level for one score. The current level from `advanceTrust` is built step by step, so the two can differ.

### Slow to rise, quick to fall

- **Rise:** Three consecutive observations (`UP_CONFIRMATIONS`) must reach the next level or higher. Each observation can raise the level by only one. A score of 100 from level 1 still needs three observations to reach level 2. An observation at the current or a lower level clears the pending streak.
- **Fall:** One observation below the current level's minimum drops the level immediately; it can drop multiple levels at once.

For example, 69 is in level 4 and 71 is in level 5. Starting at level 4 with no streak, a rise from 69 to 71 adds one observation. Starting at level 5, a fall from 71 to 69 drops you to level 4 immediately.

One good observation should not outweigh a long history. A delayed drop could leave someone at confidant level after trust has been lost.

### Milestones

| id | Meaning | Awarded at level |
| --- | --- | ---: |
| `known` | The character now recognizes this person | 2 |
| `trusted` | Trusted with something | 4 |
| `confidant` | Shared something personal | 6 |

- A milestone is recorded the first time trust rises to its level; reaching it again does not add another copy.
- Dropping levels does not remove milestones. They record that a level was reached. Use `level` with `milestonesForLevel(level)` to find milestones that apply to the current level.
- `createTrustState({ level, upStreak, milestones })` restores a saved state. An unknown milestone ID throws.

`foldTrust(scores, { initial })` replays scores and returns the final state plus each step's decision, including `direction`, `reason`, and `missing`.

## Integrate it into an app

These modules handle data only. The host application is responsible for:

- **Persistence.** Events can be serialized one per line with `JSON.stringify`. You can reuse `event-log.js` with `createLog('ledger-events.jsonl')` (append-only, bad-line counting, and locking), or provide your own event file.
- **Erasure.** `erase` does not clear this ledger file; it only recognizes event files registered with it. If you persist ledger events separately, handle their removal yourself or they remain after an experience is withdrawn.
- **Prompts.** `overduePromises` and `summarize` return numbers and short text. The host decides how to phrase them. The suggested renderer returns an empty string by default so the ledger does not speak for itself.
- **Trust scores.** The application decides who assigns scores.

## Limits

- The trust thresholds (12 / 30 / 50 / 70 / 88) and three-observation rule are measurable starting points, not calibrated parameters. Replay your own data before using them in real conversations.
- Long-term behavior after many level changes has not been validated. `upStreak` and milestones depend on the scores you provide.
- `overduePromises` calculates days late by dividing the timestamp difference by one day. Time zones and daylight-saving changes can make this differ by one day from a local calendar calculation; counts and ordering are unaffected.
- `packages/emotion` has separate `trust` / `closeness` projections. They are not aligned with these six levels and do not reference them.
- Type declarations ship with the package; TypeScript can use the same subpath imports.

## Acknowledgments

The four-ledger and six-level designs were inspired by dsh-emotion-state (MIT). The implementation was written independently and does not copy its code. See [Attribution](attribution.md). Development notes and the original explanation are in [the report](../reports/ledger-zh.md).
