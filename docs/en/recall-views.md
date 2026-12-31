# Inspecting recall and fitting evidence into context

For [layered recall and active memory](layered-recall.md), use `memory-layers` to inspect records offline. `recall-dual` sends the query and candidate text to a local model. The MCP tools `memory_recall_dual` and `memory_attention` require the full profile, `--owner true` and `THEN_LATER_LOCAL_RECALL_PORT`.

Run `then-later recall --query "lighthouse" --explain true` to see visible record counts, rejection reasons and near misses. Hybrid and verified hits come from the original ranker. Their near misses describe literal overlap. The CLI and library expose the trace.

With MCP `memory_recall` or library `surface`, set `excerptChars` (at least 80) to excerpt long originals and quotations. A match in a later note can leave the original without a matching window. In that case you see its opening. The default is the full text. Excerpts retain the time, original thought and later notes. Read the full record by id.

Pass hits and `{ query, budgetChars, excerptChars, lang: 'en' }` to `renderHitsForContext`. The budget includes headers and separators and uses JavaScript string length. Entries whose minimum view cannot fit appear in `omitted`. Give `surface` recent messages as `history` to skip an original already quoted in full in the conversation (`in-history`).

Set `candidates: true` on `memory_recall` when checking a possibly mistaken premise or missing detail. Normal hits stay in `items`. Entries in `candidates` carry matching terms, evidence windows and an `unconfirmed` flag. Automatic injection uses only normal hits. Check each unconfirmed candidate with `memory_read` before using it. Shared wording can also occur for events that never happened, so candidates are off by default. Library callers can use `recallWithCandidates` and `explainRecall` with normal recall options, including `asOf`. Both are read-only.

## One person's memories

`memory_recall`, `memory_read` and `memory_search` accept `who`, a list of names spelled as when written. They return experiences all of those people were part of. Being there does not mean they are the one speaking, and the text or a quotation in it may mention others. To read everyone's, leave `who` out; an empty string or an empty list counts as leaving it out. A blank name, such as a space, is an error, on its own or inside a list.

- `memory_recall` takes two or three keywords, such as `Zhou moving`. If fewer than `limit` entries meet the match, your most recent times with them fill in, marked `latest`, unless you asked for `candidates` and there are some. `matched` is how many of the returned `items` met the match, not how many there are in all. Entries that fill in, candidates and `lastMention` (below) are not counted, and `matched` is omitted when you give no query or set `limit` to 0. Results run in the order things happened, newest last.
- `memory_read` needs no keywords. It returns the last entries with them, in the order they were written.
- `memory_search` returns the original wording and times, grouped by conversation.

If your program records something that happened earlier and sets `state.at`, the two orders differ. `day` is the day it was written. `happened` is the day it happened, and is included only when the two are different.

The store cannot tell that someone changed their mind. Whether the change comes up later depends on how it was written:

- Add a note to the earlier entry with `memory_revise`. This is the most reliable way: whenever that entry is recalled, its latest note is shown in full. Older notes may not be, and the card says how many were left out. `memory_read` has all of them in `later`.
- Or write a new entry, put the id of the earlier one in `refs`, and start with what changed. When `memory_recall` returns the earlier entry, or you give its id to `memory_read`, the card will often show the first 24 characters of the new one. It has three limits. If more than three entries cite the earlier one, only the last three written are shown. Notes added to the new entry do not come with it. `memory_read` without an `id` does not show citing entries. `memory_search` may show them, but only in Chinese output.
- If neither was done, `memory_recall` looks through everything with that person for the last entry that still shares a word with your query. When it is not in `items`, it comes back as `lastMention`. It is not necessarily a change of mind. Names do not count. For Chinese, sharing a word means two characters in a row, or a single character typed on its own. Notes added later count too, and the card shows the note that shares the word. An entry already among the candidates is not repeated, unless what shares the word is a note. If the query has nothing left to compare once names are set aside, such as `Zhou` or `Zhou today`, there is no `lastMention`.
- A change put in entirely different words is not found this way. Use `memory_read` to see what they said most recently.
- `memory_search` has no `lastMention`. When more earlier entries match than `limit` allows, the change may not make it into the results.

## Fact sources

Set `provenance` on each card passed to `factStore.saveFacts`. From strongest to weakest the values are `user-confirmed`, `tool-observation`, `self-report` (also the default), `reported`, `bot-inference`, and `roleplay`. Merges keep the stronger source. Use `includeInferred: true` with `relevantFacts` to include inferred facts. Roleplay stays out. `renderFactsLine(facts, { lang: 'en' })` labels reports and inferences.

## Reading a date range

Use `--from` and `--to` with CLI `read`, or `from` and `to` with MCP `memory_read` and `selfExperience.readTimeline`. Each bound is an inclusive `YYYY-MM-DD` record day. You can combine either bound with `id`, `asOf`, and `limit`. Use `--as-of` on the CLI. The limit applies after filtering. Default reads omit sealed counts. A full library view without `id` includes `sealedHidden` for the whole snapshot before date filtering.

## Group statements

Set `groupToPrivate: 'owner-only'` on `conversationPrivacy.createAudience` to keep members’ statements inside their group. Supply `{ ownerStatement: true }` to `permits(source, dest, meta)` only for a verified owner statement. The default is `'all'`. The private-to-group restriction applies in both modes.

## Token cache

Repeated index builds reuse tokens for identical document text in process memory. Set `THEN_LATER_TOKEN_CACHE_MAX` to the maximum number of entries (default `20000`), or `0` to disable caching. Changes to the text produce a new key.
