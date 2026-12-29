# Local admin page

English (this page) · [中文](../admin-zh.md)

See how many experiences a library holds, what was withdrawn, what the audit log says and which experiences were recalled recently. Export a read-only HTML file or run a page on this machine. **The live page also lets you withdraw an experience.**

The tool runs only when you start it. It has no scheduled tasks or hooks.

## When to use it

- Check a memory directory without reading the JSONL yourself.
- Check a withdrawal. The first successful withdrawal adds one tombstone and one audit row.
- Withdraw an experience by hand, with confirmation.

For counts and lists alone, the static file is enough.

## Run it

Run these commands from the repository root. Replace `<memory-dir>` with an existing memory directory, the one containing `self-experience.jsonl`. It is usually `<data-root>/plugin-data/biomimetic-memory`. Choose either `--export` or `--serve`. Brackets mark optional arguments.

```bash
# Open the self-contained file offline.
node tools/admin.mjs <memory-dir> --export out.html --lang en [--limit=N]

# Listen on 127.0.0.1 and print the address.
node tools/admin.mjs <memory-dir> --serve --lang en [--port=N] [--limit=N]

# Print usage without opening a port.
node tools/admin.mjs --lang en
```

`--lang en` puts the page, usage text and messages in English. You can also set `THEN_LATER_LANG=en`. Without either, the system locale decides. Starting the live page prints its address. Your port may differ.

```text
Memory manager (local only): http://127.0.0.1:61305/
Viewing changes nothing. Withdrawing an experience leaves a tombstone and an audit entry. Press Ctrl+C to stop.
```

Open the address in a browser. Press Ctrl+C to stop the server.

| Option | What it does |
| --- | --- |
| `--export <out.html>` | Write a static page. The output directory must exist. Choose a file outside the memory directory with no link to a library file. An existing output file will be replaced. |
| `--serve` | Start the local page. |
| `--limit=N` | Show at most N rows per list. An integer from 1 to 200, default 20. |
| `--lang en\|zh` | Page and message language. Stored text, reasons and notes stay as written. |
| `--port=N` | An integer from 0 to 65535. Only affects `--serve`. The default, `0`, lets the system pick a port. The printed address uses the actual port. |

Exit code 0 means success. Omitting the directory argument or the mode also prints usage and exits 0. A read, export or startup failure exits 1. Invalid arguments exit 2.

## Read the page

The four counts cover the whole file view, even when you limit the lists.

| Count | What it includes |
| --- | --- |
| Experiences | Total, unsealed and sealed in the full `loadAll` view. This includes rows left by an interrupted withdrawal. Both seal events and older inline seal flags count. A record missing its text causes an error. |
| Withdrawals | Nonblank rows in `tombstones.jsonl`. Repeated ids count separately. |
| Audit log | Nonblank rows in `audit.jsonl`, with a separate count for the `erase` action. |
| Recall events | Nonblank rows in `recall-events.jsonl`. |

Each list shows its last `--limit` rows in reverse order. The page does not sort by timestamp.

- **Experiences** show id, day, kind and seal status. The text stays out of the page.
- **Tombstones** show id, time, reason and actor.
- **Audit** shows time, actor, action, ids and note.
- **Recent recalls** show time and experience id. The query stays out of the list.

## Withdraw one experience

In the live page, find **Withdraw an experience**. Enter the current experience ID, a reason and the actor. All three are required. The form allows 500 UTF-16 code units for the reason and 120 for the actor, which defaults to `owner`. It suggests recent unsealed experiences. You can also type the current id of a sealed experience.

**Withdrawal is irreversible.** The page calls [`eraseExperience`](erase-audit.md). It removes the experience and its later notes, recalls, unfinished events, links, fact keys, nightly review suggestions and vectors. Seal events stay. The first withdrawal writes a tombstone and an audit row. The preflight check refuses a legacy id alone, an experience with a weak legacy id or any other ownership it cannot establish.

The form returns JSON. Check `id`, `alreadyGone` and `tombstone` even on success. For example, this request found neither the record nor a matching tombstone.

```json
{"ok":true,"id":"fake","alreadyGone":true,"tombstone":false}
```

Look for `leftoverCopies`, `hardLinked` and `storeResidue`. If withdrawal throws, the response contains `ok: false` and an `error` message. HTTP status is 409 for codes containing `CORRUPT` and 400 for other withdrawal errors. Check the tombstone and audit log before retrying. Deletion may already have finished.

Three checks help prevent accidental submissions and blind submissions from other sites.

1. With JavaScript enabled, the browser asks you to confirm.
2. The server accepts `application/x-www-form-urlencoded` forms only. Other formats get 415. A missing or incorrect `confirm=true` gets 400 and leaves the library alone.
3. Each server start generates a random token embedded in the live form. A missing or incorrect token gets 403.

Static HTML has no working submission form. Use `--serve` or call `eraseExperience` in code.

## Privacy

- Even for a sealed experience, the page shows its id, day, kind and sealed status. It leaves out the text.
- The tool never reads or displays the drawer of things left unsaid (`unsaid`).
- The recall list gives only ids and times.
- The page HTML-escapes dynamic text.
- Both versions show the absolute path to the memory directory, the withdrawal reasons and the audit notes. These free-text fields may contain sensitive information. Keep the export private if they do.

## What can change

- The server handles `GET /`, `GET /health` and `POST /erase`. Other paths or methods get 404 or 405. It serves no static files and never uses a request path to look up a file.
- Each `GET /` reads the library again. `GET /health` just returns `{"ok":true}` without checking the data. Neither writes to the library.
- The server binds only to `127.0.0.1`. Other machines on the LAN cannot connect directly.
- Invalid experience, seal, tombstone, audit or recall rows stop rendering. Export exits 1 without creating or overwriting the file. The live home page returns 500. The page does not verify the audit chain or check every file. For example, it can still render with a bad later note.

## Limits

- There is no login. The only safeguards are the loopback address, confirmation and the startup token. Other processes on this machine can access the files directly if they have permission.
- Each home page request loads the whole library into memory. A large library can be slow to refresh. See [Scale and health checks](scale.md).
- The page reads JSONL even when `memory.sqlite` exists. Withdrawal also checks and processes SQLite.
- There is no pagination, search, time filter, undo or star map.

See the [development report](../reports/admin-zh.md) (in Chinese) for the original checks.
