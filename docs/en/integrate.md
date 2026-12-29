# Connect a character to your host

English (this page) · [中文](../integrate-zh.md)

`then-later` stores what the character experienced and what she thought later. `whale-emotion-intake` checks whether a line expresses her own feelings. Each package is independent of the other and of the host or chat platform.

If you are new to programming, start with the [tutorial](tutorial.md).

## 1. Install

```sh
npm i then-later whale-emotion-intake
```

Both packages use ESM, require Node.js 20 or later and have no native dependencies. Install just `then-later` if all you need is memory.

## 2. Save and revisit one experience

```js
import { selfExperience } from 'then-later'

const dir = './data'
const text = 'I read about a lighthouse keeper who was afraid of the dark'
const { id, at } = selfExperience.addExperience(dir, {
  text,
  thought: 'I thought he was afraid of the dark'
})
while (Date.now() <= Date.parse(at)) await new Promise((r) => setTimeout(r, 1))
const revised = selfExperience.reviseExperience(dir, { id, thought: 'He was leaving the light on for boats coming home late' })
if (!revised.ok) throw new Error(revised.error)

selfExperience.currentView(dir, id, { asOf: at }) // At the time, with an empty later array
selfExperience.currentView(dir, id)               // Now, with the later note
```

`then` stays as written, and a revision appends a `later` event. The `asOf` cutoff is inclusive. The example waits for the clock to move past the time of the original write before revising. A date (`YYYY-MM-DD`) includes revisions through the end of that day in the machine's local time zone. The default view applies today's seal state. See [Host responsibilities](host-boundary.md).

`addExperience` requires nonblank `text`. It returns the whole record, including `id` and `at`, or throws on a validation error. With the default file backend, `reviseExperience` requires `id` and a nonblank `thought`. On success it returns `{ ok: true, id, at }`, with `feeling` when a revision adds feelings. On refusal it returns `{ ok: false, code, error }`. `currentView` returns a record with `then` and `later`, or `null` if the record is missing or hidden from the view.

## 3. Score an emotion candidate

`whale-emotion-intake` uses a Chinese lexicon and sentence patterns. This English pair means roughly the same thing as the pair in the Chinese guide. It produced no candidates or evidence words.

```js
import { scoreTurn } from 'whale-emotion-intake'

const r = scoreTurn({
  otherText: 'The room feels stuffy.',
  selfText: 'I feel down.',
  prevAskedSelf: false
})
console.log(JSON.stringify({
  write: r.write, moment: r.moment, selfEvidence: r.selfEvidence, otherEvidence: r.otherEvidence
}))
```

```json
{"write":null,"moment":false,"selfEvidence":[],"otherEvidence":[]}
```

In the Chinese example, the room description supplies an evidence word, and the first-person line describes her own feeling. It produces a `write` candidate with `{ dim, value, source, a }`, sets `moment` to `true` and includes an evidence word from each speaker.

The host applies only accepted `write` candidates to the mood state. Evidence can help qualify a turn as a moment. `recordWrite` takes a finite number for `now` and returns a new state on success, leaving its input untouched.

## 4. Wire up four host hooks

Use your host's event and tool names.

| When | What to do |
| --- | --- |
| Build context | Add due plans, reviews of outcomes, statements across days and relevant past experiences. |
| End a turn | Run `scoreTurn`. Let the host decide whether to accept the `write` or `moment` candidate. |
| Register tools | Let the character set a time or leave a small task for another day when she chooses to use the tool. |
| Run scheduled jobs | Consolidate, seal and clean up. Leave decisions about what to do to the character. |

Here `on('after-turn')`, `applyToMood` and `queueMoment` stand for host functions. The example accepts every candidate that passes its checks.

```js
import { allowWrite, askedSelf, recordWrite, scoreTurn } from 'whale-emotion-intake'

let state = {} // Persist this in your host.
let prevAskedSelf = false
let turnIndex = 0

const adopt = (r) => true

on('after-turn', (turn) => {
  turnIndex += 1
  const r = scoreTurn({ otherText: turn.other, selfText: turn.self, prevAskedSelf })
  prevAskedSelf = askedSelf(turn.other)
  const now = Date.now()
  if (r.write && adopt(r) && allowWrite(state, { turnIndex, now })) {
    const next = recordWrite(state, { turnIndex, now, write: r.write })
    if (next) { // An invalid state or candidate, or a missing now, can yield null.
      state = next
      applyToMood(r.write)
    }
  }
  if (r.moment && adopt(r)) queueMoment(r)
})
```

`allowWrite` checks quotas for cooldown, recent turns and the daily cap. `adopt` is the host's decision. `moment` is a candidate. If the host needs to limit how often moments occur, use `momentDue` and `recordMoment` separately.

## 5. Privacy

- The emotion module runs locally and returns candidates and evidence words. The evidence words come from the input. If you send a candidate to a model, send only coarse meaning and syntax flags after redaction. Keep the original text local.
- To limit collection to private chats with the owner, filter out group chats and other people before calling the module. It has no conversation identity check, and the other speaker's words can yield a `write` candidate.
- The host manages state. Write it atomically. If the file is corrupt, suspend its use and preserve it for review.

## 6. Disable a feature

Give each new feature its own switch, such as a marker file. Define where your host checks it.

- If you check the marker only during context injection and tool registration, removing it affects those two paths. Background consolidation, sealing and cleanup still follow their schedules.
- To stop all background writes, disable the plugin or cancel the host's scheduled jobs.
- The host's registration logic determines which tools appear after restart. Disabling a feature and deleting its history are separate operations.

If the host checks the marker each turn, the next turn skips that context block. Tool changes take effect when the host registers tools again. After disabling a feature, inspect the next turn's context and the tool list. Wait through a scheduled interval and check whether the jobs still write, including whether they record new injections.

## 7. Host behavior to avoid

- Treat a judgment such as “That sounds good” as a judgment. It does not establish that she feels happy.
- Leave completion rates, deadlines and priorities out of her planning tools.
- Keep “you didn't do it” out of outcome reviews.
- Use reminders without pressure to act.

## 8. Limits

The emotion rules use Chinese words and sentence patterns. If you want a model to propose candidates, see the [emotion intake development notes](../reports/emotion-intake-zh.md) (Chinese). The model fell short in that evaluation. The cause remains unclear. The [integration development notes](../reports/integrate-zh.md) are also in Chinese.
