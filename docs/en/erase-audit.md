# Erase and audit

English (this page) · [中文](../erase-audit-zh.md)

What can you remove from a library? What evidence of the withdrawal stays behind?

Withdrawing a whole experience deletes its text and leaves a **tombstone**. The tombstone records the ids, time, reason, who asked, a hash and who owned the ids. See sections 1 and 6 of the [v1 contract](contract-v1.md).

## When to use it

- Someone has asked to forget an experience and wants it deleted.
- The host needs a record of reads, recalls and withdrawals without copying the text again.

Sealing tells the library to stop bringing an experience up on its own. The data stays. **Withdrawal is irreversible.** The library has no schedule for withdrawing experiences. The host decides when to call it and is responsible for the reason it gives.

## What the library does

| Operation | Entry point | Effect |
| --- | --- | --- |
| Withdraw one experience | `eraseExperience(dir, { id, reason, actor })` | Takes the current id. Deletes the experience and its own events, keeping seal events. Refuses uncertain ownership. |
| Record a tombstone | Automatic, before deletion | Appends to `tombstones.jsonl`. Records ids, time, reason, actor, hash and ownership (`basis`). Leaves out the experience text. |
| Keep an audit trail | `audit.*` | Appends time, actor, action, ids and a note to `audit.jsonl`. New rows also carry hash chain fields. The module has no delete operation. |
| Export | `exportMemory(dir, {...})` | Read-only. Includes sealed experiences by default and marks them `sealed: true`. |

After deletion, `loadAll`, `recall`, `page` and exports no longer return the experience. The health check (`doctor`) still reports withdrawals.

## Withdraw an experience

Here and below, `dir` is the memory directory and `archive` refers to the `then-later/archive` module. In this example `exp_xxx` has one later note and one recall event.

```js
import { eraseExperience } from 'then-later/erase'

eraseExperience(dir, {
  id: 'exp_xxx',          // Current id required
  reason: 'Withdrawal requested by the author', // Required. Goes in the tombstone only.
  actor: 'self'            // Required. Who asked (self, owner, host, ...)
})
```

These are selected fields from the result.

```json
{
  "ok": true,
  "id": "exp_xxx",
  "alreadyGone": false,
  "tombstone": true,
  "removed": { "records": 1, "later": 1, "recall": 1 }
}
```

The receipt also gives the time (`at`) and `hash`. If the preflight check cannot establish who owns an event on a legacy id, the call stops without changing the data. A person needs to check.

### When the call is refused

The following preflight errors throw with a `code`. They leave records, events, tombstones and audit rows alone and do not create the memory directory. For errors after deletion starts, see [If something goes wrong](#if-something-goes-wrong).

| Condition | `code` |
| --- | --- |
| The id is not a nonempty string or contains whitespace, a comma (`,` or `，`) or a vertical bar | `INVALID_EXPERIENCE_KEY` |
| Missing or blank `reason` or `actor`, or a reason longer than 500 UTF-16 code units before trimming | `INVALID_INPUT` |
| A record in the experiences file has this legacy id and no record has it as its current id | `ERASE_NEEDS_CURRENT_ID` |
| The id belongs to the imagined drawer, including an entry already let go | `ERASE_IMAGINED_ENTRY` |
| The id belongs to the unsaid drawer, including an entry already spoken or discarded | `ERASE_UNSAID_ENTRY` |
| The experience has a weak legacy id. A legacy id that is not dead is weak if it occurs on multiple rows (even duplicates) or among the tombstone keys. | `ERASE_SHARED_ALIAS` |
| An experience row cannot be parsed or is invalid | `ERASE_RECORDS_CORRUPT` |
| A tombstone row is invalid | `ERASE_TOMBSTONES_CORRUPT` |
| A later note, recall, unfinished event, link or fact key cannot be parsed or fails its module's validation | `ERASE_EVENTS_CORRUPT` |
| A previously withdrawn record has returned and cannot be verified against its tombstone | `ERASE_RETIRED_UNVERIFIED` |
| A record exists only in `memory.sqlite` and either is invalid or has an id that disagrees with its primary key. Without a matching withdrawal tombstone, a legacy id or a match on a tombstone key also blocks deletion. | `ERASE_STORE_RECORD_UNCERTAIN` |
| A database event's index and content point to different experiences and the withdrawal involves one of them | `ERASE_STORE_INDEX_CONFLICT` |
| A database record's primary key and content id disagree and involve this withdrawal, or another record uses a legacy id to be deleted as its primary key | `ERASE_STORE_RECORD_CONFLICT` |
| The database cannot be opened or queried, a table is missing, or this Node runtime lacks `node:sqlite` | `STORAGE_UNREADABLE`, `STORAGE_INCOMPLETE`, `ERASE_STORE_UNREADABLE`, `SQLITE_UNAVAILABLE`, among others |
| An interrupted import was detected and the memory directory is missing or has been recreated | `ERASE_IMPORT_INTERRUPTED` |

Ownership errors omit other experiences' ids. **Current ids take priority.** If a legacy id is another experience's current id, using it withdraws that other experience.

Entries in either drawer cannot be withdrawn here; refusal changes nothing. Use `letGoImagined` for the imagined drawer and `discardUnsaid` for the unsaid drawer: the entry is then hidden by default, while its text remains in `imagined-events.jsonl` or `unsaid-events.jsonl`. The drawers are checked only when the id belongs to no experience and has no tombstone. If a drawer cannot be read, the receipt still says the id is absent, but adds a `warning` that it could not be confirmed whether the id belongs to that drawer.

For `ERASE_NEEDS_CURRENT_ID`, check the current id with `then-later read --data <data-root> --lang en`. Add `--sealed true` to list sealed records. For `ERASE_SHARED_ALIAS`, first check which experience owns the events. You may need to migrate them to current ids before withdrawing.

For `ERASE_IMPORT_INTERRUPTED` or a write that fails with `WRITE_IMPORT_INTERRUPTED`, stop all writers. If the directory and journal disagree, confirm the host recreated the directory before saving it separately and moving it aside. Rerun the import to resume recovery first, or call `archive.recoverImport(dir)` for recovery alone. Check the returned `action` and directory contents before withdrawing. Keep the neighboring `<dir-name>.pre-import-*`, `<dir-name>.import-stage-*` and `<dir-name>.import-journal.json` until recovery is complete.

### Which writers to stop

Withdrawal and the later note and recall migration tools rewrite whole files. They take the whole-library write lock. Writers using it wait or fail with `LOCK_TIMEOUT`. **Stop older versions and your own scripts that append to JSONL before withdrawing or migrating.** The lock cannot block writers that ignore it.

Withdrawal stops with `CONCURRENT_WRITE` if a file's size changed before the replacement check. It can miss a change of the same size. A write between that check and replacement can be lost even if the receipt says success.

After a power cut or a killed process, take these steps before resuming normal use.

1. Stop all writers.
2. Copy the entire memory directory, including `*.tmp-*`, to an isolated location outside the data root and backup directory. The backup command skips recognized temporary files. Keep saved temporary files in the isolated copy. Never copy them back or append them wholesale.
3. Retry the withdrawal in the live directory with **the same id**. If refused, stop and see [If something goes wrong](#if-something-goes-wrong). After success, check the saved temporary files line by line. A line found only there is insufficient evidence of a missed write.
   - Check `tombstones.jsonl` in both directories. Skip a row if a current or legacy id, or either end of an event, matches a tombstone. A temporary file left when withdrawing A may contain B even though B was withdrawn later.
   - Compare the live experience and event files and `memory.sqlite`, if present. Skip migrated data such as inline notes moved to events, rows already present, incomplete rows and anything you cannot parse. Count identical lines. Two recalls in one millisecond can produce two identical lines. If the live file has only one, a recall may be missing. Restore nothing if you cannot read all tombstones or establish ownership and order.
4. Use a write log or trusted backup to confirm each missed write. **Restore only complete, confirmed missing rows** to the corresponding file in the original order. Leave anything uncertain in isolation. If the receipt still names live temporary files, retry with the same id after checking them.
5. Run `then-later doctor <memory-dir>`. Resume writes only after the check passes.

### What gets deleted

- All physical rows for this current id in `self-experience.jsonl`. `removed.records` counts them all. `removed.duplicates` counts the extra rows.
- Events on the current id and its **strong legacy ids**, which belong to this experience alone. See section 3.2 of the [contract](contract-v1.md#32-read-experiences) for the three kinds of legacy id. This covers `later-events.jsonl`, `recall-events.jsonl`, `unfinished-events.jsonl`, both ends of links in `link-events.jsonl`, and fact keys whose `expId` points here in `fact-events.jsonl`.
- [Nightly review](nightly-consolidate.md) suggestions that quote the experience. If `ids` in `consolidate-events.jsonl` includes its id, the entire suggestion goes, even for a merge involving several experiences. The other experiences stay. The file can be recomputed. Bad lines have uncertain sources, so they go too, without blocking withdrawal. The receipt gives `removed.consolidate` and `removed.consolidateBad`, omitting zero counts.
- Rows for this experience in `meaning-vectors.v1.jsonl`, used for [search by meaning](../../README.en.md#search-past-conversations) since 0.48. The receipt counts them in `removed.vectors`. Bad lines go too, counted in `removed.vectorsBad`. Versions through 0.47 do not know this file. After a withdrawal with one of those versions, the vectors stay until a newer version refreshes them or you repeat the withdrawal with the same id.
- Matching `records` and `events` rows in `memory.sqlite`, if present, in one transaction. Only the current id selects records. Strong legacy ids also select events. Chapter indexes use chapter ids and are left alone.

### What stays

- `seal-events.jsonl` keeps the history of sealing. It records the choice to stop bringing an experience up.
- `chapter-events.jsonl` names stretches of time by day and points to no individual experience.
- Other experiences keep their original text byte for byte, including ids in `then.refs`. A reference to the withdrawn experience now shows as missing, with only the id.
- Orphan events belonging to no experience stay in place.
- An interrupted migration can leave a temporary database and logs named `.memory.sqlite.migrating-*` with full text. The receipt lists recognized copies in `leftoverCopies`. Stop writers and verify that migration has stopped and all data is accounted for before removing them.
- Old copies the library no longer reads may still contain the full text. These include databases saved before re-signing (`.memory.sqlite.resign-backup-*`) and files moved aside during migration rollback (`*.rolled-back-*`). The receipt lists recognized names in `leftoverCopies` and omits the field when there are none to report. **Delete the copies by hand once you are sure you no longer need them.**
- A snapshot may give the same file another name through a hard link. Replacement changes only the name in the memory directory. The other name still points to the old contents. `hardLinked` lists replaced JSONL files where the library detected additional hard links. It neither locates nor removes those other names.

### Repeating a withdrawal

After a normal deletion, repeating the call with the same current id returns `ok: true`, `alreadyGone: true` and `tombstone: true`. It adds no second tombstone.

Even if the main file no longer has the record, the library checks event files, nightly review suggestions, vectors and `memory.sqlite` again. It uses the tombstone's current id and any legacy ids no other experience has claimed. It removes remaining rows. Check `cleaned` for the total and `removed` for the breakdown. If cleanup removed anything beyond suggestions and vectors, the audit log gains an `erase` row with `note: 'erase-resumed'`. A database row with the right identity but a different hash stops deletion with `ERASE_RETIRED_UNVERIFIED`.

An unknown id also gives `alreadyGone: true`, but with `tombstone: false`. A missing directory gives the same result unless the library detects an interrupted import. The call creates no memory directory.

**If the record came back**, for example after a manual restore or a failed deletion, it is retired and hidden by default. Retry with its current id. Deletion requires all three conditions.

- Every tombstone naming the id records this same experience. On a new tombstone, `basis.cur` must match.
- The hash of the first row now in the file matches the recorded `hash`.
- The experience has no weak legacy ids.

Success gives `resurrected: true`, leaves the original tombstone in place and records `action: 'erase'` with `note: 'erase-resurrected'`. Deletion uses the current id and the legacy ids that are strong at the time of the retry. An older tombstone cannot extend that set. Failed checks give `ERASE_RETIRED_UNVERIFIED` or `ERASE_SHARED_ALIAS`.

If the experience row survives an interrupted withdrawal, a strong legacy id recorded in the tombstone becomes weak. A retry then needs human review. Events on weak legacy ids are already hidden in the default view because ownership is uncertain. Refusing the withdrawal leaves them hidden and in place.

### If something goes wrong

- **The tombstone comes first.** The library checks ownership, including database conflicts, before writing it. Once recorded, the experience is retired and hidden by default. The library syncs the tombstone before deleting events or experiences. Lock or disk errors can still occur after preflight.
- **Replacement is atomic per file.** For each JSONL file that needs rows removed, the library reads the file, filters it, writes a `.tmp-*` file and calls `rename()`. This avoids a half-written experiences file. A process killed before the rename can leave text in a temporary file.
- **Check the receipt for copies.** The next withdrawal or retry that reaches cleanup discards recognized temporary files for suggestions and vectors. For recognized temporary experience and event files, every row must be accounted for in the live data or by a withdrawal. Identical rows must occur at least as many times. Files that cannot be matched, read or removed stay and appear in `leftoverCopies`. Retry with the same id after releasing any file in use. For files still listed, follow [the recovery steps](#which-writers-to-stop). Never restore rows on the strength of a difference alone.
- **If listing the directory fails**, withdrawal can still succeed. `uncheckedDirectory` names the directory and `warning` asks you to retry with the same id once it is readable. Copies may remain even if `leftoverCopies` is absent.
- **If row deletion fails**, the library tries to restore the changed files byte for byte. For `ERASE_ROLLBACK_FAILED`, stop writes and check each file. The call fails and the tombstone stays. The experience remains retired and hidden by default. Retry if the [conditions above](#repeating-a-withdrawal) hold.
- **If power fails or the process is killed** (for example by `SIGKILL`) after writing the tombstone but before deleting rows, the experience stays retired after restart. Other experiences are unaffected. With otherwise unchanged data and no strong legacy id, retry with the current id. If a strong legacy id was written to the tombstone and the experience row remains, that id is now weak. The current id gives `ERASE_SHARED_ALIAS` and the legacy id gives `ERASE_NEEDS_CURRENT_ID`. Neither changes the data. The experience stays hidden pending human review.
- **If the tombstone write fails**, `ERASE_TOMBSTONE_FAILED` means nothing was deleted. **If appending the audit row fails after deletion**, `ERASE_AUDIT_FAILED` carries `erased: true`. Deletion stands. Check `audit.jsonl`, fix the problem and retry the same ID. The retry adds the missing entry, or keeps the one already there. Older damaged lines do not block it; `doctor` reports them.
- **Locks** are taken in order. First comes the sibling lock `.<dir-name>.write.lock`, then `.write.lock` inside the directory, then `erase.lock` to serialize withdrawals. Writers of experiences, later notes, seals, recalls and fact keys share the directory locks. Import shares the outer lock. Appending a tombstone or audit row takes its own file lock. Withdrawal skips the individual event file locks to avoid deadlock.
- While import swaps directories, withdrawal waits for the outer lock and may time out. A detected interrupted import gives `ERASE_IMPORT_INTERRUPTED` even if the directory is temporarily missing. If even the parent directory is missing, withdrawal returns `alreadyGone` without creating it. Operations sharing the write lock on one machine in the same directory run in sequence or fail explicitly.

### SQLite

Deleting rows and updating `sources` happen in one transaction. If SQLite matched the JSONL beforehand, the transaction refreshes each source's file version key and byte count. The database stays readable. If it was stale, deletion still runs. Each source gets `size: -1` and `version: 'stale'`, so reads still fail.

The library checks ownership conflicts before writing the tombstone and again inside the transaction. If the database changed and the second check fails, the tombstone stays.

After deleting rows the library rewrites the database with `VACUUM`, sets `temp_store` to `MEMORY` for the rewrite and tries to truncate the WAL. This clears old bytes from deleted rows. The same words may remain in other rows. Enabling `secure_delete` only at deletion time cannot clear old copies left by earlier page splits and row moves. The [0.46.0 release notes](../../CHANGELOG.md#0460---2026-12-25) reported less than 0.1 seconds of extra work for one withdrawal in a 10 MB database of 10,000 records. Timing depends on the machine and workload.

An active reader or a full disk may prevent the rewrite or WAL truncation. The rows are gone from the API, but old bytes may remain. Look for `storeResidue: true`. Stop other readers and retry with the same id to try cleanup again.

## Tombstones

`tombstones.jsonl` holds one JSON object per line. This example uses a fixed time. The hash depends on the exact record line.

```json
{"v":1,"id":"exp_xxx","ids":["exp_xxx","exp_legacy_202001011000"],"at":"2026-11-26T10:00:00.000Z","reason":"Withdrawal requested by the author","actor":"self","hash":"1526192fe731d048ff2cffad3596726bfaf29b38c1a806ea883e8c67d19b40be","basis":{"cur":"exp_xxx","curHeldBy":[],"own":["exp_legacy_202001011000"],"shared":[]}}
```

- `hash` is the SHA-256 of the first record line before deletion, in 64 lowercase hexadecimal digits. Use the original bytes without the newline or the Windows carriage return. For a database-only record, use the `json` column of `records`. The corresponding line in a backup must give the same hash.
- `ids` holds the current id and its strong legacy ids.
- `basis` records ownership at withdrawal. New tombstones add it without changing `v` from 1. Older readers ignore it.

| Field under `basis` | Meaning |
| --- | --- |
| `cur` | Current id of the withdrawn experience |
| `curHeldBy` | Current ids of other experiences whose raw legacy id equaled `cur`. That legacy id was already dead for them and stays dead. |
| `own` | Strong legacy ids of the withdrawn experience |
| `shared` | Weak legacy ids. Empty on new withdrawals because any weak id blocks withdrawal. |

Older tombstones without `basis` may include `ambiguousIds`. Readers accept them and conservatively treat `id` and everything in `ids` as withdrawn. A legacy id that collides with a current id or is recorded as dead through `curHeldBy` stays dead. Other legacy ids that match tombstone keys are weak. Events on a tombstone key stay out of default reads unless a visible experience owns it.

All experience keys must be valid. If present, `basis` must have the complete shape. A bad tombstone makes default reads throw `TOMBSTONES_CORRUPT`.

A tombstone contains no experience text and **cannot restore an experience**. Keep the text out of reasons, actors and ids. The module only appends tombstones and offers no operation to remove or clear them.

The health check accepts seal events pointing to ids in tombstones. It flags withdrawn ids that reappear in the experiences file. Invalid tombstone or audit rows fail the malformed rows check.

## Audit log

Writes to `audit.jsonl` require a nonblank `actor`. Here `id` is the experience key to read. All four filters on `audit.read` are optional. Pass ISO times or `Date` objects. The range includes `since` and excludes `until`.

```js
import * as audit from 'then-later/audit'

audit.noteRead(dir, { actor: 'self', ids: ['exp_a'] })
audit.noteRecall(dir, { actor: 'self', query: 'lighthouse', ids: ['exp_a'] })
audit.readRecord(dir, id, { actor: 'self' }) // Logs a read even on a miss
audit.recall(dir, 'lighthouse', { actor: 'self', limit: 3 })
audit.read(dir, { since, until, action, actor }) // Read-only
```

Each row has `at`, `actor`, `action`, `ids` and `note`. New rows also have `prev` and `hash`. Actions include `read`, `recall` and `erase`.

- The library leaves out original text, later notes and summaries. By default a recall logs the matching ids and `note: "qsha256:<hex>"`, the SHA-256 of the query. A nonempty custom `note` replaces that hash. The withdrawal reason stays out of the audit log. The first withdrawal uses `note: "tombstone"`. See [retries](#repeating-a-withdrawal) for the other notes.
- The library checks the shape and limits `note` to 500 Unicode code points on write. The host must keep text out of `ids`, `actor` and `note`. The library cannot tell what the host puts there.
- The audit module offers append and read operations. It has no delete, clear or rewrite operation. Withdrawal appends without deleting existing audit rows.
- Ordinary reads do not automatically write audit rows. Call `noteRead`, `noteRecall`, `readRecord` or `audit.recall` at the point where the host wants a trail. `eraseExperience` logs its own `erase` action. By default `loadAll` and ordinary `recall` do not write. With `mark: true`, `recall` and `audit.recall` can separately write recall events containing query text.
- Invalid rows make `audit.read` throw `AUDIT_CORRUPT` and fail the health check's bad lines item.

### Verify the audit chain

Each new row's `prev` points to the previous chained row's `hash`. The first chained row uses 64 zeros for `prev`. Run `then-later doctor <memory-dir>` and look under the malformed rows check for the first break, counting nonblank lines. Format errors may give just a count. `audit.read` checks formatting only.

Old rows without hashes still count. Only their format can be checked. After the first chained row, an unchained row could be from an older writer or a later insertion, such as an `erase` attributed to someone else. The chain cannot distinguish them. Verification reports the count in `unchainedAfterChain` without failing. The health check shows it too. Upgrading every writer leaves earlier unchained rows in that count.

When restoring into a directory with an audit log, `importArchive` puts the backup's rows first, then appends existing rows absent from the backup. With two independent chains, the second starts again at the initial value. Each segment verifies separately. `verifyChain` reports the number of fresh starts in `restarts` and the health check shows it too. Restoring an older log that is an exact prefix of the live one adds no restart.

To check the tail as well, save `audit.chainHead(dir)` in a separate trusted location when taking a snapshot. Pass that value as `expectHead` to `audit.verifyChain(dir, { expectHead })` when checking the same snapshot. Read `ok` for the verdict and `reason` for the cause of failure. A normal append also changes the head, so use the value from the matching snapshot.

## Export memory

`exportMemory` returns a JSONL string with a newline after each record, or an empty string for no records. The default `backend` is `'file'`. You can also use `'sqlite'`. If you pass `includeSealed`, use a boolean.

```js
import { exportMemory } from 'then-later/export-memory'

exportMemory(dir)                                           // Includes sealed records
exportMemory(dir, { includeSealed: false })                  // Excludes sealed records
exportMemory(dir, { from: '2026-11-01', to: '2026-11-30' }) // Local days, inclusive
exportMemory(dir, { personId: 'p_2' })                       // One person
```

The export filters the rows from `loadAll` for the same backend and seal settings. Sealed rows carry `sealed: true` without the seal reason. Withdrawn records are excluded even when an interrupted deletion left rows on disk.

The v1 record has no standard person field. The `personId` filter checks `then.state.personId`, `then.state.person` and the top-level `personId` in order, using the first field that yields a name or ID. If the value is a list, a record matches everyone in it. A record with none of them cannot match. Pass a list to export only what all of those people were part of. Leaving it out, `null` and `''` export everything. A blank string, an empty list, or a list with a blank in it throws `INVALID_INPUT` instead of exporting more than you asked for.

Export creates no directory and writes no data, audit rows or tombstones. It loads all records into memory. To write large exports one row at a time, use the async iterator `self-experience.iterate`. It excludes sealed records by default. For the full view, pass `includeSealed: true` with a nonempty `reason`. Skip `retired` rows and handle seal flags, date ranges and person filters yourself. See [Scale and health checks](scale.md).

## Files created on disk

| File | When | Writer |
| --- | --- | --- |
| `tombstones.jsonl` | First tombstone write, even if deletion later fails | `eraseExperience` |
| `audit.jsonl` | First audit append, including a first successful withdrawal | `audit` or `eraseExperience` |
| `erase.lock` | During withdrawal. Removed on normal release. | `eraseExperience` |

Both JSONL files travel with backups. `archive.exportArchive` skips recognized locks, temporary files and vectors, among other exclusions.

## Limits

**Plaintext storage.** Neither JSONL nor SQLite is encrypted. The host handles disk encryption and file permissions.

**Concurrent writes.** The contract makes no multi-writer guarantee. Writes and withdrawals using the same `.write.lock` on one machine in one directory run in sequence. This does not cover multiple machines or shared drives.

**Backups and snapshots.** Withdrawal only changes the current memory directory. You must handle copies in earlier backups, system snapshots and on other machines. When `then-later import --data <data-root> --from <backup-dir> --force true --lang en` replaces existing data, it leaves a plaintext copy under `plugin-data/biomimetic-memory.pre-import-*`. Withdrawal never touches that copy. `then-later purge --data <data-root> --lang en` lists it. **Adding `--yes true` also deletes the memory directory and any migration backups listed.** To remove only the old copy, delete that directory by hand. See [Deletion](limits.md#deletion).

### Restoring a backup

**Protection depends on a tombstone in the package or the target directory.** `archive.importArchive` merges existing tombstones and audit rows into the incoming directory and checks the seal history. It removes only experiences it can prove were withdrawn. If a record touches a tombstone and proof fails, import stops.

- The experience's current id must match `basis.cur` on a new tombstone, or `id` or an entry of `ids` on an old one. The hash of its first line in the backup must equal the recorded `hash`. Every tombstone touching the current id or any legacy id must meet both conditions.
- Import removes every physical row for the experience and its later notes, recalls, unfinished events, links and fact keys on the current and strong legacy ids in the backup. Suggestions and vectors are checked against tombstone keys and the keys used to remove events. Bad suggestion and vector rows go too. Import removes matching database records and events and reads the database again to confirm. Seal events stay.
- Check `skippedTombstoned` for the number of JSONL experience rows removed and `skippedOrphanEvents` for the event count, including suggestions and vectors. `purged` gives counts by file. Database counts are in `purged.sqliteRecords` and `purged.sqliteEvents`.

These conditions stop installation of the new directory. Uncertain ownership is reported by count without listing ids.

| Condition | Error where applicable |
| --- | --- |
| A current or legacy id matches a tombstone key without proof that the experience was withdrawn | `IMPORT_TOMBSTONE_UNCERTAIN` |
| Merging tombstones or removing rows would expose a hidden experience or event, or change an event's owner | `IMPORT_WOULD_UNSEAL` |
| The fact file has bad rows when experiences must be removed | `IMPORT_FACTS_CORRUPT` |
| Neither seal log is a prefix of the other | `IMPORT_SEAL_LOG_DIVERGED` |
| A tombstone is invalid, a database key disagrees with a content id involved in a withdrawal, or a required database check cannot run because the file is unreadable or `node:sqlite` is unavailable | Import refused |

A backup from before withdrawal can bring the experience back in an empty directory on a new computer. Migration receipts, `*.rolled-back-*` and `.memory.sqlite.resign-backup-*` are copied unchanged. Overwriting the directory with another tool can bring rows back too. They stay retired and hidden by default only if the corresponding tombstone survives. A [verified retry](#repeating-a-withdrawal) can delete them again (`resurrected: true`). See [Withdrawals and restoring backups](storage-files.md#withdrawals-and-restoring-backups).

### Other copies and references

- **Old files need manual cleanup.** Both `leftoverCopies` and the health check flag recognized `.memory.sqlite.resign-backup-*` and `*.rolled-back-*` files. In 0.43.0 through 0.45.1, the repository tool left a copy even after successful re-signing. Today `then-later resign-storage <memory-dir> --write` tries to remove the copy on success. If removal fails, it keeps the copy and tells you. Receipts named `later-events-migration-receipt.json` from 0.46.0 and earlier contain migrated later notes. They do not appear in `leftoverCopies`. Delete an old receipt once the migration is complete. Current receipts describe the notes by ids, fingerprints and counts.
- **The same words may appear elsewhere.** Withdrawal follows ids. It cannot find a retelling in another later note, a query fragment in another record's `recall-events.jsonl` entry (`query`), or a quote in a seal event's free-text `note` (up to 200 UTF-16 code units). If the host uses `fact-store` in the same directory, `quote` in `fact-cards.jsonl` can hold up to 80 UTF-16 code units. Fact cards track source conversations without an experience id, so withdrawal leaves them alone.
- **References can dangle.** Other records keep the withdrawn id in `then.refs`. It shows as missing on read. Records are immutable.
- **Seal events stay.** The id, time, day, action and note remain in `seal-events.jsonl`. The library does not copy the experience text there, but a note may quote it.
- **Import replaces the directory.** `archive.importArchive(fromDir, dir, { force: true })` installs the package in place of the whole memory directory. Tombstones and audit rows are merged. One seal log must be a prefix of the other. The longer one stays. A previous directory with data remains in `*.pre-import-*` for manual recovery. The tombstone and audit modules have no delete operation, but other operations can affect their files.
- **Removing the whole library**, including its directory, is a separate CLI command, `purge`.
- **Scale.** Withdrawal reads the whole experiences file and the event files it rewrites. It can be slow on a large library.

Decide whether these limits meet the requirements that apply where you use the library. See the [development and review report](../reports/erase-audit-zh.md) (in Chinese).
