# Scale and health checks

[中文](../scale-zh.md) · English

This page covers three read methods, runtime metrics, scheduled health checks, and benchmark commands for larger memory directories.

## When to use this page

- Your directory has tens of thousands of records and `loadAll` memory use or time is becoming noticeable.
- You want to measure write or recall time, or check a memory directory for invalid rows on a schedule.

For a small directory (a few thousand records or fewer), the defaults are usually fast enough.

## Three ways to read

| API | What it does | Use it for |
| --- | --- | --- |
| `loadAll(dir, opts)` | Reads everything and returns an array | Any operation that needs all records at once, such as recall, single-record reads, books, or export |
| `iterate(dir, opts)` | An async generator that yields records one at a time and keeps index and event data | One-pass batch work such as export, backup, health checks, or moving data |
| `page(dir, { limit, after })` | Cursor pagination; after building an index, reads experience text a page at a time | A paginated interface |

For the same view, all three paths return identical values for each field, including sources, reverse references, links, chapters, seal state, recall count, and unfinished state. This also holds when you specify the same `asOf` cutoff.

```js
import { loadAll, iterate, page } from 'then-later/self-experience'

const dir = './data/plugin-data/biomimetic-memory'
const all = loadAll(dir) // array

for await (const exp of iterate(dir)) { // one at a time
  // ...
}

let after = null
for (;;) {
  const p = await page(dir, { limit: 100, after })
  // p.rows / p.total / p.hasMore / p.next
  if (!p.hasMore) break
  after = p.next
}
```

`page` returns `{ rows, next, hasMore, total }`. `next` is the next cursor, `{ id, n }`. For unique ids you can also pass the previous page's last id as `after`. With duplicate ids, use `next` because a string resumes after the first match.

Choose a method:

- Use `loadAll` for a smaller directory or a complete snapshot.
- Use `iterate` for a large directory you only need to process once. It does not retain all experience text, but its index and event data still use memory.
- Use `page` for a paginated interface.

### Behavior details

- **Invalid rows fail closed.** If the experience file has an unparseable row, all three methods throw instead of silently returning fewer records. For tools that do not display text, `allowCorrupt` lets reads skip invalid experience rows. `allowSealCorrupt` also tolerates invalid seal log rows.
- **`iterate` reads the file twice.** Fields that refer across records require knowing which ids exist elsewhere. The first pass builds an index; the second yields results. Time and peak memory depend on directory size and contents.
- **Appends during iteration** to the same file are left for the next read. By default, the view checks file versions before yielding each row and before completion. If it detects replacement, truncation or a same-length rewrite of the experience file, or a change to the tombstones or seal log, it throws `MEMORY_CHANGED`; retry from the beginning. See [consistent reads](storage-backend.md).
- **If `iterate` throws partway through**, rows already yielded are valid, but the batch as a whole did not succeed. Use `loadAll` when you need all-or-nothing behavior.
- **The first `page` call builds an index.** Later pages reuse it for the same file version, tombstones, `asOf`, and view. A different directory or changed file requires a rebuild. Event files are read each time, so seal state does not freeze at index-build time.
- **An invalid cursor** throws `PAGE_CURSOR_UNKNOWN`. Restart with `after: null`. With duplicate ids, `n` counts visible rows from the first occurrence of that id through the end of the page, inclusive. The cursor is invalid if the id is missing or the row at position `n` no longer has that id. Cursors have no version number, so a view change between pages is not always detected.
- **With `backend: 'sqlite'`**, `iterate` and `page` fall back to a full database snapshot. Their results match `loadAll`, but they do not save memory.

### Approximate scale

Early timing, heap limits, and growth measurements are in the [report](../reports/scale-zh.md). Re-measure after changing versions or data. `iterate` peak memory can exceed `loadAll`, and write time can grow with the directory.

Run a benchmark:

```sh
node tools/bench-scale.mjs                 # 100,000 records; first run creates about 40 MB of fictional data in the system temp directory
node tools/bench-scale.mjs --cap           # also find the smallest heap that completes
node tools/bench-scale.mjs --text 1000     # add 1,000 characters to each record's text
node tools/bench-scale.mjs --rows 20000    # change the record count
node tools/bench-growth.mjs                # growth from 1,000 to 200,000 in one directory
node tools/bench-growth.mjs --steps=1000,5000 # use different steps
node tools/bench-growth.mjs --json         # machine-readable; --out=growth.json also writes a copy
```

Both benchmarks use fictional data and do not read your real memory.

## Runtime metrics

Import `metrics` through its subpath (an experimental API tier; see the package's `api-tiers.json`; pin the version if you use it):

```js
import * as metrics from 'then-later/metrics'

metrics.snapshot() // plain object; can be written with JSON.stringify
metrics.reset()    // clear when starting a new session
```

`snapshot()` contains the version, start and current times; writes (count, total time, maximum, most recent, and average); recalls (count, number of hits, time, and backend type: file / sqlite / other); and invalid rows (most recent count, maximum, and number of observations).

The library already records one recall in `recall`, one write in `addExperience`, and invalid-row counts when `loadAll` reads records or `iterate` or `page` builds an index. Reusing a `page` index adds no observation. You choose whether and where to persist snapshots.

When running `then-later serve`, send `GET /v1/metrics` with your bearer token to see `http.lastMemoryWriteAt`. It is the UTC time of the latest successful new experience written by that service instance. It is `null` until one is observed after startup. Later notes, failed requests, idempotent replays, and writes from other processes do not update it. To check a connection, write a test experience through the actual client in an isolated directory and compare the timestamp.

**Privacy:** metrics contain no text, query string, or experience id. Backend values are fixed enumerations.

Notes:

- Only successful recalls are counted. A thrown error is not recorded as a recall with zero hits.
- Metrics are a process-local singleton. Forked processes have separate counters; they are not aggregated.
- Recording one observation costs roughly nanoseconds to sub-microseconds.

## Health check: `doctor`

```sh
npx -y then-later doctor <data-root> --lang en   # also accepts the memory directory
npx -y then-later doctor <memory-dir> --json      # machine-readable output, for scheduled jobs or monitoring
node tools/doctor.mjs <memory-dir> [--json]       # equivalent from the repository
```

`<memory-dir>` is the memory directory itself, the level containing `self-experience.jsonl`, usually `<data-root>/plugin-data/biomimetic-memory`. `then-later doctor` requires a memory directory or a data root. The first line and the JSON field `dir` show which directory was checked. The repository script also accepts `THEN_LATER_DATA_DIR` and otherwise defaults to the current directory. To test capabilities without targeting a directory, use `then-later selftest --data <data-root>`. `--lang en` or `THEN_LATER_LANG=en` gives the readable report in English. Without either, the system locale decides. With `--json`, check `ok` and `checks[].ok` programmatically. Check names and details in the JSON are still in Chinese.

The invalid-row check also checks [invalid UTF-8 bytes](storage-files.md) and validates the audit hash chain. If a chained row was changed or the chain no longer connects, it reports the first failing position.

`doctor` runs eight checks: data directory, file presence, row count, invalid rows, seal consistency, identity and upgrade diagnostics, migration state, and file classification. Seal consistency checks seal events against full experience identities, including withdrawn records, records in tombstones, and actions on reused old ids; it reports an unseal without a prior seal only when it can determine that. Identity and upgrade diagnostics report counts only: invalid experience rows, invalid tombstones, and retired experiences that returned after withdrawal. Exit codes: `0` all checks pass, `1` at least one check fails, `2` usage error. Read failures such as permissions, a directory where a file is expected, or a missing mount count as failures; they are not silently treated as clean.

Event files (`later`, `seal`, `recall`, `unfinished`, `link`, `chapter`, and `fact` `-events.jsonl` files) are created on demand. If no event of any kind has occurred, the directory may contain only `self-experience.jsonl`.

- A missing event file passes the check. `doctor` assumes that event has never occurred and reports the file as not yet present.
- If the main file is missing or empty but an event points to an experience that was not withdrawn, data is missing and `doctor` exits `1`.
- A directory with no files is treated as a new directory and passes.

File classification puts each file into memory, records, settings, or runtime temporary files, and lists its size. Unrecognized files are listed separately; they do not fail the check and are not touched. See [files in the data directory](storage-files.md) for what losing each category means.

`doctor` does not change JSONL or data contents, so it can run on a schedule. If the directory contains `memory.sqlite`, opening and closing SQLite may create `-shm`, recover a rollback journal, or merge `-wal` into the main file. Content stays the same, but size and modification time may change. See [whether a health check changes files](storage-files.md#does-the-health-check-change-files).

### Backup and restore drill

Stop every process writing to the directory (MCP, HTTP, and host processes; with the `sqlite` backend, close open database connections too), then run:

```sh
npx -y then-later backup --data <data-root> --out <backup-dir> [--keep 7]
npx -y then-later restore-check --from <backup-package-dir> [--data <original-data-root>]
npx -y then-later resign-storage <memory-dir> [--write]   # only useful with the sqlite backend
```

- `backup` packages the entire memory directory with a manifest and SHA-256, then checks the package. `<data-root>` is the directory containing `plugin-data/`; the backup directory must be outside it. `--keep N` (1–365, default 7) normally keeps the most recent N packages, including the one just made. It only removes directories whose names exactly match `memory-backup-<timestamp>` and whose complete package validates with no files outside the manifest. A manually named directory matching that pattern can also be rotated, so do not keep personal archives there. `--keep 0` deletes nothing, so disk use keeps growing. With `--keep 0`, older packages are listed under `kept` by name alone, without validation. Check one with `restore-check --from <backup-package-dir>`.
- If there are no experiences but an event points to one that was not withdrawn (a failed `doctor` check), `backup` still creates a package and adds a `warning`; it does **not remove any old package in that run**, since the last copy with experiences may be among them. `restore-check` reports that the package cannot be read after restore and exits `1`. If a host wrote new experiences after losing the main file, later health checks and restore drills cannot identify the earlier loss. Rotation also checks experiences, seals, withdrawals and events. It checks notes to tomorrow, diaries, fact cards and action logs as whole files. See the [backup rules](storage-files.md). After packaging, it scans rows for pre-existing damage and a final partial line. If it finds either, it warns and skips rotation for that run. Rotation resumes once the damage is fixed. Run health checks regularly and investigate a sudden drop in experience count.
- If a file changes or disappears while being copied, `backup` restarts the whole copy. It tries three times, then exits with an error if files keep changing. This is best-effort detection, not a lock, so stop writers first. `memory.sqlite` is normally captured as one consistent file with `VACUUM INTO`. The backup skips library locks and temporary files, including the rebuildable `meaning-vectors.v1.jsonl` cache. It skips your files with those names too. A user-owned `manifest.json` is copied as-is; the package manifest is named `whale-memory-export.json`. See [files in the data directory](storage-files.md#backing-up).
- `restore-check` uses a temporary directory containing original text. On Ctrl+C, SIGTERM, or Windows Ctrl+Break, it tries to remove that directory before exiting. On SIGHUP, such as a closed terminal or disconnected SSH session, it also tries cleanup. Forced termination or power loss can leave text behind. Temporary copies from restore checks and re-signing are eligible for cleanup on the next `restore-check` or `resign-storage` run after the directory and every file and subdirectory in it have been unchanged for 24 hours.
- `restore-check` validates the whole package, including its manifest; scans rows for damaged bytes that existed before packaging and identifies the file and line; imports into a temporary directory; reads JSONL; and checks event files for invalid rows. Damage already present in the source is reported as a warning, not as damage introduced by the backup. If `memory.sqlite` is present, it also reads it strictly through the `sqlite` backend. With `--data`, it compares original and restored records row by row, including database records and events in order when present. Rows removed during import because of tombstones are listed under `expected` and are not treated as differences. If the database cannot be checked before import, the import fails and the command exits `1`. It can exit `2` with “recoverable, but needs attention” for a changed manifest when listed files are sound, a partial final line, a database/JSONL mismatch found after import, a database without a `sources` table, damage already present in the original directory, damaged audit or settings files, or a database unreadable in the original and copied byte-for-byte into the backup. If database and JSONL differ, do not migrate immediately: restore first, then use `resign-storage`; if it refuses, save another database copy and inspect database-only writes. The report includes the package path, verdict and check details. Comparisons show ids, field names and counts without printing experience text. It does not change original data contents; opening SQLite may merge `-wal` on close. See [files in the data directory](storage-files.md#backing-up).
- `resign-storage` re-signs `memory.sqlite` after moving a directory or restoring a backup. If content is unchanged but file identity changed, reading the database reports `STORAGE_STALE`. It compares database and JSONL rows; if they match, `--write` re-signs without re-migration and does not change experiences or events. A mismatch is rejected with exit `1`. Without `--write`, it only checks and creates no extra file. A backup package path is rejected with exit `1` without changing the package; run `import` into a new directory first, then re-sign that directory. Usage errors exit `2` and do nothing. See [moving a directory](storage-files.md#moving).

See the [repository README](../../README.en.md) for installation and other command usage.

## Limits

- Benchmark data is generated fictional data. Its length, language mix (mostly Chinese), and event density are meant to resemble a real distribution, but it is not real conversation. Measure again when your directory first reaches 100,000 records.
- Measurements came from one Windows machine with Node 24; they are not cross-platform. The growth curve was measured through 200,000 records; higher counts are extrapolations. The curve covers only the file backend.
- The `page` index cache uses `dev:ino:size:mtimeNs:ctimeNs` for both experiences and tombstones. A rewrite that leaves the entire key unchanged can go undetected.
- A full disk was not tested directly. A path replaced by a directory and an unreadable directory were used to simulate write and read failures.
- In the early benchmark, `iterate` took about twice as long as `loadAll`. The first `page` call took about half a second at 100,000 records, including index construction. Each page scans the index, so reading all pages at a fixed page size can take quadratic time.

## Related tests

```sh
node --test tests/scale-read.test.mjs        # the three read paths return the same rows
node --test tests/jsonl-fuzz.test.mjs        # all three fail closed on random invalid data
node --test tests/crash-recovery.test.mjs    # process-kill drill (skips without node:sqlite)
node --test tests/concurrent-write.test.mjs  # concurrent writes from multiple processes
```

Development notes, measurements, and drill findings are in the [report](../reports/scale-zh.md).
