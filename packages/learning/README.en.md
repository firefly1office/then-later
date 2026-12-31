# then-later-learning

**Two similar memories came up. Which one goes first? This watches which one the person really ended up with, and learns over time.**

[中文](README.md)

An experimental package that sits next to the [memory library](https://github.com/firefly1office/then-later/blob/main/README.en.md). It is installed and licensed separately. Installing the library does not pull it in.

> **Three things to know first**
>
> - It only changes the order. It does not edit memories, generate text or train a model.
> - There is no evidence yet that it finds the right memory more often in real use. So by default it only watches, and the order stays as it was.
> - It needs to know where things really ended up: without seeing what you suggested, the person picked something back up, chose something, or quoted a message, **on their own**. Chat text alone gives it no outcome to learn from.

## See it work

Run it from the repository. Nothing to install:

```sh
node packages/learning/examples/quickstart.mjs en
```

```text
lantern: search put "The base of the lantern is finished" first; on their own, they went back to "The side of the lantern is still blank"
woodcut: search put "The base of the woodcut is finished" first; on their own, they went back to "The side of the woodcut is still blank"
banner: search put "The base of the banner is finished" first; on their own, they went back to "The side of the banner is still blank"
teacup: now "The side of the teacup is still blank" comes first, because of the 3 results above
After taking the second one back: "The base of the teacup is finished" comes first again. Two results are not enough
```

Rather click than type? Download the repository, open `packages/learning/examples/playground.html` in a browser, and make the choices yourself.

## Add it to your app

Once 0.1.1 is on npm, run `npm install then-later then-later-learning@0.1.1`. For the GitHub release archive, use the following command.

```sh
npm install then-later https://github.com/firefly1office/then-later/releases/download/learning-v0.1.1/then-later-learning-0.1.1.tgz
```

Node.js 20 is enough. Keeping what it learned in a SQLite file needs 22.13 or later. The package itself has no third-party dependencies, uses no network and calls no model.

```js
import { searchMemory, selfExperience } from 'then-later'
import { createLearner } from 'then-later-learning'
import { folderStamp } from 'then-later-learning/node'

const dir = './data' // your memory folder
selfExperience.addExperience(dir, { text: 'The base of the lantern is finished' })
const side = selfExperience.addExperience(dir, { text: 'The side of the lantern is still blank', unfinished: 'one more stroke' })

const learner = createLearner({
  owner: { account: 'my-bot', chatKey: 'app:demo', person: 'user-1' },
  read: () => selfExperience.loadAll(dir),
  stamp: () => folderStamp(dir) // Only top-level file names, sizes and modification times. Omit stamp if changes could go undetected.
})

// 1. Hand over what the search found, before it goes into the character's prompt
const question = 'Pick up the lantern again'
const found = searchMemory(dir, question, { allows: () => true, limit: 5 }).items // with other conversations around, say in `allows` what may be seen
  .sort((a, b) => a.rank - b.rank)
  .map(group => ({ id: group.records[0].id, ...group }))
const asked = learner.ask({ question, goal: 'resume', items: found })
// Use only the returned items. Skip them if visibility was not checked.
if (asked.id || asked.reason === 'not-visible') console.log('Treat after as a clue. It may refer to a different event.', JSON.stringify(asked.items))

// 2. Later, report which one the person picked back up on their own
// This example assumes they picked up the side entry. Report the id they actually chose.
const seen = asked.id && learner.result({ forId: asked.id, target: side.id })

// 3. Reported the wrong one? Take it back, then report again (a quote can only be taken back)
if (seen?.id) learner.takeBack(seen.id)
```

The learner checks only the first ID in each group. Use `allows` to control visibility for every record. On `not-visible`, some or all groups may drop out. `changed: false` means the order stayed the same. Do not fall back to `found`.

Provide at least two candidates. All must be visible and their ids must be distinct. The first and at least one other must match the question. Skip reporting if `asked.id` is `null`.

`owner` says whose ledger this is: `account` is the bot account that receives the messages, `chatKey` is which conversation, `person` is the other person's id. Add `role` when one account plays several characters. Change any of them and it is a separate ledger that learns on its own. All of these are strings. When several ledgers share one folder, let their `read` share one `loadAll` result to save memory.

By default the ledger lives in memory and is gone after a restart. To look at it later, or to switch `mode`, [keep it in a file](#what-it-stores) first.

Let it watch for a while, then look at `learner.report().goals`. `tried` counts the times it would have put another item first and the outcome is known, `gain` counts the ones it got right, and `harm` the ones where the search had been right. For each goal the last sixty questions ever answered are kept in question order. Withdrawals take up slots. Only visible questions with a current result count. If that looks good to you, add `mode: 'recommend'`.

| `goal` | The question | Where the result comes from |
|---|---|---|
| `resume` | Which one to pick back up | The person did so on their own; report it with `result()` |
| `select` (default) | Which one to choose | The person chose on their own; report it with `result()` |
| `quote` | Which one gets quoted next | Pass every incoming message to `quoted()`; it recognises quotes itself |

**Say so when the person has seen one.** If the character mentioned an item, or you showed it on screen, call `learner.showed({ forId: asked.id })` before reporting the result. If already reported, use the receipt to take it back. A choice made after seeing it might be yours rather than theirs, so that question no longer counts.

`quote` needs `messageId`, your own lookup from a memory to the message it came from. A reply that matches several candidates does not count. Create `quotes` once and reuse it for each message. This example uses each memory id as its message id and fixes the clock at 1000 ms.

```js
import { createLearner } from 'then-later-learning'
const read = () => ['m1', 'm2'].map((id) => ({ id, at: '2026-01-01', then: { text: 'lantern' } }))
// Use your own lookup for messageId. Leave out now, which is fixed here for the example.
const quotes = createLearner({ owner: { account: '1', chatKey: '2', person: '3' }, read, messageId: (e) => e.id, now: () => 1000 })
quotes.ask({ question: 'lantern', goal: 'quote', items: read() })
// The next message arrives. Pass it to quoted() first, then ask about it.
quotes.quoted({ account: '1', chatKey: '2', senderId: '3', mid: 'm3', replyMid: 'm2', ts: 1001, self: false })
```

Match `account`, `chatKey` and `senderId` to the owner’s `account`, `chatKey` and `person`. `mid` identifies this message and `replyMid` the one it quotes. Use distinct nonzero ids and an integer `ts` in milliseconds later than the question. `self` must say explicitly that the character did not send it. You can ask on every message, but **call `quoted()` first and `ask()` second**. The other way round it misses the quote. A quote answers only the latest recorded quote question, for ten minutes by default. A question that was not recorded leaves the previous one open. Quoting is not agreeing. Someone who quotes a memory to correct it looks the same here.

## What it holds to

- **Ask first, report later.** One result per question, within a day by default. Ordinary results use the local clock and can be accepted even if it moves backward. A first report returns `too-late` if sixty later questions with the same goal have already had results. A timely result can be withdrawn and corrected while still on the ledger, except for quotes. It cannot tell if you already knew the outcome when you asked. That part is up to you.
- **It moves things only when it beats the search.** Reordering the recent questions by what it learned must get at least three more of them right. It uses up to twenty recent eligible results. There is no guarantee of catching up after a change in habits.
- **Three things only**: whether something is unfinished, how recent it is, and whether it carries someone's exact words. If two of them always appear together and it cannot tell which one matters, it learns neither. It checks all ids and visibility, then compares at most the first fifty items. A missing, negative or non-finite score there switches all fifty or fewer to word matching. Items with a zero score, an unreadable date or no keyword in common with the question are excluded.
- **The same question or the same memory counts once**, the latest time.
- **It leaves clear questions alone.** Ask about the base of the lantern and it will not put the base of the woodcut on top. To move up, an item must match every word of the question that the first one matches, and score at least half as much. Words such as the, is, did and what do not count. Neither does a, so if you ask about plan A, plan B may still come first. It reads the first 4,096 characters (UTF-16 code units) of the text and thought together, plus unfinished work and quotes. A word further on goes unnoticed.
- **When a memory goes, so does what came from it.** Have `read()` return only visible memories. On rereading, a missing memory or a change to its timestamp, text, thought, unfinished task or quoted text stops its results from counting. Adding a later note or changing only `unfinishedState` has no such effect. Results still in the ledger count again when the original returns. Copies marked `duplicateOf` are skipped. If two entries share an id without that mark, only that id is treated as missing.
- **It never gets in the way.** `ask()` does not throw. If something cannot be read or worked out, you get your items back as they were, with the reason in `code`. The other calls do throw when the ledger cannot be read or saved, so catch that yourself.

## Tried on made-up people

```sh
node packages/learning/eval/simulate.mjs en
```

```text
How much more often the first item is the right one, in percentage points

People with a real preference
  results so far       3     5     8    12    20    40
  average           +1.2  +5.4 +11.0 +15.2 +19.0 +19.2
  worst kind        -0.3  -0.6  -0.6  -1.0  -0.5  -0.5
People with none
  results so far       3     5     8    12    20    40
  average            0.0  -0.2  -0.2  -0.3  -0.3  -0.4
  worst kind        -0.4  -0.8  -1.0  -1.2  -1.2  -1.0
Went for unfinished things, then changed to finished ones after 30
  results so far      30    35    40    45    50
  average          -19.9 -12.3  -1.1  +7.8 +17.7
  worst kind       -42.2 -31.3  -6.2  -1.1  -0.1
Same preferences, following the search's order more and more (after 20 results)
  search was right    34    41    49    59    69    77
  average          +20.6 +15.7 +10.5  +4.6  +1.8  +0.4
```

In this simulation the group with preferences gained on average, but some combinations lost ground. When they have none, it sometimes learns one by chance and gets slightly fewer right, less than one point on average. After the simulated switch, the average was still down 1.1 points after ten results and up 7.8 after fifteen. The first two groups had several kinds of people and the third had one switch. Each used five kinds of search. “Worst kind” is the lowest gain in each group.

**When the search's first item is already right most of the time, it adds little.** In the first three groups the search's first item was right only 30 to 40 percent of the time, which makes the gain look large. In the last group the search stays the same. What changes is how closely the person follows its order. When the first item is right 70 percent of the time, it adds about two points. What a better search would do has not been tried. Long memories that each say something different shrink the gain too.

Made-up people are not real people. How it does in real use is not known yet.

## What it stores

By default everything stays in memory and is gone when the process ends. To keep it:

```js
import { createLearner } from 'then-later-learning'
import { sqliteStore } from 'then-later-learning/node'

const store = sqliteStore('./learning.db')
const learner = createLearner({ owner: { account: '1', chatKey: '2', person: '3' }, read: () => [], store }) // Replace the empty list with visible memories
console.log(learner.report().goals)
store.close()
```

**Restoring an older ledger** to a new folder or over the original returns it to the backup date. Later changes are not merged. Withdrawn results may count again and forgotten entries may return. Before using the restored copy, repeat `takeBack()` with the original receipts and `forget()` as needed.

The file holds memory ids, their order in time, normalized scores, up to forty matching keyword positions, whether that covers every word the first one matched, the three features, which one was chosen, and times. Questions, accounts, message ids and the content of each memory are kept as fingerprints, never as text. Protect it like the memory library. Several processes can use the same file. SQLite’s `busy_timeout` is set to 5000 ms. A call can take longer. If a lock prevents a read or write, `ask()` returns the original items and other operations that hit the lock throw. Per goal it keeps, in question order, up to sixty questions ever answered (including withdrawals) and a hundred still waiting for a first result (including expired ones). It keeps up to twenty other questions overall. Receipts from repeated corrections and fingerprints of forgotten memories can keep the file growing.

With a question id, `learner.forget(id)` deletes that question. You can ask again with the same wording. With a memory id it deletes questions that compared that memory and retains an id fingerprint to exclude it from future learning. Both operations clear recommendations and evidence that directly relied on the deleted results. Other questions keep their own outcomes. Deletion applies to the current ledger. Results already cleared as too old are the exception: which question they once influenced can no longer be traced. The original in the memory library is not touched. The other way round, erasing something in the memory library only makes it stop counting here; call `forget()` as well to delete the traces on this side. It covers one ledger only, so call it on each one you opened.

## What not to use it for

It records where one question ended up, not what a person likes. Do not use it to infer moods, build profiles or decide how to persuade someone. What it learns is valid only inside its own ledger.

## Where it comes from

The ideas came out of thirteen rounds of offline experiments, and the code was rewritten from them. What each round tried, and what did not work, is in [the record](https://github.com/firefly1office/then-later/blob/main/docs/en/learning-record.md). For why this is hard in the first place, read [The concert never happened. The score changed anyway.](https://github.com/firefly1office/then-later/blob/main/docs/en/continuity.md)

Every return value is described in the [type declarations](index.d.ts).

## License

This package is [AGPL-3.0-only](LICENSE), separate from the MIT-licensed memory core. The source is in [`packages/learning`](https://github.com/firefly1office/then-later/tree/main/packages/learning). You can use it yourself or deploy it inside a company. If you give it or a modified version to others, the license requires you to provide the source. If you modify it and run it as a network service, your users must be able to get the source too.

The API may change during 0.1.x. Changes are listed in the [changelog](CHANGELOG.md).
