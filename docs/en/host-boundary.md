# Host responsibilities

English (this page) · [中文](../host-boundary-zh.md)

The library handles data. The host decides who can use it, in which conversation and for what purpose. Report library failures as issues. Handle the host responsibilities in your integration.

See the [v1 contract §7-1](contract-v1.md#7-host-responsibilities), [Erase and audit](erase-audit.md) and [Storage backends](storage-backend.md).

## What the library handles

| Responsibility | Contract |
| --- | --- |
| **Immutability and append-only events.** A stored experience row stays as written. Revisions, seals and recall counts use separate events. | §1-1, §2.2-3 |
| **Validation and limits.** Adding an experience with blank text, an overlong field or more than eight distinct `feeling` entries throws before the record is written. A rejected revision returns `{ ok: false, code, error }`. | §3.1-2, §3.5-2, §4-1 |
| **Reversible sealing.** Sealing hides an experience from active recall and leaves the data in place. | §1-4, §3.4-4 |
| **Seal filtering in recall.** Since 0.43, the default view hides experiences that are sealed now, even in an as-of view. It gives no count of hidden seals. | §3.2-5, §2.3-4 |
| **Fail closed on corrupt data.** Default reads report corrupt experience rows or a corrupt seal log. | §3.2-3, §3.2-7, §4-3 |
| **As-of views.** An as-of view includes what had been written by the cutoff. The default view applies the current seal state. | §2.3-4 |
| **Erasure and tombstones.** Erasure refuses to proceed when it cannot establish which records or events belong to the experience. After validation it writes the tombstone before deleting the text and associated events due for removal. A deletion failure triggers a rollback attempt and the tombstone stays. Investigate `ERASE_ROLLBACK_FAILED` manually. | §1-2, §1-3 |
| **Migration.** Migration to SQLite leaves the original JSONL files intact. If validation finds a mismatch, the migration rolls back. | §2.1-3 |
| **Read-only export.** The contract requires export to leave data files untouched. A full archive export currently can recover an interrupted import. Opening SQLite can also trigger SQLite recovery. Export from a quiescent copy if the original directory must stay byte-for-byte intact. | §3.6-1 |

## What the host handles

| Responsibility | What you decide |
| --- | --- |
| **Authentication, rate limits and sessions** | Who can use the directory and how often each caller can use it. The library provides no service-level guarantees (§6-4). |
| **When and what to write** | Which parts of the conversation to keep and when to write them. |
| **Prompt assembly and size** | How many results to include, where they go and how to phrase them. |
| **Visibility** | Who can see which records in a one-to-one chat, group chat or public channel. The library has helpers such as `scope-key`. |
| **Backup schedules** | When to run `exportArchive` or `backup`, how many copies to keep and where to store them. |
| **Disk encryption and file permissions** | Control access to plaintext JSONL and SQLite (§6-3). |
| **Concurrency** | Serialize writes to a directory across processes. The library uses `.write.lock` for local writes on the same machine and directory. The contract makes no multi-writer guarantee (§6-2, §4-4). |
| **When and who may erase** | Decide when to call `eraseExperience` and supply the current `id`, `reason` and `actor`. The library does not withdraw experiences automatically. See [Erasure and audit](erase-audit.md). |
| **Audit at the call site** | Choose which reads and recalls to audit. Ordinary read calls do not add audit entries. See [Audit](erase-audit.md#audit-log). |
| **Historical backup copies** | Erasure acts on the current memory directory. You manage older copies (§6-1). |

## Rules for hosts

1. **Treat `id` as opaque** (§2.2-1). Store ids that the library returned. Parsing, inventing or reusing one can attach a reference to an unrelated entry.
2. **Keep `then` as written** (§2.2-3). Even a typo fix or redaction would change the original and break the as-of view. Write a new experience or append a later note.
3. **Never display results from reads using `allowCorrupt` or `allowSealCorrupt`** (§3.2-3). These options are for tasks such as backup, recovery and counting. Keep those results out of prompts.
4. **Use the contract surface** (§0.2-1). Fields outside the contract, `internals`, SQLite tables, lock filenames and `.memory.sqlite.migrating-*` files may change. Check the table in §0.1 and the API tiers in §0.2.

Back up before erasing. The host controls access to any copy it keeps. Check the erasure receipt for copies the library could not clear or verify. See [Erasure and audit](erase-audit.md).

## Where to look when something goes wrong

| Symptom | Start with | What to check |
| --- | --- | --- |
| Recall includes a sealed experience | Host | Since 0.43, recall filters current seals by default (§3.2-5). Check for `includeSealed: true`, the required `reason`, or display of results from a full view. |
| An as-of view includes something written after its cutoff | Library | The cutoff is part of the contract (§2.3-4). |
| The experience file or seal log has a bad line | Library to report, host to repair | Default reads report the error (§3.2-3, §3.2-7, §4-3). Save the damaged files and repair them in the host's workflow. |
| Concurrent writes to one directory lose a row | Host | The library serializes appends with `.write.lock` on the same machine and directory. The host coordinates writes from multiple machines or to shared storage (§6-2). |
| Reading `memory.sqlite` gives `STORAGE_STALE` | Host | JSONL is authoritative. A JSONL-only write or a failed SQLite write after a successful JSONL write may leave SQLite stale. A successful SQLite dual write keeps the two in sync. Copying or restoring a directory can also change its file version keys. Stop writes and run `then-later resign-storage <memory-dir>` to compare the data. If it matches, add `--write` to re-sign. If it refuses, save a separate copy of the database and compare its contents before deciding whether to migrate again. The file backend still checks seal history. See [Moving](storage-files.md#moving). |
| An old backup still contains a withdrawn experience | Host | Erasure leaves historical copies as they were (§6-1). |
| A tombstone or audit write fails during erasure | Library | `ERASE_TOMBSTONE_FAILED` means deletion did not start. `ERASE_AUDIT_FAILED` with `erased: true` means deletion committed and the tombstone was written, but the audit append failed. Check both return values and exceptions. |
| A shutdown or killed process leaves `.memory.sqlite.migrating-*` | Host | The next migration prints a notice. Inspect the file before deciding whether to remove it. |
| The SQLite backend reports `SQLITE_UNAVAILABLE` after switching Node versions | Host | Check the runtime's SQLite support. The library reports the error without falling back (§3.2-4). |
| A contract API is missing from the types | Library | The contract defines the supported surface (§0.1-1). CI runs `npm run types`. |

## In brief

- **Library:** Preserve the original experience, make sealing reversible, fail closed on corrupt experience or seal data, and write a tombstone before removing an experience.
- **Host:** Decide who is speaking, what to show, how much and to whom. Manage backups, encryption, concurrency and erasure requests.
- Keep ordinary reads free of audit writes, keep `then` as written, and treat ids and implementation details as opaque.

## Related guides

- [Connect a character to your host](integrate.md) and the CLI, MCP and Python examples in [`adapters/`](../../adapters/).
- [Limits](limits.md) and the [threat model](../archive/en/threat-model.md) cover the drawer of things left unsaid (`unsaid`). The library checks whether the supplied conversation key is one-to-one. The host checks whose conversation it is.
- These are technical responsibilities. Assess legal compliance separately. See the limits in [Erasure and audit](erase-audit.md) for the scope of the library's commitments.

## The imagined drawer (0.40 and later)

The imagined drawer (`imagined`, MCP tool `memory_imagined`) holds what a character hopes, fears or wonders about the future. Automatic recall and injection leave it out. Each file row and each item returned by the list operation carries `imagined: true`. The experience write API rejects content that still has this marker. If a host flattens the text into plain `text`, the library cannot identify where it came from.

To enable it in the full MCP profile, pass `--owner true --imagined true`. In read-only mode only `list` is available. The compact profile omits the tool. The local HTTP service exposes only the disabled version.

Before enabling it:

1. **Exclude the whole tool call.** Keep `memory_imagined` arguments, text and structured results, errors and replays out of transcript flattening, summaries, fact extraction, experience writing and automatic context assembly for the next turn. Either keep the exchange only for the current request and out of the transcript, or filter the entire exchange by tool name and call association before those stages. If you cannot do either, leave the tool disabled for that connection.
2. **Test both paths.** Use synthetic chats. In one, write to the drawer without opening it. In the other, open it. Check that downstream steps receive none of the imagined text in both cases.
3. **Verify the owner.** The library functions accept a one-to-one conversation key. The enabled MCP tool uses the owner key directly. `--owner true` is an operator setting. The host must check who is connected and expose the tool only in the owner's one-to-one conversation.
4. Keep drawer contents out of system prompts, waking blocks and other unprompted turns. Open the drawer only when asked, with no scheduled calls.
5. Keep drawer contents out of statistics, profiling and scoring. Avoid counting entries or tracking how long it has been since she last wrote.
6. Prefix each displayed entry with `(imagined)` or the word `imagined`. Prefix every line if the text is multiline, or escape its line breaks so the entry displays on one line. Keep the `imagined` marker on every row if you move the data to another store.

A full backup (`archive` / `export`) includes the drawer file byte for byte. `exportMemory` exports experiences without either drawer. Use `export` and `import` to move the whole library.
