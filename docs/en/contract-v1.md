# The v1 data contract (1.0)

English (this page) · [中文](../contract-v1-zh.md)

This contract defines what a host can rely on, what the library rules out and how breaking changes are handled. **Contract 1.0 was frozen on 2026-11-27 with release 0.28.0.** Section 5 covers compatibility and exceptions.

- The [record schema](../../schemas/record.v1.json) ships at the same path in the package.
- The tests in [`tests/contract-v1.test.mjs`](../../tests/contract-v1.test.mjs) check behavior. The [coverage matrix](../../tests/contract-coverage.test.mjs) reads clause numbers from the Chinese contract. Each guarantee must appear in at least one test name.
- [Host responsibilities](host-boundary.md) covers the host's side of the contract.

Since 1.0 each guarantee has a permanent number. For example, `§3.2-1` is the first clause in section 3.2. Never renumber or reuse a published number. If a clause changes meaning, give it a new number and mark the old one as merged into it in Appendix A. That appendix is the sole register. Every number in the body must have a row there. An unregistered number has no standing.

## 0. What stays stable

This was the only substantive addition to the 0.x contract in 1.0. Changes within 1.0 must keep host code that relies on the following guarantees working.

### 0.1 Stable surface

| Area | What stays stable | Clause |
| --- | --- | --- |
| API | Action names, parameter names and return shapes for `addExperience`, `loadAll`, `recall`, `setSealed`, `reviseExperience`, `book` and `archive`, plus `eraseExperience` and `exportMemory` since 0.26. New optional parameters are allowed. Existing parameters cannot be removed and return fields keep their meaning. | §0.1-1 |
| Fields | The `required` lists and all enum values (`author`, `weight`, `status`) in the [record schema](../../schemas/record.v1.json), the names and length limits of `then.*` fields, and the `^exp_[a-z0-9]+$` pattern for a new record's `id`. Fields may be added. Existing fields stay as defined. | §0.1-2 |
| File formats | The filenames in section 2.1, one JSON value per line in JSONL and the row shapes for tombstones and audit entries. Routine writes only append. Withdrawal and migration are exceptions. | §0.1-3 |
| Errors | Section 4 specifies when to throw an `Error` and when to return `{ ok: false, error }`. The SQLite read path also has stable `error.code` values of `SQLITE_UNAVAILABLE`, `STORAGE_NOT_MIGRATED`, `STORAGE_INCOMPLETE`, `STORAGE_STALE`, `STORAGE_UNREADABLE` and `SEAL_EVENTS_CORRUPT`. | §0.1-4 |

Breaking any of these four guarantees within 1.0 requires the v2 process in section 5.

### 0.2 What can change

**§0.2-1** Hosts must not depend on the following details. They may change at any time.

- How modules are split into files, internal function names and where parameter defaults are set in the code.
- Return fields the contract does not name. They may disappear or change names. Examples include the exact keys under `removed.*`, the shape of entries in derived views such as `refsInfo` and `citedBy`, and timestamps other than `viewAsOf`.
- How the library merges events, sorts later notes and caches recall counts, and the names of index and `*.lock` files.
- SQLite tables, indexes and columns in `sources`. The migration tool and the reader handle these together. Hosts must not query the database directly.
- Log and error wording, console output and performance figures.
- Exports named `internals` or with `internals` in their names. They are outside the API.

**§0.2-2 Entry points** (since 0.38). The package ships [api-tiers.json](../../packages/core/api-tiers.json). It assigns a tier to every subpath in `package.json` under `exports` and every name exported from the `then-later` root.

| Tier | Entry points | Change policy |
| --- | --- | --- |
| `stable` | The root, `/self-experience`, `/book`, `/archive`, `/erase` and `/export-memory` | Section 0.1 covers the functions listed below. |
| `ops` | Modules behind the CLI and local service, including `/ops/*`, `/storage/*`, `/serve`, `/tombstones`, `/audit` and `/file-lock` | May change in a minor release. Changes must appear in the changelog. |
| `experimental` | All remaining entry points | Names, parameters and locations may change at any time. An entry point may be removed. |

The stable functions are available as follows.

- `/self-experience` exports `addExperience`, `loadAll`, `recall`, `setSealed` and `reviseExperience`. For `currentView`, only the `backend` option and errors in §3.2-4 are covered.
- The `book` action is `renderBook` from `/book`. The `archive` actions are `exportArchive` and `importArchive` from `/archive`.
- At the root, use the `selfExperience`, `book` and `archive` namespaces for those functions. The root exports `eraseExperience` and `exportMemory` directly.

Assign each new entry point a tier in `api-tiers.json` first. The stable list can change only along with the table in section 0.1. The `functions` table overrides module tiers. Treat other exports of stable modules as experimental unless listed. Raw log access, `openBackend`, doctor and admin are `ops`. Never use these storage and operations interfaces for display or to build prompts.

**§0.2-3** Section 0.1 gives no guarantees for `ops` or `experimental`. Pin the version if you use an experimental entry point.

### 0.3 How to tell

If host code breaks, look up the behavior in section 0.1. Anything missing from that table is an implementation detail.

## 1. Core principles

1. **§1-1 Records are immutable.** Routine writes leave the original line intact. Later notes, seals, recall counts and changes to unfinished items are separate events. Each event goes into the log for its kind.
2. **§1-2 A whole experience can be withdrawn.** `eraseExperience(dir, { id, reason, actor })` requires all three fields. Supply the current id. The limit for `reason` is 500 UTF-16 code units. If ownership is uncertain, the library refuses the entire withdrawal without changing a byte. Withdrawal removes the text and events that clearly belong to the experience, including later notes, recalls, unfinished items and links. It keeps the seal log, audit trail and a tombstone with the id, time of withdrawal, reason and a hash of the content before deletion. New tombstones also record ownership at withdrawal (`basis`). See [Erase and audit](erase-audit.md).
3. **§1-3 A tombstone contains no experience text.** It records that the experience existed and was withdrawn. You cannot restore the experience from it.
4. **§1-4 Sealing is reversible.** It stops the library from bringing up an experience on its own. The data stays in place. You can unseal it. To delete one experience, use `erase`. To delete the whole library, use `purge`. See section 6 and [Erase and audit](erase-audit.md).

## 2. Data contract

### 2.1 Files in the memory directory

```text
<memory-dir>/
  self-experience.jsonl     Experiences, one per line. Routine writes only append.
  later-events.jsonl        Later notes and changes of mind
  seal-events.jsonl         Seals and unseals
  recall-events.jsonl       Recall counts
  unfinished-events.jsonl   What happened to unfinished items
  unsaid-events.jsonl       Drawer of things left unsaid. Separate, never injected automatically.
  imagined-events.jsonl     Imagined drawer. Optional since 0.40, never injected automatically.
  tombstones.jsonl          Withdrawals (since 0.26)
  audit.jsonl               Audit log (since 0.26)
  fact-events.jsonl         Fact key events. Optional since 0.28, created by factKey.setFact.
```

**§2.1-1** These ten filenames are fixed. Hosts can locate the files by name and back them up byte for byte. Each file uses JSONL, with one JSON value per line.

- A tombstone has `{ v, id, ids, at, reason, actor, hash }` and contains no experience text. New rows add `basis` with `{ cur, curHeldBy, own, shared }`. The value of `v` stays at 1.
- Audit entries have `{ at, actor, action, ids, note }`. The library does not automatically copy experience text or the original query into them. New rows also have `prev` and `hash` for the hash chain.
- The fact key log appears only when `factKey.setFact` is called.

**§2.1-2** Readers must handle a final line without a newline. They must also handle bad lines and report them. Never treat bad lines as empty.

**§2.1-3** Since phase 1, `memory.sqlite` is an optional container for the same data. Each experience and each of six kinds of events (later notes, seals, recalls, unfinished items, links and chapters) has the same shape as its JSONL counterpart. Migration adds the SQLite store and leaves every JSONL file intact. See [Storage backends](storage-backend.md).

**§2.1-4 The imagined drawer** is optional since 0.40. It holds imagined futures in `imagined-events.jsonl`. Every line must carry `imagined: true`. A missing marker makes the line bad. The text goes in `imagining.text`, never at the top level.

The drawer is append-only and stays out of SQLite. Recall, evidence, the waking block, injection, recaps, books and `exportMemory` never read it automatically. A full backup (`archive`) copies it byte for byte. The drawer checks only for a one-to-one conversation. The [host](host-boundary.md) must check whose conversation it is.

- Read one line at a time. Since 0.41 the reader processes chunks without loading the whole file into memory, regardless of file size. A line longer than 1 MiB excluding the line ending is a bad line.
- `listImagined(dir, { chatKey })` returns the most recent entries, oldest first within the page. The default is 50 and the maximum is 200. `total` counts all matching entries. Set `all: true` to include entries the character has let go of. If `more` is true, pass `next` as `before` to get an earlier page.
- Since 0.41 the library tries to save `imagined-index.json` alongside the log when a single read covers more than 1 MiB of new data, there are no bad lines and the last line is a valid event ending in a newline. This runtime file holds positions and states without the text. If deleted, the library tries to rebuild it when those conditions hold again. A full backup includes it. Readers can ignore the index and read `imagined-events.jsonl` directly.

### 2.2 Experience records

The [record schema](../../schemas/record.v1.json) defines a line in `self-experience.jsonl`.

| Field | Rule | Clause |
| --- | --- | --- |
| `id` | New ids start with `exp_`. Treat all ids as opaque. Older records may use a different format (§3.2-5). Never parse an id, construct one from the pattern or reuse one. | §2.2-1 |
| `at` and `day` | `at` is the ISO 8601 write time. `day` is the local calendar date. A lookup by calendar day uses only `day`. | §2.2-2 |
| `then.*` | What the character wrote at the time. `text` is required and limited to 2,000 UTF-16 code units. Other fields are optional. No system may rewrite `then` on the character's behalf. | §2.2-3 |
| `later` | Always an empty array on write. Later changes go into event logs. Never write them back to this line. | §2.2-4 |
| `sealed` | New records omit this field. Seal state comes from `seal-events.jsonl`. Older records may also have an inline marker (§3.2-5). | §2.2-5 |

**§2.2-6** The stored line must satisfy the required fields and types in `schemas/record.v1.json`. The schema sets `additionalProperties: false`, so update it whenever you add a field. Existing fields stay in place.

### 2.3 As-of views

- **§2.3-1** Merged into §2.3-4 in 0.43. ~~Rule A. `read({ asOf })` returns records that existed and were unsealed at the cutoff.~~
- **§2.3-4 Contract change in 0.43.** By default `loadAll(dir, { asOf })` returns records that existed at the cutoff and **are unsealed now**. An experience sealed since then stays hidden. One sealed then and unsealed since comes back without a seal marker. The full view (§3.2-6) keeps the earlier rule. It marks records sealed at the cutoff with `sealed`. A record sealed only later also carries `sealed.afterAsOf: true`.
- **§2.3-2** A structured full read with `loadAll` includes the seal reason in `sealed.note`, even for a later seal marked `sealed.afterAsOf: true`. The reason may contain the character's original words. Keep it out of display output. Books, recaps, rendered text, CLI `read --as-of` and the `exportMemory` data export omit it. CLI `read --sealed true` without `--as-of` keeps it. A full backup (`archive`) keeps the seal log.
- **§2.3-3** Omit `asOf` for the current view with no time cutoff.

The 0.x wording said that no read exposed a reason written after sealing. Contract 1.0 clarified the distinction between structured reads and display or data export. The implementation and behavior for hosts stayed the same. See the change history below.

## 3. API contract for experiences

The reference implementation is [`packages/core/lib/self-experience.js`](../../packages/core/lib/self-experience.js). This section covers the main experience operations. Modules such as `unsaid`, `book`, `archive` and `recap` have separate contracts for their other behavior.

### 3.1 Write an experience

`addExperience(dir, input) → row`

- **§3.1-1** The return value is the full record, including its generated `id`. Pass the required `text` at the top level of `input`. The library stores it in `then.text`, generates `id`, `at` and `day`, and sets `author` to `self`. If a SQLite dual write succeeds in the file but the database commit fails, the receipt also carries `storeStale: true`. **Do not repeat the write.**
- **§3.1-2** A failed write throws. It never returns a partial record. Blank `text`, fields over their limits and more than 8 distinct `feeling` entries all cause errors. The limit for `refs` is 8 **before** deduplication. References to hidden experiences also cause the write to fail.
- **§3.1-3** Writes are not idempotent. Each call creates a new record. The host must check the content if it needs to prevent duplicates.
- **§3.1-4** The library adds a newline if needed, then appends the record. It leaves every existing byte untouched.
- **§3.1-5** Since 0.40, `addExperience` throws an error with `code: 'IMAGINED_NOT_EXPERIENCE'` if the input has `imagined: true` or an `imagining` field. A row marked `imagined: true` in the experience file or SQLite `records` counts as a bad line. It produces no experience view. Default reads fail closed under §3.2-3 and leave the original bytes intact.

### 3.2 Read experiences

`loadAll(dir, { asOf, includeSealed, reason }) → rows`

**§3.2-1** The result is an array of records in file order.

**§3.2-2** Merged into §3.2-5 in 0.43. ~~Sealed records still come back with a `sealed` object. The caller handles filtering.~~

#### §3.2-5 Default filtering

Since the contract change in 0.43, the default view hides experiences **sealed now**. This applies even when you look back with `asOf` in `loadAll` or `until` in `readFacts`. Unsealing makes the experience visible again.

- Other records lose references to the hidden experience (`then.refs`, `refsInfo`, `citedBy`), links (`links`) and summaries that point to it. There is no placeholder or message about a sealed experience.
- The default view also omits its unfinished items (`unfinishedEvents`), link events (`linkEvents`) with either end sealed, and facts tied to it by `expId` in `factKey`.
- Counts such as `page`'s `total` and chapter counts exclude sealed experiences. Even a count would reveal that hidden experiences exist. The default view omits `readTimeline`'s `sealedHidden` and gives no count of sealed entries left out of a book. Only the full view can give a seal count (§3.2-6).

The same rule covers the following operations.

| Operation | Where the rule applies |
| --- | --- |
| Read or recall | `loadAll`, `iterate`, `page`, `currentView` (even by id), `readTimeline`, `recall` and recall built on it |
| Render, compare or audit | `renderBook`, `changedSince`, `audit.readRecord` |
| Events | `unfinishedEvents.readAll` and `latestByExp`, `linkEvents.readAll` and `linksByExp`, `laterEvents.list`, `recallEvents.list` |
| Fact keys | `factKey.readAll`, `readFacts`, `currentFacts`, `historyOf`, `factsForExp` |
| Other checks | Checking for similar experiences before writing, rechecking cues for injection, `pendingLegacyEvents` |

The library makes one visibility decision using the whole identity of an experience. `lib/identity.js` computes it and `lib/visibility.js` applies it. References are stripped using the whole identity before the time cutoff is applied. Even a sealed experience outside the time range cannot leak its id through a missing-reference message. The library recognizes inline `sealed` markers on older rows with either a `then` object or top-level `text`.

**Current and legacy ids.** Rows with the same current id form one experience. Duplicate rows still appear. Events attach to the first row for that experience in the requested view.

A legacy id comes from `formerId` on a v1 row. For an older row without an id, the library derives the pre-0.10 id from the timestamp. Apply these rules in order.

| Legacy id | How to recognize it | What it means |
| --- | --- | --- |
| Dead | It matches any current id, or a tombstone's `basis.curHeldBy` shows it was already dead for this experience. | It does not belong to this experience as a legacy id. |
| Weak | It occurs in a tombstone or more than one physical row uses it, including duplicates of the same experience. | Ownership is uncertain. Events, facts and links on this key are hidden by default. Writes report an ambiguous or missing target. |
| Strong | Only this row uses it and neither rule above applies. | It belongs to this experience for events, facts and lookups by id. |

A returned row carries `formerId` only for a strong legacy id. Every experience key must be a nonempty string free of whitespace, commas (`,`), full-width commas (`，`) and vertical bars (`|`). This applies to `id`, `formerId`, each element of `then.refs`, and keys in events and tombstones.

**Seal state.** A legacy id can block an experience. Only an action on the current id can make it visible again.

1. If the last action on the current id is a seal, the experience stays hidden.
2. Check the last action on each strong or weak legacy id. A seal blocks the experience if it comes after the last action on the current id or there is no action on the current id.
3. If the current id has no action and no legacy seal remains in effect, use the inline marker. An unseal on a legacy id cancels only an earlier seal on that same key. It cannot lift another seal.

**Retired experiences.** The default view hides an experience whose current id is recorded in a tombstone. Check `basis.cur` and `basis.own` on new tombstones, or `id` and `ids` on old ones. A withdrawal interrupted partway through or a manual restore can leave rows on disk. The full `loadAll` view marks them `retired: true`. Events on a tombstone key also stay hidden unless the key now belongs to a visible experience.

**Writes.** Sealing with `setSealed` is a no-op only when the last action on the current id is already a seal. If only a legacy id or inline marker blocks the experience, the library appends a seal on the current id. Unsealing is a no-op only when the experience is already visible. Otherwise the library appends an unseal on the current id and the experience becomes visible. Retired rows cannot be unsealed. They return `EXPERIENCE_NOT_FOUND`.

When a model or the CLI writes an experience with `refs`, adds a later note or creates a link, a hidden target is reported as missing. This includes legacy ids. The receipt does not reveal the resolved current id.

**Raw storage interfaces.** `laterEvents.readAll` and `groupByExp`, and `recallEvents.readAll` and `countByExp`, use the default view too. An explicit full read includes events on sealed experiences. Reserve it for internal work such as backup, counting bad lines, migration and merging. Never use raw results directly for display or prompts.

**Functions that take rows.** Feed `graphExpand`, `hybridRank`, `topicFocus`, `latestRows`, `linksRows` and `renderTwoPart` rows from the default view. These pure functions also discard rows marked `sealed` and references to them unless you pass `includeSealed: true`. They do not check `reason` separately.

#### §3.2-6 Requesting the full view

Supply **both** `includeSealed: true` and a nonblank string in `reason` stating the purpose. Examples are `'backup'`, `'internal:erase'` and `'cli:read --sealed'`. An absent or invalid reason throws an error with `code: 'SEALED_REASON_REQUIRED'`. When supplied, `includeSealed` must be a boolean. The string `'false'`, the number `1`, objects and `null` all throw `SEALED_FLAG_INVALID`. The same boolean check applies to pure functions that take rows.

The full view returns sealed rows with a `sealed` object and keeps references. An as-of view uses seal state at the cutoff (§2.3-4). Internal calls that need all rows for backup, export, withdrawal, migration or integrity checks use this path.

| Interface | Full view support |
| --- | --- |
| Experience reads | `loadAll`, `iterate`, `page`, `currentView`, `readTimeline`, `recall`, `pendingLegacyEvents`. With `ranker: 'verified'`, `recall` supports neither the full view nor `graphExpand`. |
| Books, changes and audit | `renderBook`, `changedSince`, `audit.readRecord`, `audit.recall` |
| `unfinishedEvents` | `readAll`, `latestByExp`, `countByExp` |
| `linkEvents` | `readAll`, `linksByExp` |
| `laterEvents` | `list`, `readAll`, `groupByExp` |
| `recallEvents` | `list`, `readAll`, `countByExp` |
| `factKey` | All read functions |

The read-only and context views `explainRecall`, `recallWithCandidates`, `renderHitsForContext` and `injection.surface` reject `includeSealed: true`. MCP tools have no option for reading sealed content.

`readTimeline` returns `sealedHidden` only in the full view without an `id`. It counts rows sealed at the requested time, before `from`, `to` or `limit` apply. It no longer measures how many rows the default view blocked.

#### §3.2-7 When seal state is unknown

A bad line in the seal log makes the default reads in §3.2-5 throw `SEAL_EVENTS_CORRUPT`, including reads of unfinished items, links and linked facts. This also applies to an empty library and a cutoff before the first record.

A bad line in the experience file prevents the library from establishing all identities. Default reads of events, facts, later notes and recall events then throw `EXPERIENCE_CORRUPT`. The similarity check before a write skips the entire comparison. Each seal event must have a valid experience key (§3.2-5) as its `id`. An invalid key makes the line bad. `buildRow`, `decide` and `appendRow` reject it by the same rule.

Explicit reads through the CLI, MCP and local service must check seal state before returning, even for `limit: 0`, an empty query, a waking block already shown or a skipped cue check. They must never report an empty success when the check fails.

**Exception.** An automatic waking block (`buildWakingBlock` without `strict`) stays blank on a read failure and passes the error to `onError` so the host can tell why. CLI `waking` and MCP `memory_waking` are explicit reads. They use `strict: true` and report errors.

#### §3.2-3 Bad lines

Default reads fail closed. A read must report an error if it risks exposing hidden content. `allowCorrupt` and `allowSealCorrupt` are for backups and counts. Hosts must never use them for display.

#### §3.2-4 Storage backends

Since phase 1 you can choose `backend: 'file'` (the default) or `backend: 'sqlite'`. Both return identical rows for the same data. `recall` and `currentView` accept the same option. SQLite reads throw if SQLite is unavailable, source data has not been migrated or a registered JSONL file has changed. A failed read never silently falls back to files or returns an empty result.

If SQLite is available but `memory.sqlite` is missing, check the seven JSONL sources (experiences and the six event kinds in section 2.1). If any is nonempty, the read throws `STORAGE_NOT_MIGRATED`. If all seven are missing or empty, `loadAll` returns `[]`.

If `memory.sqlite` exists, default file reads also check seal history. They throw `STORAGE_SEAL_UNVERIFIABLE` if they cannot verify it, or `STORAGE_SEAL_DIVERGED` if SQLite has additional seal history or the histories have diverged.

### 3.3 Recall

`recall(dir, query, opts) → hits`

- **§3.3-1** Each hit is a matching record with its `id`. `limit` caps the number of hits and defaults to 3.
- **§3.3-2** The same data, query and options must produce the same order. Unstable ordering is a bug.

### 3.4 Seal or unseal

`setSealed(dir, { id, sealed, note }) → { ok, ... }`

- **§3.4-1** Supply `id`. Use a boolean for `sealed`. It defaults to `true`. The string `'false'` **seals** the experience. `note` defaults to an empty string and allows up to 200 UTF-16 code units. An append returns `{ ok: true, id, sealed, at, noop: false }`. A no-op omits `at`. Set `dryRun: true` for a preview. The receipt includes `dryRun: true` and omits `at`. If only the file write succeeds in a SQLite dual write, the result is `{ ok: true, storeStale: true }`.
- **§3.4-2** A repeated seal succeeds with `noop: true`. This means the last action on the current id was a seal. A block from a legacy id or an inline marker alone still requires appending a seal on the current id (§3.2-5).
- **§3.4-3** A missing target, failed validation or lock timeout returns `{ ok: false, code, error }`. Backend options in the third argument are checked first. An invalid `backend` or `dualWrite: false` throws. For `dualWrite: false` the code is `DUAL_WRITE_REMOVED`.
- **§3.4-4** Sealing deletes nothing.

### 3.5 Add a later note

`reviseExperience(dir, input) → receipt`

- **§3.5-1** Supply `id` and a nonblank `thought`. Success returns `{ ok: true, id, at }`, plus `feeling` if there are feeling words. If only the file write succeeds in a SQLite dual write, the result is `{ ok: true, storeStale: true }`. The library appends one `later` event and leaves every byte of `then` intact.
- **§3.5-2** If the target id does not exist, the result is `{ ok: false, error }` with a message saying the target was not found. No unattached later note is written.

### 3.6 Export

`book.renderBook(dir, {...})`, `archive.exportArchive(dir, outDir)` and `exportMemory(dir, {...})`

- **§3.6-1** Exports are read-only. Exporting must leave all data files unchanged.
- **§3.6-2** Display exports such as books and recaps must respect seals. By default they omit sealed text.
- **§3.6-3** Since 0.26, `exportMemory` returns the experience view as a JSONL string. **Data exports include sealed content by default.** Each sealed record carries `sealed: true` without the reason. Set `includeSealed: false` to exclude sealed records entirely. Both settings exclude residual rows from withdrawn experiences. Books and recaps still omit sealed text by default. See [Erase and audit](erase-audit.md).

## 4. Errors

| Condition | Result | Clause |
| --- | --- | --- |
| Invalid input to `addExperience` | Throws an `Error`. For an overlong field the message names the field and its limit. | §4-1 |
| Missing target for a seal or unseal | Returns `{ ok: false, error }`. | §4-2 |
| Legacy or invalid id in a write that reports failure with `{ ok: false }` | The receipt includes `code`. A missing target gives `EXPERIENCE_NOT_FOUND`, a shared id can give `EXPERIENCE_AMBIGUOUS`, and an invalid key gives `INVALID_EXPERIENCE_KEY`. | §4-2 |
| Withdrawal cannot establish ownership because of a legacy id, shared legacy id, bad lines, a tombstone mismatch or conflicting ownership in the database | Throws with a `code` such as `ERASE_NEEDS_CURRENT_ID`, `ERASE_SHARED_ALIAS`, `ERASE_*_CORRUPT`, `ERASE_RETIRED_UNVERIFIED` or `ERASE_IMPORT_INTERRUPTED`. No bytes change. | §4-2 |
| Import cannot verify a tombstone, would expose hidden data or encounters bad fact rows during withdrawal checks | Throws with `code` and `count`. The respective codes are `IMPORT_TOMBSTONE_UNCERTAIN`, `IMPORT_WOULD_UNSEAL` and `IMPORT_FACTS_CORRUPT`. The target directory stays untouched. | §4-2 |
| `archive.importArchive` would replace a nonempty directory | Requires `force: true`. If replacement would lose records, even a forced import throws `IMPORT_WOULD_LOSE` with `count` and `newest` unless you explicitly accept the loss with `dropNewer: true`. | §4-2 |
| Bad line in the tombstone log | Default reads throw `TOMBSTONES_CORRUPT`. | §4-3 |
| Read failure due to bad lines or permissions | Throws. Never returns an empty array to suggest there were no records. | §4-3 |
| Concurrent writers | v1 gives no concurrency guarantee. See the single-writer assumption in section 6. | §4-4 (no guarantee) |

## 5. Compatibility within v1

1. **§5-1 Additions only** (process). New fields, optional parameters and event types are compatible changes.
2. **§5-2 Preserve meaning.** All versions must preserve the immutability of `then`, the as-of rules and the distinction between sealing and deletion. There is **one deliberate exception** to the as-of rules. Since 0.43, current seals apply even to past views (§2.3-4). This change took effect within v1 without waiting for v2. The full view retains the old behavior (§3.2-6).
3. **§5-3 Breaking changes require v2** (process). Support reading both v1 and v2 for one minor release cycle. Ship the migration tool with v2.
4. **§5-4 Deprecation** (process). Mark the feature as deprecated in the documentation for one minor release. Remove it in the next minor release.
5. **§5-5 Never reuse an id**, even during migration.

Clauses §5-1, §5-3 and §5-4 govern future changes. A single call cannot demonstrate compliance. Check them in the changelog and at release review.

## 6. What v1 does not guarantee

- **§6-1 Existing copies.** Physical deletion of one experience has been available since 0.26 through `erase`. It does not reach back into backups or snapshots. Use `purge` for the whole library. See [Erase and audit](erase-audit.md).
- **§6-2 Multiple writers.** Assume one writer. Concurrent writes by multiple processes to the same directory can lose lines. Serialize writes in the host if you need concurrency.
- **§6-3 Encryption.** JSONL data is plaintext. The host is responsible for disk encryption.
- **§6-4 Availability.** The library provides no service availability guarantee or SLA.
- **§6-5 Vector search.** v1 covers literal matching and structural retrieval. Vector search is an optional experimental interface.

## 7. Host responsibilities

**§7-1** This agreement says who handles a problem. It makes no testable guarantee about library behavior. See [Host responsibilities](host-boundary.md) for the four things hosts must never do and how to assign responsibility after a failure.

| The host handles | The library handles |
| --- | --- |
| Authentication, rate limits and sessions | Immutable records and append-only writes |
| When to write and what to store | Write validation and limits |
| Prompt construction and how much to inject | Recall results and seal filtering |
| Backup schedules and disk encryption | Data consistency, including reporting bad lines |

---

## Appendix A. Clause register

This is the sole register. Each clause number in the body must appear here exactly once, and each registered number must occur in the body.

- **Guarantee** means the behavior can be tested. The coverage matrix requires at least one test name containing the number.
- **Process** means a rule for reviewing changes.
- **No guarantee** identifies behavior outside the commitments.

For the last two categories, the notes must explain why a runtime test cannot establish compliance.

| Clause | Category | Notes |
| --- | --- | --- |
| §0.1-1 | Guarantee | |
| §0.1-2 | Guarantee | |
| §0.1-3 | Guarantee | |
| §0.1-4 | Guarantee | |
| §0.2-1 | No guarantee | Internal details may change. A runtime test cannot check what a host relies on. |
| §0.2-2 | Guarantee | |
| §0.2-3 | No guarantee | Neither tier promises behavior. The tests for §0.2-2 check the tier list itself. |
| §1-1 | Guarantee | |
| §1-2 | Guarantee | |
| §1-3 | Guarantee | |
| §1-4 | Guarantee | |
| §2.1-1 | Guarantee | |
| §2.1-2 | Guarantee | |
| §2.1-3 | Guarantee | |
| §2.1-4 | Guarantee | |
| §2.2-1 | Guarantee | |
| §2.2-2 | Guarantee | |
| §2.2-3 | Guarantee | |
| §2.2-4 | Guarantee | |
| §2.2-5 | Guarantee | |
| §2.2-6 | Guarantee | |
| §2.3-1 | No guarantee | Merged into §2.3-4 in 0.43. Current seals now apply by default. The old rule survives only in the full view. |
| §2.3-2 | Guarantee | |
| §2.3-3 | Guarantee | |
| §2.3-4 | Guarantee | |
| §3.1-1 | Guarantee | |
| §3.1-2 | Guarantee | |
| §3.1-3 | Guarantee | |
| §3.1-4 | Guarantee | |
| §3.1-5 | Guarantee | |
| §3.2-1 | Guarantee | |
| §3.2-2 | No guarantee | Merged into §3.2-5 in 0.43. Default filtering replaced the rule that callers had to filter. |
| §3.2-3 | Guarantee | |
| §3.2-4 | Guarantee | |
| §3.2-5 | Guarantee | |
| §3.2-6 | Guarantee | |
| §3.2-7 | Guarantee | |
| §3.3-1 | Guarantee | |
| §3.3-2 | Guarantee | |
| §3.4-1 | Guarantee | |
| §3.4-2 | Guarantee | |
| §3.4-3 | Guarantee | |
| §3.4-4 | Guarantee | |
| §3.5-1 | Guarantee | |
| §3.5-2 | Guarantee | |
| §3.6-1 | Guarantee | |
| §3.6-2 | Guarantee | |
| §3.6-3 | Guarantee | |
| §4-1 | Guarantee | |
| §4-2 | Guarantee | |
| §4-3 | Guarantee | |
| §4-4 | No guarantee | There is no promise of concurrent safety to test. Tests can check correct behavior with one writer. |
| §5-1 | Process | Review future changes in the changelog and at release review. A call cannot test a future change. |
| §5-2 | Guarantee | |
| §5-3 | Process | The v2 release schedule is a future event. |
| §5-4 | Process | The deprecation schedule also depends on future releases. |
| §5-5 | Guarantee | |
| §6-1 | No guarantee | Updating historical backups is outside the contract. No test must prove it impossible. |
| §6-2 | No guarantee | There is no requirement to support multiple writers. |
| §6-3 | No guarantee | The library makes no encryption guarantee to test. |
| §6-4 | No guarantee | There is no SLA to test. |
| §6-5 | No guarantee | Semantic retrieval is outside the stable surface. |
| §7-1 | No guarantee | Responsibility is an agreement between the host and library. See [Host responsibilities](host-boundary.md). |

---

## Change history

- **2026-11-25, phase 0.** First draft. Revisions were allowed until the freeze. Section 5 governs changes after it.
- **2026-11-25, phase 1.** Added the optional `backend` parameter and `memory.sqlite` container. All five exclusions in section 6 stayed unchanged.
- **2026-11-26, phase 4.** Added whole-record withdrawal and tombstones to section 1. Immutability kept its meaning. Section 3.6 gained the seal rules for `exportMemory`. The first item in section 6 changed from excluding physical deletion of one record to offering `erase` while leaving historical backups alone. That revision called this “v1.1”. All other clauses stayed unchanged.
- **2026-11-26, end of phase 4 (0.26.1).** Registered `tombstones.jsonl` and `audit.jsonl` in section 2.1. The first rule in section 3.6 now specified that **display exports** must respect seals. The previous blanket wording conflicted with data export. The clarification preserved the meaning and removed nothing.
- **2026-11-27, phase 5 (S1).** Registered the optional `fact-events.jsonl` in section 2.1. It supports superseding facts by key. It was created only on an explicit call to `factKey.setFact`. Without that call the data stayed byte-for-byte identical to 0.27.0. In this release fact keys operated only at the data layer. They did not participate in recall or injection or affect seal decisions. Withdrawing an experience with `erase` also removed its fact events and counted them in `removed.fact`. Existing clauses stayed unchanged.

### 2026-11-27 — Contract 1.0 (phase 5, release 0.28.0)

1. Added section 0 to separate the stable API, fields, file formats and error shapes from internal details that can change (§0.1-1 through §0.1-4 and §0.2-1).
2. Gave every guarantee a permanent number such as `§3.2-1`. Added Appendix A as the sole register and `tests/contract-coverage.test.mjs` to check that the body and register match and each guarantee appears in at least one test name.
3. Clarified the second rule in section 2.3. The 0.x wording said no read exposed seal reasons. In practice the structured `sealed` object in `loadAll` had always included `note` for the caller. Display output, the CLI `read --as-of` view and `exportMemory` omitted it. Contract 1.0 documented the distinction and added assertions (§2.3-2). No implementation or host-visible behavior changed.
4. No other clause was removed or changed in meaning. All five exclusions in section 6 stayed word for word. The process labels in section 5 added no restrictions.

### 0.43.0 — Sealed experiences hidden by default

The default changed by design.

1. §3.2-2, which left filtering to callers, merged into §3.2-5. Default reads hide experiences sealed now, references and links to them, and their events. They leave no placeholders. The visibility check was centralized in `lib/visibility.js`.
2. Added §3.2-6. Request the earlier full view with `includeSealed: true` and a nonblank `reason`. Omitting the reason throws `SEALED_REASON_REQUIRED`.
3. Added §3.2-7. Default reads, including unfinished items, links and linked facts, throw `SEAL_EVENTS_CORRUPT` for a bad line in the seal log.
4. §2.3-1 (rule A, seal state at the cutoff) merged into §2.3-4. Current seals apply even when looking back.
5. Section 2.3 changed the as-of rule. Section 5 now records that deliberate exception in §5-2. It took effect within v1. To keep the old behavior, explicitly request the full view with `includeSealed` and `reason` (§3.2-6). See the 0.43.0 entry in the [changelog](../../CHANGELOG.md) (in Chinese) for migration instructions.
6. The default view gives no count of sealed experiences. It omits `readTimeline`'s `sealedHidden` and the book's count of entries left out because they were sealed. Only a full timeline without an `id` supplies `sealedHidden`. A full book includes sealed entries and gives no count of omissions (§3.2-5, §3.2-6).
7. The first review clarified §3.2-5, §3.2-6 and §3.2-7. Check the whole identity, including current ids, legacy ids and inline markers. Strip references before applying the time cutoff. Accept only booleans for `includeSealed`. Verify seal state even for empty results. Require valid string ids for seal events. Explicit reads report failures, with a separate exception for the automatic waking block. The clauses also list which interfaces support the full view and which reject it.
8. The second review covered both inline marker formats and replay across the whole identity. A current-id unseal can lift a legacy or inline seal. Bad experience rows also block default reads of events and facts. Raw later-note and recall interfaces use the default view. Seal writes reject invalid ids. Model-facing writes keep hidden current ids out of receipts. Explicit reads verify seal state before any early return.
9. The first revision to unify identity checks superseded the replay rule in item 8. Legacy ids are strong, weak or dead. They can block an experience. Only the current id can release it. Retired experiences are hidden by default. Experience keys must be valid. Withdrawal requires the current id and refuses shared legacy ids. Import removes only what it can verify and refuses uncertain cases. See §3.2-5, §3.4-2 and section 4.
