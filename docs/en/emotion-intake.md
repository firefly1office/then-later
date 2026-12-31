# Emotion intake: whose feeling is it?

English (this page) · [中文](../emotion-intake-zh.md)

`whale-emotion-intake` checks who is expressing a feeling. It can suggest a change to a character's mood or flag a moment worth remembering. It was built for Chinese dialogue, clause by clause. English support is simpler and reads one short sentence at a time. Your host decides what to accept and enforces the limits across turns and days.

Use it if dialogue helps shape the character's mood. “That sounds good,” “The room is stuffy” and “A bit sharp” can be appraisals of a sound, a room or a dish. Treating every appraisal as a feeling can make a character's mood swing with every compliment or complaint. A first-person account such as “I'm a little sad” is a stronger signal.

`scoreTurn` is a pure function. The package uses no storage, model or network.

## Install and try it

Use Node.js 20 or later.

```sh
npm i whale-emotion-intake
node node_modules/whale-emotion-intake/example.mjs
```

From the repository, run `node packages/emotion-intake/example.mjs`. The example prints Chinese dialogue and has no English switch. Its last line is machine-readable.

```json
{"self":["闷"],"write":{"dim":"v","value":-0.15,"source":"self_felt","a":1},"moment":true}
```

## A small example

```js
import { scoreTurn, allowWrite, recordWrite } from 'whale-emotion-intake'

const r = scoreTurn({
  otherText: "I'm a little sad.",
  selfText: "I feel a little down too.",
  prevAskedSelf: false
})

r.selfEvidence   // ['down']  words the character used about themselves
r.otherEvidence  // ['sad']   words the other speaker used
r.write          // { dim: 'v', value: -0.15, source: 'self_felt', a: 1 }
r.moment         // true, a candidate for a moment worth remembering
r.sources        // ['other_evidence', 'self_felt']

// You hold the state. recordWrite needs a time.
let state = { intakeLog: [] }
const now = Date.now()
if (r.write && allowWrite(state, { turnIndex: 1, now })) {
  state = recordWrite(state, { turnIndex: 1, now, write: r.write }) ?? state
}
```

`otherText` is what the other speaker said. `selfText` is the character's reply. Both default to empty strings. Set `prevAskedSelf` to `true` if the previous turn asked how the character felt. It defaults to `false`.

## How English input is read

Each speaker's text is read as one sentence, so send one short statement per turn. A text that contains any Chinese characters goes to the Chinese rules instead.

| Sentence | Result |
| --- | --- |
| The character says “I feel tired”, “I'm a bit down today” or “You make me happy” | A strong candidate |
| The character says “A little tired” and `prevAskedSelf` is `true` | A weak candidate. It needs a degree word such as “a little”, “very” or “so” |
| The other speaker says “I feel upset today” | Evidence, with no change on its own |
| The other speaker says “I like you” or “I don't like you” | A direct preference, ±0.10. “I like tea” misses this rule |
| The character says “This song sounds good” or “That sounds good” | “That sounds good” leaves evidence. “This song sounds good” misses the rule, which expects “it”, “this” or “that” |
| A question, a quotation, or “said”, “says” or “told” | Nothing |
| “I'm not sad” | Nothing |

The list covers 58 phrases, one for each Chinese entry, plus a dozen common variants such as “afraid”, “exhausted” and “stressed”. Longer sentences usually leave nothing, for example “I'm tired but happy”, “I'm tired. I'm happy.” and “I'm happy when I'm with you”. Reported feelings in English stay out of `transferEvidence`; the whole sentence is skipped.

## How the Chinese rules work

The English phrases in this table explain the Chinese patterns.

| Clause | Result |
| --- | --- |
| The character uses a first-person expression with a physical sensation or feeling | A strong candidate after checks such as ruling out an appraisal of an object. Mixed positive and negative feelings in one clause leave only evidence. |
| The character leaves out the subject and `prevAskedSelf` is `true` | A weak candidate needs a degree word and a feeling word, no recognized object or other person, and no mix of positive and negative feelings. |
| A recognized second person, third person or hypothetical | Feeling words can count as evidence. They usually do not count as the character's own feeling. A direct “makes me” construction such as “You make me happy” can count. |
| Reported speech | Feeling words go to `transferEvidence`. |
| A recognized question or negation | No ordinary evidence. A direct preference from the other speaker can still count under negation. A question rules it out. |
| An appraisal | The Chinese equivalent of “This song sounds good” leaves evidence when the character says it. The same words alone from the other speaker leave none. |

### How much can change

- A direct preference from the other speaker gives ±0.10. The list includes Chinese phrases meaning “I like you” and “I don't like you”. The Chinese for “I like tea” misses this rule.
- An ordinary feeling word from the other speaker contributes zero to the change. It can still supply strong evidence for a moment.
- Strong and weak candidates for the character's own feelings both give ±0.15.
- If there is no `self_felt` candidate this turn, `contagion` can supply a separate source. Pass `{ confidence, push }`. It takes confidence of at least 0.4 and an absolute push of at least 0.12. The sign of `push` determines the sign of the 0.10 change.
- `scoreTurn` returns at most one `write` per turn. The candidate with the largest absolute value wins. The change is capped at ±0.15.
- `tone` defaults to `true`. Repeated punctuation, laughter and ellipses can scale the selected value down. The smaller of the two speakers' factors applies, from 0.5 to 1.0. Tone alone produces no candidate. “That sounds good!!!” gives no change. “I feel down!!!” gives −0.12 where “I feel down” gives −0.15.

## Reading the result

Both `write` and `moment` are candidates. `source: 'self_felt'` identifies a first-person expression in the character's words. It says nothing about what a model actually feels.

| Field | Contents | When absent |
| --- | --- | --- |
| `otherEvidence` / `selfEvidence` | Evidence words for each speaker (`string[]`) | `[]` |
| `transferEvidence` | Reported feeling words (`string[]`) | `[]` |
| `write` | `{ dim: 'v', value, source, a }`, with `a` equal to 0 or 1 | `null` |
| `sources` | Distinct source names (`string[]`) | `[]` |
| `moment` | Whether this turn qualifies as a candidate | `false` |
| `cues` | Candidates before tone adjustment | `[]` |
| `otherFeatures` / `selfFeatures` | Each speaker's `featureFlags` | An object even for empty text |

Keep evidence even when `write` is `null`. The Chinese for “The room is stuffy” from the other speaker gives `otherEvidence: ['闷']` with no change. Evidence can contribute to a moment without changing mood.

## Checking limits and keeping state

Keep a state object in the host. Supply increasing `turnIndex` values (default `0`). Use the same timestamp in milliseconds for the whole turn. Days follow `Asia/Shanghai`. `allowWrite`, `momentDue` and `recordMoment` read the system clock if you omit `now`. **`recordWrite` requires `now`.**

- `allowWrite(state, { turnIndex, now })` checks without changing state. Turn numbers must differ by at least two, so a write on turn 1 allows another on turn 3 at the earliest. Two writes in the previous three turns block a write. The daily limit is six.
- `recordWrite(state, { turnIndex, now, write })` returns a new state with the last 100 entries in `intakeLog`. It leaves the input untouched. Supply an object such as `{}`, `now` (milliseconds since the epoch, a `Date` or an ISO timestamp), and a write with `dim` equal to `'v'` or `'a'`, a finite numeric `value` and a nonblank `source` string. Invalid or missing inputs return `null` without using quota.
- A moment needs at least two distinct sources. At least one must be strong (`self_felt`, `other_direct` or `other_evidence`), unless the two weak sources `self_weak` and `contagion` occur together.
- Check `momentDue(state, { turnIndex, sources, now })` before accepting a moment. It leaves state untouched. Turn numbers must differ by at least two. The same set of sources can trigger once per day, with at most three moments per day in total (`MOMENT_DAY_CAP`). After accepting one, call `recordMoment` with the same arguments.
- `recordMoment` and `mergeMomentWindow` **modify the supplied state in place**. Neither `recordWrite` nor `recordMoment` checks the quota for you.
- You can also use the pure helpers `classifyClause`, `featureFlags`, `categoryOf`, `wordsInText`, `askedSelf` and `toneFactor` on their own.

## Known limits

The handwritten lists and rules do no syntactic analysis. They can miss dialect, new words, negation and sarcasm. English is matched as a whole sentence, so anything longer than a short statement is likely to be missed. An unfamiliar object can be mistaken for a physical sensation. Keep the option to reject a candidate.

Some failures in Chinese are easier to understand with the wording in front of you.

- In “If it rains, I will be sad”, the second clause can count as a present feeling because each clause is judged separately.
- In `喜欢你的话` (“if I like you”), the rule can read `你的话` as “your words” and miss the condition.
- Pronouns can suppress a candidate. This happens with the character's “I'm happy when I'm with you” and the other speaker's “I told her I like you”.
- The `让我` (“makes me”) rule looks for a directly linked feeling word. More complex sentences can slip through.

We do not recommend adding a model to label candidates. The project's end-to-end trial withheld the original words from the model and fell short of its quality threshold. See the [design and evaluation notes in Chinese](../reports/emotion-intake-zh.md).

The 0.1.x interface may change. Check the changelog when upgrading.
