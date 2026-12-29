# Versioned drafts: write today, read the same page tomorrow

[English](drafts.md) · [中文](../drafts-zh.md)

`whale-drafts` stores what a character writes. Each work has its own file. Every save appends a version, and older versions remain readable. It uses Node.js built-ins only (Node.js 20 or later); it has no dependencies, makes no network calls, and does not call a model.

## When to use it

Use it when a character writes stories, diary entries, or letters and you want her to continue editing them later, recover an earlier version, and avoid one process overwriting another.

Chat history is a stream of things said: a correction becomes another message. A draft is a page: the second version should not erase the first, and an edit should know which version the writer last read. If you only need to store a sentence, you do not need this module.

## Minimal example

Use a new `itemId` in this scope for the first save.

```js
import { saveDraft, readDraft, listHistory } from 'whale-drafts'

const dir = './data'

saveDraft(dir, { scopeKey: 'private:owner', itemId: 'story-1', baseRevision: 0, text: 'When the light went out, the tide had just turned.', operationId: 'save-1', now: 1795433813075 })
// { ok: true, itemId: 'story-1', revision: 1, at: 1795433813075 }

// The baseline is stale: another save has already made revision 1.
saveDraft(dir, { scopeKey: 'private:owner', itemId: 'story-1', baseRevision: 0, text: 'Overwrite directly', operationId: 'save-2' })
// { ok: false, code: 'conflict', itemId: 'story-1', currentRevision: 1 }

readDraft(dir, { scopeKey: 'private:owner', itemId: 'story-1' })
// { ok: true, itemId: 'story-1', revision: 1, text: 'When the light went out, the tide had just turned.', at: 1795433813075, corrupt: 0 }

listHistory(dir, { scopeKey: 'private:owner', itemId: 'story-1' })
// { ok: true, itemId: 'story-1', versions: [{ revision: 1, at: 1795433813075, bytes: 50 }], nextBefore: null, corrupt: 0 }
```

Inside this repository, you can also import from `./packages/drafts/index.js`.

## How it works

- **Versions are append-only.** Each save appends one row. Earlier text stays as written. The library does not remove disallowed words or standardize wording; do not write those edits back into the draft store.
- **Each save contains the full text, not a patch.** This avoids a chain of patches that cannot be rolled back cleanly.
- **The baseline prevents conflicting writes.** `baseRevision` must match the version you read; use `0` for an empty draft. Otherwise the call returns `conflict` with `currentRevision`. The library does not guess or merge.
- **Retries do not create another version.** Repeating a nonblank `operationId` with the same text returns the original receipt with `replayed: true`, even if you have updated `baseRevision` or it is now stale. Reusing the ID with different text returns `operation_conflict`. A new ID still requires the exact current baseline.
- **Older versions can be read.** `readDraft` accepts `revision`, or `asOf` to read the last version saved at or before a time. `asOf` compares the stored `at` (set via `now` when saving); a clock moving backward can make the result appear out of order.
- **Unreadable data is not reported as an empty draft.** A file with no readable versions and at least one corrupt row returns `unreadable`. “Not written yet” and “could not read” stay distinct.
- **Limits reject writes instead of trimming text or history.** A version is limited to 16 KiB and each work to 2,000 versions. Exceeding a limit returns `text_too_large` or `version_limit`.

## API reference

```js
saveDraft(dir, { scopeKey, itemId, baseRevision, text, operationId?, now?, lockTimeoutMs? })
readDraft(dir, { scopeKey, itemId, revision?, asOf? })
listHistory(dir, { scopeKey, itemId, before?, limit? })
```

| Argument | Description |
| --- | --- |
| `dir` | **Required.** Data directory path. |
| `scopeKey` | **Required.** Scope such as `private:owner`. Different scopes cannot see each other's drafts. It cannot be blank. |
| `itemId` | **Required.** Work ID. After trimming surrounding whitespace, it can be at most 200 UTF-16 code units and cannot be blank or contain control characters. Unicode and spaces are allowed. |
| `baseRevision` | **Required for saving.** Non-negative integer revision you read. An empty draft is revision `0`. |
| `text` | **Required for saving.** Non-empty string. Whitespace-only text is rejected; other text is stored as supplied. |
| `operationId` | Optional idempotency key. Reuse it for a retry of the same save. |
| `now` | Optional save timestamp; defaults to `Date.now()`. Mainly useful for repeatable tests and examples. |
| `lockTimeoutMs` | Maximum lock wait; default is 3,000 ms. |
| `listHistory.limit` | Default is 20, maximum is 200. Results are newest first. Omit `before` or pass `null` to start at the newest version. Use `nextBefore` for the next page; it is `null` when there is no next page. |

For an empty draft, `readDraft` returns `{ ok: true, itemId, revision: 0, empty: true, corrupt }`. Explicitly requesting `revision: 0` returns that empty result even if later versions exist. `corrupt` counts unreadable rows; `0` means none. `listHistory` returns revision, time, and byte count, not text. Call `readDraft` for each version whose text you need.

Failure codes: `invalid_input`, `conflict`, `operation_conflict`, `revision_missing`, `text_too_large`, `version_limit`, `busy`, `unreadable`, and `storage_error`. Exported constants: `MAX_TEXT_BYTES`, `MAX_VERSIONS_PER_ITEM`, and `MAX_ID_LENGTH`.

## Storage

```text
<dir>/drafts/<hash(scopeKey)>/<hash(itemId)>.jsonl
```

`scopeKey` and `itemId` are hashed before being used in file names. Path characters cannot direct a draft outside the data directory, but `itemId` still has the length and control-character limits above. Each line is one version:

```json
{"v":1,"scopeKey":"private:owner","itemId":"story-1","revision":1,"baseRevision":0,"operationId":"save-1","at":1795433813075,"text":"When the light went out, the tide had just turned."}
```

Writes take a directory lock named `<hash(itemId)>.jsonl.lock` beside the file. The default wait is 3 seconds; failure to acquire it returns `busy`. On the same machine, the lock code checks whether the owning process is still alive. It then appends a line and calls `fsync`; it does not rewrite the file. Unreadable old rows are left as they are. If a crash leaves a partial final line, the next write adds a newline first so the partial line remains corrupt and the new version can be read.

## Limits

- The library does not judge content or generate text.
- It does not decide when the character should write or edit; that is up to your application.
- It does not forget or trim versions. You decide whether to delete older versions.
- Drafts contain the original text. Treat the data directory as private if the work is private.
- The package is version `0.1.x`; its API is not guaranteed stable. Changes are recorded in the changelog.

See the [development report](../reports/drafts-zh.md) for design choices and the test checklist.
