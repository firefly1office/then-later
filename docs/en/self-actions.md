# Self-action log: what happened and who initiated it

[English](self-actions.md) · [中文](../self-actions-zh.md)

> Experimental entry (see the package's `api-tiers.json`): `/self-actions` may be renamed or change its parameters in a minor release. Pin the package version if you use it.

`then-later/self-actions` is an append-only log. Each row records an action, the source label supplied by the caller, and an outcome. It stores the caller's label; it does not verify that the character really initiated the action.

The rule is simple: **store facts, not judgments.** The caller declares whether the action was requested or self-initiated. The library does not infer or score this.

## When to use it

Use it when you need to answer later, “How many times did she act on her own this week?” without relying on memory or the model's account. Store three things separately:

- What happened (`action`): saved a draft, read it back, registered a plan.
- Who initiated it (`source`): `asked` (the user requested it), `self` (the character initiated it), or `unknown` (unclear).
- What happened as a result (`outcome`): success, conflict, not sent, and so on.

## Minimal example

Start with an empty log. The dates below assume UTC+08:00.

```js
import { createSelfActionLog } from 'then-later/self-actions'

const dir = './data'
const log = createSelfActionLog({ dir, actions: ['draft_save', 'draft_read', 'project_start'] })

log.record({ action: 'draft_save', source: 'self', outcome: 'ok', itemRef: 'story-1', at: 1795433813075 })
// { ok: true }

log.read({ since: 0, source: 'self' })
// { ok: true, total: 1, rows: [{ v: 1, at: 1795433813075, day: '2026-11-23', action: 'draft_save', source: 'self', outcome: 'ok', itemRef: 'story-1' }], corrupt: 0 }

log.summarize({ now: 1795433813075, days: 7 })
// { ok: true, windowDays: 7, total: 1, bySource: { self: 1, asked: 0, unknown: 0 }, byOutcome: { ok: 1 }, byAction: { draft_save: 1 }, daily: [{ day: '2026-11-23', self: 1, asked: 0, unknown: 0 }], corrupt: 0 }
```

For guidance on choosing `source`, see [Initiation source criteria](action-source.md). `summarize({ days })` defaults to 7 days and uses at least a 1-day window.

## What is stored

Length limits below count UTF-16 code units, like `.length` on a JavaScript string. The file is `<dir>/self-actions.jsonl`, with one record per line:

```json
{"v":1,"at":1795433813075,"day":"2026-11-23","action":"draft_save","source":"self","outcome":"ok","itemRef":"story-1","triggerLen":3}
```

| Field | Set by | Description |
| --- | --- | --- |
| `v` | Library | Record format version; currently `1`. |
| `at` | You / library | Timestamp in milliseconds. Optional; defaults to `Date.now()`. |
| `action` | You | The allowlist is passed as `actions` to `createSelfActionLog`; the library has no built-in vocabulary. An empty array disables the allowlist. Values longer than 40 code units are truncated. |
| `source` | Your declaration | `asked`, `self`, or `unknown`. Any other value is recorded as `unknown`; the library does not guess. |
| `outcome` | Your declaration | A lowercase identifier, such as `ok`, `conflict`, or `disabled`. It must start with a letter and be at most 24 characters. Invalid values become `unknown`; the default is `ok`. |
| `itemRef` | You | Optional ID of the object involved; values longer than 64 code units are truncated. |
| `triggerLen` | You | Optional length of the triggering text. |
| `triggerDigest` | You | Optional digest you calculate yourself (HMAC recommended). |
| `day` | Library | Date in the local time zone, used for daily grouping. |

`createSelfActionLog` requires `dir`. If `actions` is omitted or an empty array, there is no allowlist. `maxLines` is configurable and defaults to 5,000. `record` returns `{ ok: true }` or `{ ok: false, code }`. Its only failure codes are `invalid_input`, `limit`, `busy`, and `storage_error`. `read` can filter by `since` and `until` (inclusive millisecond timestamps), `action`, `source`, `outcome`, and `limit`. An omitted or non-positive `limit` returns all matching rows; a positive value returns only the newest rows. `total` still counts all matches.

## Storage behavior

- Records are appended one line at a time with `O_APPEND` and flushed with `fsync`; the library does not rewrite earlier rows.
- If the file ends with a partial line after a crash or power loss, the next write adds a newline first. The partial line remains a corrupt row, and the new record can still be read.
- Writes use a directory lock. The test suite checks that eight processes can write without losing rows.
- The default capacity is 5,000 valid rows (`maxLines`). At capacity, writes are rejected with `limit`; history is not trimmed.
- Corrupt rows are skipped and counted in `corrupt`. If the file cannot be read, the result is `storage_error`, not an empty log.
- `record` creates `dir` if it does not exist. Calling `read` alone does not create it.

## Privacy: do not store the triggering text

**The library does not store the triggering text or compute a hash for you.** It stores whatever you pass as `triggerDigest` (up to 64 code units), so do not pass a plain hash. Short phrases such as “chapter three,” “continue,” or “okay” are easy to guess; storing their SHA-256 hash is effectively storing the text. If you need a digest, calculate an HMAC with a key you control, or store only `triggerLen`.

## Limits and caller decisions

The library does not judge `source`; it records a product-level label that cannot be derived from the log itself. You decide:

1. How to distinguish `asked` from `self` (for example, whether to look at an imperative phrase or whether anyone was present). We recommend the structured approach in [Initiation source criteria](action-source.md).
2. What each `outcome` means in your product. The library does not define `conflict`.
3. Whether the log is included in prompts. If the character can see its own counts, observation can become a target.
4. Whether to calculate an “autonomy rate.” If you do, define the denominator; otherwise three zero counts tell you little.

`unknown` is often appropriate. It is safer to miss a self-initiated action than to label a requested action as something she chose. See [Record facts, not self-reports](facts-not-self-report.md) for more principles.

See the [development report](../reports/self-actions-zh.md) for design background and the test checklist.
