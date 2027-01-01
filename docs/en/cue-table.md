# Cue tables (`cueTable`)

English (this page) · [中文](../cue-table-zh.md)

Before adding a memory to the model's context, you can check the user's message for words that might bring an experience to mind. A cue lookup returns matches and scores without retrieving the memory text.

Use it to add a hint of uncertainty when a memory seems familiar. In a large library you can also skip full recall for short messages with no matching cues. **Skipping recall can lose matches.**

**Off by default.** Omit `cueTable` from `injection.surface()` and the block stays unchanged.

## Try it

Build a table and pass it to `surface` with a private conversation key (`chatKey`) and the current message (`text`).

```js
import { cueTable, selfExperience, injection } from 'then-later'

const dir = './memory'
const userText = 'Do you remember the lighthouse keeper?'
const n = 1
const table = cueTable.buildCueTable(selfExperience.loadAll(dir))
const gate = cueTable.createCueGate()

const r = injection.surface(dir, {
  chatKey: 'local:owner',
  text: userText,
  lang: 'en',
  cueTable: table,
  cueGate: gate,
  turn: n
})
// If lookup ran, r.cue has { cover, bestId, hint, hintReason, hintKey }.
```

Rebuild the table after each `loadAll`. The builder itself is a pure function and reads no files. Keep the gate across turns in your host.

With an empty library, `r.block` is empty and `r.reason` is `'no-hit'`. With the question itself stored as a visible experience, the block started with this hint.

```text
(The item below was matched by a few words and may not be what the user means; ask a clarifying question if unsure.)
```

To check just the cues, use the same table.

```js
const look = cueTable.lookupCues(table, 'Do you remember the lighthouse keeper?')
// Empty library: { units: 2, cover: 0, bestId: '', hits: [] }
// Each hit has id, matched and cover.
```

The English question leaves two units, `lighthouse` and `keeper`. The question in the Chinese guide leaves four.

## How coverage works

- The table uses `contentUnits` from recall. It filters common words, takes whole English words of at least two letters and overlapping character pairs in Chinese, then removes duplicates within each experience or message.
- One table covers many experiences. Each needs an `id` and nonblank `then.text`. The builder skips sealed records and takes cues from `then.text`, `then.thought` and `then.quote.text`.
- By default, a term can occur in at most `max(1, ceil(N × 0.5))` of the `N` eligible records. A term in two of three records still qualifies. Rarer terms come first. Each record gets up to 8 cues (`CUE_PER_RECORD`).
- Each hit's `cover` is the fraction of **distinct message units** its cues match. Three matches out of four units give 0.75. The lookup returns the highest coverage as `cover` and the leading cue match as `bestId`. Recall decides which memory to show.
- By default a hint needs coverage of at least 0.6 (`CUE_HINT_COVER`), a memory to show and permission from the gate if you supplied one.
- `lookupCues` can still find an experience sealed after you built the table. `surface` removes matches that are no longer visible and recomputes `cover` and `bestId`.

## Options for `surface`

| Option | Default | Effect |
| --- | --- | --- |
| `cueTable` | `null` | Pass the result of `buildCueTable` to enable lookup. |
| `cueGate` | `null` | Pass the result of `createCueGate` to limit how often hints appear. Without it, hint frequency is not limited. |
| `turn` | `0` | The turn number your host supplies to the gate. |
| `cueHint` | `true` | Set to `false` to keep lookup but omit the hint. |
| `cueMinCover` | `0.6` | Minimum coverage for a hint. |
| `cuePrefilter` | `false` | Skip full recall only with a table and no visible cue matches. `false` never skips. `'short'` skips messages with 1 to 6 distinct units. `'any'` skips any nonblank message, even one with zero units. Reminders take priority. Otherwise, a skip returns `reason: 'no-cue'`. |
| `lang` | `'zh'` | `'en'` switches the library's wording and hint to English. Stored text stays as written. |

For an empty block, check `reason`. A guard veto (`vetoed`), a nonprivate chat (`not-private`) or blank text (`no-hit`) stops the call before lookup, so there is no `cue`. Other outcomes include `no-cue`, `no-hit`, `in-history` and `recently-shown`. You get `in-history` if the trimmed original text has a JavaScript `.length` of at least 8 and already appears in the supplied `history`.

## Limiting hints

`cueTable.createCueGate({ maxStreak: 3, minGapTurns: 2 })` uses the defaults.

- One key (normally `cue:<experience-id>`) gets at most three hints in succession. After that, another key must get a hint or you must reset the gate. Turns without hints leave the streak intact.
- Turn numbers for the same key must differ by at least two. After turn 1 the earliest is turn 3.
- Save with `gate.toJSON()` and restore with `gate.load(state)`. The host handles persistence. Each process has its own in-memory state.
- `cueTable.cueHintFor({ lookup: look, gate, turn: n })` only checks. If you call it yourself, call `gate.note(key, turn)` with the returned key once you add the hint. `surface` counts a hint when it builds the block. Call `r.confirm()` after passing the block to the model to record the recall separately.

## Limits

- The hint has one fixed wording per language. The Chinese line is `CUE_HINT_LINE`. For your own wording, set `cueHint: false` and use the cue information.
- With prefiltering off, the table can add a line to the block. It cannot add or replace a memory.
- Cue matching is literal. A paraphrase can miss every cue even when full recall would find a memory. Before enabling prefiltering, compare how much you lose on your own conversations.
- The table does not separate conversations or people. Use a separate memory directory per person.
- Run `node tools/eval-cue.mjs` for the repository's fictional corpus. Add `--json` for machine-readable results. The script has no option for a custom corpus. See the [comparison in Chinese](../reports/cue-table-zh.md).

## Credits

The cue table, coverage threshold and rate limits draw on [dsh-xiaoyu-wake](https://github.com/abrahamadams2436-glitch/dsh-xiaoyu-wake) (MIT). Only the design was used. No code was copied. See the [credits](attribution.md).
