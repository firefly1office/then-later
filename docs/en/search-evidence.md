# After a match, see what it rests on

English (this page) · [中文](../search-evidence-zh.md)

Experimental and off by default. The parameters and results may still change, so pin the version if you use it. To see what it does, without a model or a network:

```sh
node examples/search-evidence/demo.mjs
```

The example stores three fictional notices (in Chinese): the rehearsal meets at Xingqiao, then the place moves to Tongyuan, then that is withdrawn with nothing new decided. Asked "where do we meet" at each of the three moments, it answers Xingqiao, Tongyuan, and not decided.

**If you only want the lines around a match, you do not need this.** Within one source and conversation key, give each line the same `then.state.episode` (1–200 characters after trimming). Assistant lines supply context but do not count as matches. The budget limits how much context comes back for selected conversations.

## Bring back the passages it cites

A record may only say "follow item two of the original order", which means little on its own. If it was stored with `refs` naming the record it relies on, a search can return the cited text and its later notes as well.

Run the next three examples separately. Start each with this setup in a fresh example directory. Allowing every record is appropriate only in this private example store.

```js
import { selfExperience as memory, searchMemory, evidencePolicy } from 'then-later'
const dir = './rehearsal'
const allows = () => true
const first = memory.addExperience(dir, { text: 'The sixth rehearsal meets at Xingqiao.' })
const second = memory.addExperience(dir, { text: 'Songbai performance, Saturday. The sixth rehearsal now meets at Tongyuan.', refs: [first.id] })
```

```js
const result = searchMemory(dir, 'Songbai performance', {
  allows, lang: 'en', limit: 2, maxChars: 2000, basisChars: 2000
})
```

`basisChars` is a separate allowance of 128 to 8000 characters and does not use up `maxChars`. As before, the host decides through `allows` which records may be seen.

With MCP, start the server with `--search-extensions true`; only then does `memory_search` accept `basisChars`, and together with `maxChars` it may not exceed 64000. The `compact` profile and the local HTTP service do not have this parameter.

The result gains a `basis` only for direct references from records in the main results. Extra records in `after` do not trigger it.

| Field | Meaning |
|---|---|
| `delivery: 'complete'` | Every directly cited passage fits |
| `delivery: 'partial'` | Not everything fits, so `basis` supplies no passages. The main results still stand. `reason` says why: `budget`, raise `basisChars`; `anchor`, the matching record was itself cut short or was said by the assistant; `unavailable`, a cited record cannot be seen now. `newer: true` is added when a cited record has gained notes since |
| `edges` | Which record cites which: `from` cites `to`. `newerNotes` counts the notes added to the cited record after the citation was written |
| `sources` | The cited passages. One that is already in the main text is only marked `inText: true` |

It follows written references one step. It does not link records because they look alike, and it does not follow the references of a reference. **A complete basis does not mean the matter is confirmed.** Passages and notes are source material only.

## Which answer holds now

When something changed several times, a search may find several versions but does not decide which one counts. If your program knows which record is a confirmation and which one replaced which, it can say so, and the library works out the current value.

```js
const slot = { scope: 'club', subject: 'sixth rehearsal', slot: 'meeting place' }
const events = [
  { ...slot, id: 'A', kind: 'confirm', source: first.id, at: first.at, value: 'Xingqiao' },
  { ...slot, id: 'B', kind: 'confirm', source: second.id, at: second.at,
    value: 'Tongyuan', supersedes: ['A'] }
]
const result = searchMemory(dir, 'where does the sixth rehearsal meet', {
  allows, lang: 'en', limit: 1, maxChars: 2000, asOf: second.at,
  current: { ...slot, coverage: 'complete', events, maxChars: 4000 }
})
result.current // { status: 'known', value: 'Tongyuan', evidence: [...], sources: [...] }
```

`status` is one of three: `known`, a single value; `conflict`, confirmations disagree or a value is both confirmed and denied and all of them are listed; `unknown`, it cannot be settled, with a `reason`.

**Your program is responsible for these annotations. Do not pass model output straight in.** The library checks that the value appears in the record; it cannot check that you labelled the record correctly. If a suggestion is marked as a confirmation, the answer will be wrong. If a correction may be missing, or some records cannot be seen this time, set `coverage` to `'partial'` and the library answers `unknown` instead of forcing a value.

Writing the annotations:

- `kind` is `confirm`, `deny` (rules out a value), `proposal` (only a suggestion) or `withdraw` (cancels the annotation named in `target`). Omit `value`, `supersedes` and `validUntil` on withdrawals. Withdrawals and replacements can only target confirmations or denials known by that time.
- `supersedes` lists what this one replaces. A replaced value never comes back by itself, even if the newer one expires or is withdrawn. To restore it, add another confirmation.
- `source` is the record id. Except for withdrawals, `value` must occur verbatim in searchable text already written by the annotation time. A quote attribution alone does not count.
- Supply `asOf` as a full timestamp with a time zone. `current` requires `scope`, `subject`, `slot`, `coverage`, `events` and its own `maxChars` (128–8000). At least one source for the decision must appear in full in the main results. Assistant lines and records in `after` do not qualify. Without a qualifying source the result is `unknown`.
- `at` is when it became known. `validFrom` and `validUntil` optionally say from when and when it stops applying. All times need a time zone.
- A target that does not exist, or annotations that replace each other in a circle, make the whole answer `unknown`.
- If the records carry a conversation key, put the same `chatKey` in `current`. Without it, only records that have no key are used. Invisible sources are skipped. The library does not automatically switch `coverage` to `partial`.

Set `current.validAt` (defaults to `asOf`) to ask about a past or future moment. To work out the value without searching, call `evidencePolicy.resolveSlot(events, { ...slot, coverage, knownAt, validAt })`; it reads no files and checks no permissions.

**It only suits things with one answer at a time**, such as a meeting place, a person in charge or a date. Do not use it for feelings, preferences or what each person thinks. This part is available from the library only, not through MCP.

## When the same thing was written down many times

If every time an old event comes to mind it is written down again, the top matches all become that one event, and a later correction no longer makes the list. If those entries used `refs` to say which record they grew out of, `limit` can count sources instead of records.

```js
const result = searchMemory(dir, 'where is the rehearsal', { allows, lang: 'en', limit: 3, limitByOrigin: true })
```

- A record that cites exactly one other record belongs to the same source as that record, all the way back, even through something the assistant said. A record that cites two or more, and a whole conversation marked with `episode`, each count as their own source. A record that cites one line of a conversation goes with that line, not with the whole conversation.
- Records from one source get the same `rank` and take one place together. The places they free go to other sources.
- **As long as the characters allow, everything that made the list before is still there. That does not mean every repeat comes back.** The library cannot tell a repeat from a correction, so it does not drop any for you. Each source also brings its most recent matching record. More groups than `limit` may come back; `rank` never exceeds `limit`.
- When characters run short, groups go in by rank: each source first gets its best match and its most recent one, other repeats come last, and whatever does not fit is skipped. Something that used to fit may then be left out, and `rank` may skip numbers.
- The few entries attached to each group are picked again under the new ranks, so they may differ from what you get with the option off.

What it does not help with: repeats written without `refs` (the library does not guess); a correction that itself cites the original, which counts as the same source and is brought in only when it is that source's best match or its most recent one; and programs that use `refs` to chain a conversation line by line, where the whole chain counts as one source. **It only changes what makes the list, not which record is right.** To work out what holds now, use `current` above. This part is available from the library only, not through MCP.

## Also worth knowing

- Without these options, results are the same as before.
- With `basisChars` or `current`, the library reads more strictly: damaged bytes, a damaged note or a note without a full time raise an error instead of passing as complete. If the library changes during the read, it reads once more; if it is still changing, it reports `SEARCH_STORE_BUSY`.
- After migration, `memory_search` supports these options. It checks the JSONL originals and searches by wording. The response sets `vectors.reason` to `sqlite`.
