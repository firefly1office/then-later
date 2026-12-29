# Nightly review (`nightly-consolidate`)

English (this page) · [中文](../nightly-consolidate-zh.md)

Run this tool to review the day's records against their original wording. It suggests where a later note quotes a source incorrectly, which later notes could be grouped, and which experiences may concern the same topic. It makes suggestions only; it does not change memory.

## When to use it

- Review whether later notes quote their source correctly.
- Find later notes or experiences that may be grouped together.

**Off by default.** This is a command-line tool with no scheduler or hook. Nothing happens unless you run it. It defaults to a dry run and writes no files.

## Run it

`<memory-dir>` is the memory directory itself, at the level containing `self-experience.jsonl`. Run these commands from the repository root:

```bash
node tools/nightly-consolidate.mjs <memory-dir>            # dry run: print suggestions only
node tools/nightly-consolidate.mjs <memory-dir> --write    # append suggestions to consolidate-events.jsonl
node tools/nightly-consolidate.mjs <memory-dir> --undo     # undo the last suggestion
node tools/nightly-consolidate.mjs <memory-dir> --undo --id cons_xxx   # undo a specific suggestion
node tools/nightly-consolidate.mjs <memory-dir> --json     # machine-readable output
```

| Option | Meaning |
| --- | --- |
| `--write` | Append suggestion events. Re-running on the same data does not write duplicates. A suggestion that was undone is not written again. |
| `--undo` | Append an undo event. This writes by itself; do not add `--write`. Repeating an undo is a no-op. |
| `--id <cons_xxx>` | Use with `--undo` to select a suggestion ID. If omitted, the last suggestion is undone. |
| `--json` | Print machine-readable output. Dry-run JSON has `counts` and `suggestions`; `--write` also includes top-level `written`. |

`--write` and `--undo` cannot be used together. CLI text output is fixed in Chinese; there is no option or environment variable to switch it to English. Exit codes: `0` success; `1` the memory directory cannot be read or contains a bad line; `2` invalid usage.

This is the output from running the command with English sample records. The temporary path is replaced with a placeholder. In the Chinese diff, `-` shows the evidence, `+` the suggestion and `理由` the reason. Here one of two quotes is missing from the source. The tool suggests correcting that quote and combining the two later notes.

```text
夜间整理（dry-run：只看不写）：<temporary memory dir>

读到的：经历 1 条（跳过封存 0 条）；后记 2 条；引文核对 2 处

建议 2 条：

[1] quote-not-in-source  cons_783bbeea8641  ids=exp_a
    - 后记里的「the ship is already ashore」在原话里找不到；这条的原话是：「He read the first half of the lighthouse story by the window. The tide will return.」
    + 建议：重写这条后记，按原话改；原话里没有的就别引
    理由：后记（2026-11-17）引了这段，但 then.text / then.quote.text 里没有

[2] merge-later  cons_8b1b3488fb94  ids=exp_a
    - 2026-11-17「He said 「the ship is already ashore」, but that differs from the source.」
    - 2026-11-18「He said 「the tide will return」, I wrote it down.」
    + 建议：把这一条的 2 条后记归并成一条：2026-11-17「He said 「the ship is already ashore」, but that differs from the source.」；2026-11-18「He said 「the tide will return」, I wrote it down.」
    理由：同一经历有 2 条后记（2026-11-17、2026-11-18），建议按时间顺序归并成一条

dry-run 结束：没有写任何文件。要落盘加 --write（只追加 consolidate-events.jsonl）。
```


## Suggestion types

| Type | When it is suggested |
| --- | --- |
| `quote-not-in-source` | A later note quotes text in paired quotation marks that is absent from the experience's original text (`then.text` and `then.quote.text`). |
| `quote-not-in-quote` | The character quotes something in `then.text` that is missing from the passage they read (`then.quote.text`). This check runs only if that passage is present. |
| `merge-later` | One experience has at least two later notes; the tool suggests grouping them in time order. |
| `merge-topic` | At least two experiences may concern the same topic. |

Suggestions are not conclusions. The tool does not edit records, delete later notes, or merge experience text. Review the diff before acting on one.

### Matching rules

**Quote checks:** The tool recognizes paired `「」`, `『』`, `“”`, and straight `"..."` quotation marks. Unquoted narration is not treated as a quote. It skips spans containing a newline or more than 120 UTF-16 code units before normalization. It lowercases the text, removes whitespace, punctuation and symbols, then checks for a substring. It skips quotes shorter than 2 UTF-16 code units after normalization. For `quote-not-in-quote`, check `then.text` against `then.quote.text` only. The CLI's `+` line mistakenly tells you to rewrite a later note.

**Multiple later notes for one experience:** Two or more later notes for one experience (including both inline `later` entries and `later-events.jsonl` events) produce one `merge-later` suggestion. The summary lists dates and wording in time order and joins the proposed combined text with `；`.

**Same-topic experiences:** Each experience is compared with the first experience in each group that still has room. It joins the first group that matches either condition.

1. Explicit reference: one experience's `then.refs` includes the other's ID.
2. Keyword overlap: using two-character groups / whole-word matching after stop words and filler words are removed, at least 3 words overlap and the overlap is at least 60% of the shorter record's terms.

Only eligible experiences count toward these limits. Sealed experiences and those pending withdrawal are excluded. A term present in at least half of the experiences is ignored (disabled when there are fewer than 5 experiences); a group has at most 8 experiences; and topic grouping is skipped above 2,000 experiences. The tool reports when it skips grouping.

### Excerpts in summaries

A `summary` replaces line breaks with spaces and trims outer whitespace before checking what fits. A summary is limited to 2,000 Unicode code points. If necessary, it is shortened only between sentences, keeps the last sentence, and marks omissions with `略 N 字` (N characters omitted). Merge lists mark shortened entries with `摘录` (excerpt). If the last sentence and omission marker cannot fit, the summary gives the entire passage's code-point count without quoting part of it. If even one short line for each later note would exceed the limit, the earliest notes are omitted and counted. A source shorter than the length notice is always copied in full. If the tool cannot identify a safe sentence boundary (for example, an ellipsis, an unmatched quote, text immediately after a quote, or an abbreviation), it does not cut there. The `-` lines and `--json` `detail` contain the full text.

## Files and event fields

The tool writes only `consolidate-events.jsonl`, one JSON event per line, and only when there is something to append:

| Field | Meaning |
| --- | --- |
| `v` | Always `1` |
| `type` | `quote-not-in-source` / `quote-not-in-quote` / `merge-later` / `merge-topic` / `undo` |
| `id` | `cons_` plus 12 hexadecimal digits. The same input data produces the same suggestion ID. |
| `ids` | IDs of the experiences involved. For `undo`, both `id` and the sole entry in `ids` are the target suggestion ID. |
| `at` | Write time (ISO 8601) |
| `day` | Local calendar date when written |
| `summary` | Human-readable suggestion, max 2,000 Unicode code points |
| `reason` | Why it was suggested, max 300 Unicode code points |

Adding a later note changes the `merge-later` ID. Editing text alone leaves a `merge-topic` ID unchanged if the experience IDs and their order stay the same. Old suggestions do not expire. While an ID remains in the log, `--write` skips it even after undo.

Planning does not hold the library-wide write lock, so normal writes can continue while suggestions are computed. Before appending, the tool takes the lock and checks again. If an experience was withdrawn or sealed in the meantime, suggestions involving it are not written; `--write --json` reports the number of new suggestions skipped for this reason in `counts.changed`. The tool checks that the file ends with a newline and appends without rewriting it. It does not create an empty file when there are no suggestions.

`self-experience.jsonl` and the six existing event files are not changed. `unsaid-events.jsonl` and `imagined-events.jsonl` are not read.

## Undo

`--undo` appends an event with `type: "undo"` and the target suggestion ID. It does not delete or change the original suggestion. Undo can work even if an experience file has bad lines because it reads only the consolidation event log.

To clear the local suggestion log, delete `consolidate-events.jsonl`. This also discards undo history. Recall ignores this file. The health check reads it to detect malformed rows.

## Privacy

- Sealed experiences are skipped entirely; their text, later notes, and IDs are not included in suggestions.
- The tool does not read the unsaid or imagined drawers.
- It does not call a model or access the network. It has no third-party dependencies. Matching uses deterministic string comparisons and keyword overlap.
- When `eraseExperience` withdraws an experience, suggestions involving it are removed. Bad lines that cannot be tied to an ID are removed too. Restore also removes them, whether the backup predates or follows withdrawal. Sealing does not change an already written suggestion; one written before sealing remains in the event file.
- Suggestions copy **plain text** from later notes and experiences into `summary`. Protect `consolidate-events.jsonl` like the memory directory.

## Errors

- A dry run or `--write` exits with code 1 without writing if the experience, later-note or consolidation event file has a bad line. Of these files, `--undo` checks only the consolidation log. The bad file is left unchanged. If the consolidation event file is bad, the health check reports it; because it is derived data, you can delete it and run the tool again.
- A missing or unreadable memory directory causes exit code 1 and is not created for you. An empty directory returns 0 for a dry run or `--write`. `--undo` returns 1 if there is no suggestion or the requested ID is missing.

## Limits

- **Suggestions do not take effect automatically.** Neither recall nor health checks apply the suggestions. Erasure removes by `ids`, not by the suggestion text. Decide what to do after reviewing it.
- **Scheduling is your responsibility.** Use a system scheduler or cron if you want a nightly run; handle alerts and repeat-run cost yourself.
- **Keyword matching is heuristic.** The 3-term / 60% threshold and background-word filter have no labeled dataset or measured accuracy. Synonyms and paraphrases may not match.
- **Quote checking only covers paired quotation marks.** It skips indirect speech without quotes. A changed number inside a quote can cause a mismatch, but the tool does not verify numbers or facts.
- **Topic grouping has a size limit.** It is skipped above 2,000 experiences. Pairwise comparison is O(n²) and has no index.
- **There is no summary feature.** `summary` is suggestion text, not a summary of the day's memory.
- **There is no UI.** The diff is printed in the terminal and is not part of the [admin page](admin.md).
- **Concurrency:** Multiple simultaneous `--write` processes have not been specifically tested; run one at a time.

See the [development report](../reports/nightly-consolidate-zh.md) for validation notes.
