# Storage backends: JSONL and SQLite

[中文](../storage-backend-zh.md) · English

By default, memory is stored in JSONL files with the `file` backend. Migration creates a second copy in `memory.sqlite` in the same directory. Both backends use the same record format and event merging rules.

## When to use which backend

- For a typical companion app, the default `file` backend is enough: readable, repairable by hand, and has no extra dependency.
- Consider `sqlite` for database transactions or primary key lookups with the low-level `byId` method.
- If speed matters, benchmark the calls you use at your data size. The [0.23.0 development benchmark](../reports/storage-backend-zh.md) wrote 20,000 records in one SQLite transaction. Each dual write through `addExperience` now writes to JSONL first and then to SQLite. The old batch time cannot predict the cost of a single call.

SQLite is off by default. Without migration or a `backend` option, behavior stays on `file`.

## The two backends

| Backend | Files | Dependency | Use |
| --- | --- | --- | --- |
| `file` | `self-experience.jsonl` plus six event JSONL files | None | Default; readable and repairable by hand |
| `sqlite` | `memory.sqlite` | Built-in `node:sqlite` (Node 22.5 or later; enabled by default from 22.13); no third-party package | Database transactions and primary key lookups |

`memory.sqlite` has three tables:

| Table | Columns | Meaning |
| --- | --- | --- |
| `records` | `id` primary key, `day` (indexed), `at`, `json` | One experience per row; `json` stores the re-serialized JSONL record |
| `events` | `seq` auto-increment primary key, `kind`, `exp_id`, `at`, `json`; index on `(kind, exp_id)` | Six event types; `seq` is append order and `json` stores the re-serialized event with its original shape |
| `sources` | `file` primary key, `size`, `version`, `migrated_at` | Full version key for each source JSONL file, used to detect stale data. Older rows that only have byte size are treated as stale |

Each `kind` maps to one source file:

| `kind` | Source file | Value stored in `exp_id` |
| --- | --- | --- |
| `later` | `later-events.jsonl` | Experience id |
| `seal` | `seal-events.jsonl` | Experience id |
| `recall` | `recall-events.jsonl` | Experience id |
| `unfinished` | `unfinished-events.jsonl` | Experience id |
| `link` | `link-events.jsonl` | The id of the experience in `from` |
| `chapter` | `chapter-events.jsonl` | Chapter id, not an experience id |

`unsaid-events.jsonl` (the drawer of things left unsaid) is not stored in SQLite. See [files in the data directory](storage-files.md) for what each missing file means and what to back up.

## Migrate to SQLite

**After migration, default writes still update JSONL alone.** Appending an experience or any of the six event types this way makes the SQLite copy stale. Reads with `sqlite` then fail with `STORAGE_STALE`. To update both copies, pass `{ backend: 'sqlite' }` on every supported write. Check all the ways your application writes data first. Some operations only update files.

```sh
node tools/migrate-storage.mjs <memory-dir>               # dry run: read, check, and report; writes nothing
node tools/migrate-storage.mjs <memory-dir> --write       # create memory.sqlite (records + six event types)
node tools/migrate-storage.mjs <memory-dir> --verify-only # compare an existing database with source files row by row
```

Migration adds a database; it does not replace source files:

1. Source files are not changed.
2. Records and all six event types are written in one transaction.
3. The database is reopened and read through the same path as `loadAll`. Counts and order must match, and `JSON.stringify` must give the same string for each pair of rows. Whitespace in the original files is not compared.
4. Any failure, including a failed comparison, triggers cleanup of the partial database, including `-wal` and `-shm`. The error lists any files that could not be removed. The database is first built under a temporary name, `.memory.sqlite.migrating-<random-suffix>`, and renamed to `memory.sqlite` only after commit and close. A stop before the rename can leave temporary files. They do not block another migration, and the next run lists them. After the rename, a stop can leave an unverified `memory.sqlite`. Run `--verify-only` before using it.
5. If the target already exists, migration refuses to overwrite it. Stop writers, close connections and move it aside with its `-wal` and `-shm` files before retrying.
6. Migration rejects invalid or ineligible rows in experience or event files, old records without ids (written before 0.10), duplicate ids, and source files that change during the read. It says which case occurred.

**Rollback:** immediately after migration, before any database-only writes, close connections and delete `memory.sqlite` and its `-wal` and `-shm` files. Source files are unchanged, so the `file` backend still works.

Exit codes: `0` success; `1` failure (including comparison mismatch); `2` usage error or unmet prerequisite; `3` target already exists.

## Read with the `backend` option

```js
import { loadAll, recall } from 'then-later/self-experience'

loadAll(dir) // defaults to file
loadAll(dir, { backend: 'sqlite' }) // reads memory.sqlite
recall(dir, 'by the sea', { backend: 'sqlite', limit: 3 })
```

Both backends use the same merge logic (later notes, seals and `asOf`, recall counts, sources and reverse references, links, and chapters). Results match row by row for the same data. The API remains synchronous, so hosts do not need to change. Importing the module alone does not load `node:sqlite`; Node 20 can still load it.

SQLite read failures **throw**. They are not treated as empty data and do not silently fall back to `file`:

| Situation | `error.code` |
| --- | --- |
| `node:sqlite` is unavailable | `SQLITE_UNAVAILABLE` |
| No `memory.sqlite`, but at least one of the seven source JSONL files is nonempty | `STORAGE_NOT_MIGRATED` |
| Database tables are incomplete (an older database has only `records`) | `STORAGE_INCOMPLETE` |
| A source JSONL file was written or replaced after migration, or old `sources` only has byte sizes | `STORAGE_STALE` |
| Database cannot be read | `STORAGE_UNREADABLE` |
| Seal event file has an invalid row, as with `file` | `SEAL_EVENTS_CORRUPT` |

With `node:sqlite` available, if the database is absent and all seven source files are missing or empty, reads return an empty array. Reads do not create a database. SQLite freshness checks, record reads, and event reads happen in one read-only transaction.

When the default JSONL reader checks seal history and SQLite is present, it waits briefly for the database to unlock. If the database or seal log changes during the check, it retries from the beginning. If the database stays busy or either file keeps changing, it throws `STORE_BUSY`; try again later. A failed check returns no text.

### Consistent reads by default

Default display reads such as `loadAll`, events, facts, recall, the waking block, books, and layered views check the full version keys of `self-experience.jsonl`, `tombstones.jsonl`, and `seal-events.jsonl` before and after reading. A change causes one full retry; another change throws `MEMORY_CHANGED`. Appending to the same experience file (same inode, larger size) is allowed. An in-place rewrite at the same length, file replacement, truncation, or change to the tombstone or seal log causes a retry or error.

Recall events are committed only after validation succeeds, so a retry does not record the recall twice. `active-memory` turn state follows the same rule. Side-effecting work such as a model request is not automatically retried; if the view changes, its commit is abandoned. Pagination checks before returning each page. `iterate` checks before every `next()`. Both backends follow these rules.

The version key is bigint stat data: `dev:ino:size:mtimeNs:ctimeNs`; a missing file is `missing`. Pagination indexes, recall counts, and SQLite `sources` use the same key. Any cached object given to the caller is a copy.

## Write with the `backend` option

These four write operations also accept `backend`:

```js
addExperience(dir, { text: 'by the sea' }, { backend: 'sqlite' }) // write the same row to JSONL first, then SQLite
reviseExperience(dir, { id, thought }, { backend: 'sqlite' })
markRecalled(dir, id, { backend: 'sqlite', query: 'pier' })
recall(dir, 'pier', { backend: 'sqlite', mark: true }) // marking is supported with SQLite
setSealed(dir, { id, sealed: true }, { backend: 'sqlite' })
```

- **JSONL is authoritative.** It is written first, then SQLite. If the database write fails, JSONL has already changed and the result is `{ ok: true, storeStale: true }` (for a new experience, `storeStale: true` is added to the usual returned row). SQLite is treated as stale and refuses reads until migration.
- **`dualWrite: false` was removed.** A write operation or `recall` given this option throws `DUAL_WRITE_REMOVED` without writing a byte.
- **A database write is one transaction.** Records, events, and the `sources` refresh commit together. This cannot roll back JSONL already written.
- **Check freshness before writing.** An unmigrated database, incomplete tables, or JSONL changed since migration is rejected (`STORAGE_NOT_MIGRATED`, `STORAGE_INCOMPLETE`, or `STORAGE_STALE`). JSONL is not written either.
- **Repeated seals and unseals** return `noop: true`. Sealing a record with only a legacy inline flag writes its first seal event.
- `markRecalled` throws `EXPERIENCE_NOT_FOUND` for a missing or sealed experience. A seal can happen between recall and recording the recall; the host must handle that error. `false` means it was not recorded. A direct `markRecalled` call can be retried later after `LOCK_TIMEOUT` or `STORE_BUSY`. With `mark: true`, `recall` still returns its recall result if it cannot get the lock to record the recall count; the count is not incremented.
- **If another writer locks the database**, `BEGIN IMMEDIATE` makes up to 3 attempts in total, each with a 5-second `busy_timeout`. If it remains locked, it throws `STORE_BUSY`.

### Searching after migration

Default reads, `searchMemory` and the full profile's `memory_search` follow the JSONL originals. Records are counted by ID. Events are counted separately in each stream by subject and timestamp, including both ends of a link. Repeated keys count once per occurrence. Early later notes written inside experience rows are counted together with the later-event log: moving them with the tool is not a loss, and losing them afterwards is reported. Edits and reordering are allowed. Withdrawn records and events removed with them do not count as missing. Seal history still requires an exact prefix. Dropping an alias or inline marker must not unseal a record. Explicit SQLite reads still check freshness and re-signing requires an exact match.

When SQLite has extra records or events, the reader stops and reports how many are missing. A copy may be incomplete or a file truncated. Save the whole directory first and recover the originals. Only if you intend to discard the extra rows, stop writers and move `memory.sqlite`, `memory.sqlite-wal` and `memory.sqlite-shm` out together before reading the remaining files. Investigate invalid rows or divergent seal history separately.

Migrated directories use wording alone and skip vector requests and refresh. Results include `vectors: { used: false, reason: 'sqlite' }` and `storage.backend` is `file`. In `storage.relation`, `equal` means the rows match, `store-prefix` means JSONL has only appended rows, and `differs` means the originals remain readable despite other differences such as edits or reordering. The first check after a change may read all rows.

### Check and repair seal history

When `memory.sqlite` exists, default display reads through the `file` backend also compare seal history in both places. The histories must match, or SQLite may contain only a prefix of JSONL. If SQLite has an extra seal or the order diverges, the read throws `STORAGE_SEAL_DIVERGED`. If `node:sqlite` is unavailable or the check cannot be made, it throws `STORAGE_SEAL_UNVERIFIABLE`; it does not ignore the only possible copy of seal evidence.

```sh
node tools/check-seal-storage.mjs <memory-dir>         # check only; no writes
node tools/repair-seal-events.mjs <memory-dir>         # dry run: report how many rows can be restored
node tools/repair-seal-events.mjs <memory-dir> --write # back up first, then append a continuous tail
then-later resign-storage <memory-dir>                 # dry run: compare rows one by one
then-later resign-storage <memory-dir> --write         # save a database copy, then re-sign sources; try to delete the copy on success
```

`resign-storage` is included in the npm package starting with 0.47.0. Versions 0.46.0 and earlier lack the packaged command. In a repository, run `node tools/resign-storage.mjs <memory-dir> [--write]`. It only signs the active memory directory and refuses a backup package without changing it. The other two scripts are not in the npm package. Run them from the repository root at the matching version and pass an absolute memory directory.

`check-seal-storage` also checks the seal log when there is no SQLite database. It exits `2` if the directory does not exist or is not a directory. It exits `1` for an invalid row, divergence, extra seals in SQLite, or a failed check.

Repair only accepts the case where JSONL is a complete prefix of the database and is missing a continuous tail. A missing middle row or different order is rejected; rebuild or resolve it by hand instead of guessing by time. Re-signing changes only `sources`; records and all six event types must match row by row and in order. Use it after copying a directory or restoring a backup, when file identity changed, without migrating again. Its backup is `.memory.sqlite.resign-backup-*` inside the memory directory and contains full text. Once re-signing succeeds and the database passes a read check, the tool tries to delete the copy. If re-signing fails, the error names any retained copy. If deletion fails, the success receipt names it in `backup` and explains why in `note`. On versions 0.45.1 and earlier, successful re-signing leaves the copy behind; see [records](storage-files.md#records).

The low-level `openBackend({ kind: 'sqlite', dir })` raw append invalidates `sources` in the same transaction. Default SQLite reads then throw `STORAGE_STALE` until migration is run again.

### If a process is killed mid-write

If the process is killed after the JSONL append but before the transaction commits, JSONL has one extra row, while SQLite and `sources` do not. A later database read throws `STORAGE_STALE`. Close connections and move `memory.sqlite` and its `-wal` and `-shm` files aside and migrate again; the `file` backend can still read that row.

### Operations that can make SQLite stale

When any of these operations changes one of the seven source files, the `file` backend sees the change and SQLite reads fail with `STORAGE_STALE`.

- The CLI, MCP and local HTTP service write experiences, revisions, seals and unseals to files. A successful write confirms the file update only.
- Appending directly to any of the six event logs also updates files only. This includes `setUnfinishedState`, `linkExperiences` and chapter events.
- After saving settings, `selfSettings.save` and the CLI's `settings set` also try to record the change as an experience. If the result includes `experienceNotWritten`, the settings were saved but the experience was not.
- When you confirm a confident match with `surface().confirm()`, the recall count is recorded in `recall-events.jsonl`. Calling `surface()` alone leaves the count unchanged.

Changing only the unsaid drawer or prompt files leaves SQLite current. If you use the operations above regularly, consider sticking with `file`. To resume SQLite reads, compare the two copies first. If they differ, [keep a copy and check the contents](storage-files.md#if-re-signing-fails). Migrate again only after verifying that the JSONL files are complete.

## Backend object (low-level API)

Use `openBackend` to work with a backend directly:

```js
import { openBackend } from 'then-later/storage/backend'

const db = await openBackend({ kind: 'sqlite', dir: memoryDir })
await db.append(record)
const rows = await db.all()
await db.close()
```

If `node:sqlite` is unavailable, `openBackend` throws `SQLITE_UNAVAILABLE`; it does not silently fall back. To fall back, write that explicitly:

```js
let db
try { db = await openBackend({ kind: 'sqlite', dir }) }
catch (error) {
  if (error.code !== 'SQLITE_UNAVAILABLE') throw error
  db = await openBackend({ kind: 'file', dir })
}
```

| Method | Meaning |
| --- | --- |
| `append(record)` | Append one record. SQLite throws on a duplicate id (ids are never reused) |
| `appendEvent(kind, row, { mustExist })` | Append an event row unchanged. `mustExist` first checks that referenced experiences exist (both ends for a link; not for a chapter); SQLite checks and writes in one transaction. It does not implement business rules such as treating a repeated seal as a no-op |
| `appendWithEvents(record, events)` | SQLite only: append one record and `{ kind, row }` events in one transaction. Any failure leaves the whole group unwritten |
| `all()` | All records in write order. Invalid data fails as a whole, not as empty data |
| `events(kind)` | One event kind in append order. An invalid or ineligible row fails the whole read |
| `byId(id)` | Get one record; returns `null` when missing |
| `byDay(day)` | Get records for a local day (indexed in SQLite; full scan in `file`) |
| `count()` | Record count |
| `transaction(fn)` | SQLite only: writes inside `fn` share a transaction and roll back on failure; nested calls use a SAVEPOINT. Not available for `file` (`capabilities.transactions === false`) |
| `close()` | Release the connection |

Both backends reject an unknown `kind`.

SQLite transaction rules (each backend object has one connection):

- Only one transaction runs at a time. Reads and writes outside its call chain queue until it ends.
- Do not run two nested transaction groups concurrently inside one transaction (for example, two nested `transaction` calls in `Promise.all`); SAVEPOINTs are a stack and interleaving breaks their order.
- Do not call `close()` inside a transaction; it is rejected.

This low-level backend is asynchronous. The higher-level `loadAll`, `addExperience`, and related APIs in the Read and Write sections are synchronous. They are separate APIs.

## Limits

- **Old records without ids** cannot be migrated to SQLite. Keep that directory on the `file` backend.
- **A version key is not a text hash.** It includes `dev`, `ino`, `size`, `mtimeNs`, and `ctimeNs`. It can detect same-length in-place rewrites, restored mtimes, and file replacement by rename, but it is not a stable file identity across machines or filesystems.
- **Multiple writers are not guaranteed.** SQLite has transactions, but the contract's single-writer promise has not changed. High-level writes on the same machine first take a lock outside the directory, `.<directory-name>.write.lock`, then `.write.lock` inside it. This is hardening, not a promise; multiple machines and shared disks are not covered.
- **Node versions.** Node without `node:sqlite` (Node 20 and below 22.5) can only read `file` directories without `memory.sqlite`. If a database is present, default reads refuse because seal history cannot be checked. Node 22.5 through 22.12 needs `--experimental-sqlite`.

For measurements, see [Scale and health checks](scale.md).
