# Fact keys (`factKey`)

English (this page) · [中文](../fact-key-zh.md)

A fact key tracks one aspect of something. Append a new value under the same key and it supersedes the old one. The old event stays in the file. The library works out which events supersede others when you read them.

**Off by default.** In a new library, the first write with `factKey.setFact` creates the file. Importing a backup can also bring it back. Fact keys do not affect recall, memory injection or decisions about what is sealed.

## When to use a fact key

Maya liked lattes last month. This month she gave up coffee. The original experience is still worth keeping. You leave `then` intact, add a later note in `later` if you change your mind, and seal an experience if it should stay out of recall.

To track just the coffee preference, use an `object.aspect` key. Read the current fact to see what holds now, or the history of the key to see what changed. To go back, write the earlier value again.

## Try it

```js
import { factKey } from 'then-later'

const dir = './memory'   // Created on the first write

factKey.setFact(dir, { key: 'Maya.coffee', value: 'Likes lattes', about: 'Maya' })
// → { ok: true, noop: false, id, at, key, value, about }
// No supersededBy on the first write for this key.

const r = factKey.setFact(dir, {
  key: 'Maya.coffee', value: 'Switched to unsweetened tea',
  about: 'Maya', note: 'She told me herself'
})
// r.supersededBy is the previous event's id, omitted if its visibility is uncertain or it is hidden.

factKey.currentFacts(dir)               // One current value here, 'Switched to unsweetened tea'
factKey.historyOf(dir, 'Maya.coffee')   // Both visible events in file order
```

On a **write receipt**, `supersededBy` points back to the event you just replaced. In the **history**, it points forward from the old event to the new one.

You can also query the event log or look up facts by experience.

```js
const { rows, bad } = factKey.readAll(dir)
const until = Date.now()
const expId = 'exp_example'   // Substitute an experience id from your library
factKey.readFacts(dir)        // { all, current, byKey, bad }
factKey.factsForExp(dir, expId)   // Each fact has isCurrent. A sealed experience gives [] by default.
factKey.factsForExp(dir, expId, { includeSealed: true, reason: 'erase-check' })
factKey.derive(rows, { until })   // { all, current, byKey } from these rows alone. Use milliseconds.
```

- **Repeated writes.** If `value`, `about` and `expId` match the last event for this key, `setFact` appends nothing and returns `{ ok: true, noop: true, key, value }`. Changing only `note` has no effect.
- **Looking back.** Pass `{ until }` to `readFacts`, `currentFacts` or `historyOf`. Events with `at` at or before the cutoff count, in file order. Use a timestamp in milliseconds or a date such as `'2026-11-15'` for the last millisecond of that local day. An empty string sets no cutoff. An unparseable nonempty date raises `FACT_BAD_UNTIL`. Seals still apply as of now.
- **Undo.** There is no undo API. Call `setFact` with the previous value to keep the intervening history.

## The file

`setFact` appends one line per event to `fact-events.jsonl` in the memory directory. Here is a separate example with a source experience.

```json
{"v":1,"type":"fact_set","id":"fact_mwy99ns1n70d","key":"Maya.coffee","value":"Switched to unsweetened tea","about":"Maya","expId":"exp_my8njcojg4gn","note":"She told me herself","at":"2026-11-27T00:41:02.113Z","day":"2026-11-27"}
```

Write limits use JavaScript string `.length` (UTF-16 code units).

| Field | Meaning |
| --- | --- |
| `v` / `type` | Must be `1` / `fact_set`. Other values count as bad lines. |
| `id` | Generated ids start with `fact_`. Treat them as opaque. The generator does not check for duplicates. |
| `key` | Required. Up to 120 after trimming. The first dot must have text on both sides. More dots are fine, as in `Maya.likes.coffee`. |
| `value` | Required. Up to 500. Whitespace alone is invalid. Otherwise whitespace is preserved. |
| `about` | Optional, up to 120. Who or what the fact concerns. It affects `noop` but leaves the key unchanged. |
| `expId` | Optional, up to 120. The id of a visible experience. Whitespace, commas (including full-width commas) and vertical bars are invalid. A malformed id raises `INVALID_EXPERIENCE_KEY`. A missing or sealed experience raises `EXPERIENCE_NOT_FOUND`. |
| `note` | Optional explanation, up to 200. |
| `at` / `day` | ISO 8601 timestamp and local date. The default is the current time. You can supply `now` as a Date or date string. An invalid time raises `FACT_BAD_NOW`. |

The file stores no supersession links. The next event for the same key supplies `supersededBy` and `supersededAt` on read. `setFact` leaves earlier lines alone. An interrupted append can leave a partial line.

## Seals, bad lines and withdrawal

- **Seals.** Since 0.43, default reads, including `readAll`, hide facts linked to sealed experiences and raise `SEAL_EVENTS_CORRUPT` on a bad seal log. For the full view, pass `includeSealed: true` and a nonblank `reason` string. Omitting the reason raises `SEALED_REASON_REQUIRED`.
- **Sealing the latest source does not reinstate the old fact.** A key may have no visible current value. The old event also loses the fields pointing to its hidden successor in the default view. Use `currentFacts(dir)`. Applying `derive` to `readAll(dir).rows` can make an old fact look current because the hidden event is missing.
- **Bad lines.** By default `readFacts`, `currentFacts`, `historyOf` and `factsForExp` raise `FACT_EVENTS_CORRUPT` if the fact file has a bad line. `setFact` refuses to write. Those reads except `historyOf` accept `allowCorrupt: true`. `readAll` returns `{ rows, bad }` directly. Use incomplete results only for tasks such as backups and counts. Keep them out of user-facing output.
- **Withdrawal.** `eraseExperience(dir, { id, reason, actor })` needs the current experience id, a reason and who requested withdrawal. On success it removes linked fact events and reports the count in `removed.fact`. If the latest event goes, the last remaining one becomes current. Sealed sources stay hidden.
- **Copied text.** Withdrawal follows `expId`. If you copy a passage into `value` and point `expId` at another experience, a byte search can still find the passage after withdrawal. Before withdrawing, check `factKey.factsForExp(dir, id, { includeSealed: true, reason: 'erase-check' })`. The default view returns an empty list for a sealed experience.
- **Validation.** Withdrawal uses the same `isValid` check as fact reads. A bad fact line blocks withdrawal with `ERASE_EVENTS_CORRUPT` and `file: 'fact-events.jsonl'`. If an import needs to remove rows, bad fact lines block it with `IMPORT_FACTS_CORRUPT`.
- **Write lock.** `setFact` and withdrawal take the same memory directory write lock, so their writes run one at a time.

## Checking the file

`then-later doctor <memory-dir>` checks this file for invalid UTF-8 and malformed fact events. For a count across event files, run `then-later selftest --data <data-root> --lang en`. The memory directory must be at `<data-root>/plugin-data/biomimetic-memory/`. With one invalid fact row, the English result included the following check.

```json
{
  "name": "Event files can be parsed",
  "ok": false,
  "detail": "1 line(s) could not be parsed"
}
```

For the count in the fact file alone, read `factKey.readAll(dir).bad`.

## Limits

- The host or character writes facts explicitly. The library does no automatic extraction or conflict resolution. For contradictory values the last write wins.
- Fact keys do not affect `recall` ranking or appear in injected context, `waking`, `book` or `recap`. To use current facts in a prompt, read them and add them yourself.
- Even with `backend: 'sqlite'`, fact events live only in JSONL.
- Fact cards in `fact-cards.jsonl` (`fact-store.js`) track stable facts about someone separately. They have confidence scores. By default, a new project, place, name or relationship for the same subject marks the old value with `supersededBy`. Multiple budgets and preferences can coexist.
- `'latte'` and `'  latte  '` count as different values.

## Credits

The `object.aspect` design comes from [dsh-fish-memory](https://github.com/Yuuyuko-uu/dsh-fish-memory) (custom license). Only the idea was used. No code was copied. See the [credits](attribution.md) and the [development notes](../reports/fact-key-zh.md) (Chinese).
