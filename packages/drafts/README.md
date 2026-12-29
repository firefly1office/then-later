# whale-drafts

Append-only drafts for an AI companion: she writes a page, and it is still there tomorrow —
with every earlier version intact, conflicts refused instead of silently overwritten,
and retries that reuse a nonblank `operationId` do not create extra versions.

Pure Node.js (>= 20), no dependencies, no network, no model calls.

## Install / use

```js
import { saveDraft, readDraft, listHistory } from 'whale-drafts'

const dir = './data' // Start with an empty directory.

saveDraft(dir, { scopeKey: 'private:owner', itemId: 'story-1', baseRevision: 0, text: '灯灭的时候，海刚好退了。' })
// { ok: true, itemId: 'story-1', revision: 1, at: ... }

saveDraft(dir, { scopeKey: 'private:owner', itemId: 'story-1', baseRevision: 0, text: '直接覆盖' })
// { ok: false, code: 'conflict', itemId: 'story-1', currentRevision: 1 }

readDraft(dir, { scopeKey: 'private:owner', itemId: 'story-1' })
// { ok: true, itemId: 'story-1', revision: 1, text: '灯灭的时候，海刚好退了。', at: ..., corrupt: 0 }

listHistory(dir, { scopeKey: 'private:owner', itemId: 'story-1' })
// { ok: true, itemId: 'story-1', versions: [{ revision: 1, at: ..., bytes: 36 }], nextBefore: null, corrupt: 0 }
```

## Guarantees

- **Immutable revisions.** Each new revision appends one line; earlier versions stay byte-for-byte.
  Nothing rewrites her text (no scrubbing, no trimming).
- **Optimistic concurrency.** For a new revision, `baseRevision` must match the current revision (0 for a new item).
  Otherwise `conflict` with `currentRevision` — no guessing, no auto-merge.
- **Idempotent replay.** For the same scope and item, reusing a nonblank `operationId` with the same text returns the original receipt
  (`replayed: true`) instead of adding a version — even if the caller re-read and now passes a
  newer `baseRevision`, because a retry should not fail just because someone else moved on.
  Same id with different text is `operation_conflict`. New ids still need an exact base.
- **History.** Omit `before` or pass `null` to start at the newest revision. Stop when `nextBefore` is `null`.
- **As-of reads.** `readDraft(dir, { ..., asOf })` returns the last revision at or before that
  instant — "what did it look like then". Pass `now` in milliseconds to `saveDraft` to set `at` (default `Date.now()`). A
  clock that jumps backwards can make a later revision look older; that is the caller's clock,
  not this module's business.
- **Honest failures.** Reads skip malformed lines and report their count in `corrupt`. If all nonblank lines are malformed, reads return `unreadable`. Missing or blank files count as empty.
- **Bounded.** `text` must contain non-whitespace characters. Over 16 KiB of UTF-8 returns `text_too_large`.
  After 2000 revisions per item, a new revision returns `version_limit`.

## Storage

One append-only JSONL file per (scope, item). The path uses hashes of both keys. The JSONL stores the keys and text in plaintext.
Both keys are trimmed and must be nonempty. Integers are stored as text. `itemId` accepts up to 200 UTF-16 code units,
including Chinese, internal spaces and path separators, but excludes ASCII control characters. Each line is one revision; writes append a single
line under a directory lock, followed by `fsync`. The owner file records `heartbeatAt` once, with no periodic refresh. Use a local directory. Readers do not take the lock and can encounter an incomplete last line.
If no complete revision survives and the file contains a partial line, saves also return `unreadable`.
**Existing lines are never rewritten** — including lines this module cannot parse.

## Errors

`invalid_input`, `conflict`, `operation_conflict`, `revision_missing`, `text_too_large`,
`version_limit`, `busy`, `unreadable`, `storage_error`.

## Stability

Version `0.1.x`: the API is **not stable**. A minor bump may rename things or change the shape of
return values; every such change is recorded in the repository `CHANGELOG.md`.

## What it does not do

- No content judgement, no generation, no "she should write now" prompts — that is the caller's job.
- No forgetting or compaction: whether an old version is deleted is a decision for the host,
  not for this library.