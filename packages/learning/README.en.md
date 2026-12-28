# then-later-learning

**Two similar memories came up. Which one goes first? This watches which one the person really ended up with, and learns over time.**

[中文](README.md)

An experimental package that sits next to the [memory library](../../README.en.md). It is installed and licensed separately. Installing the library does not pull it in.

> **Three things to know first**
>
> - It only changes the order. It does not edit memories, generate text or train a model.
> - There is no evidence yet that it finds the right memory more often in real use. So by default it only watches, and the order stays as it was.
> - It needs to know where things really ended up: without seeing what you suggested, the person picked something back up, chose something, or quoted a message, **on their own**. If all you have is conversation, it will never learn anything.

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

```sh
npm install then-later https://github.com/firefly1office/then-later/releases/download/learning-v0.1.0/then-later-learning-0.1.0.tgz
```

Node.js 20 is enough. Keeping what it learned in a SQLite file needs 22.13 or later. The package itself has no third-party dependencies, uses no network and calls no model.

```js
import { searchMemory, selfExperience } from 'then-later'
import { createLearner } from 'then-later-learning'
import { folderStamp } from 'then-later-learning/node'

const dir = './data' // your memory folder
selfExperience.addExperience(dir, { text: 'The base of the lantern is finished' })
selfExperience.addExperience(dir, { text: 'The side of the lantern is still blank', unfinished: 'one more stroke' })

const learner = createLearner({
  owner: { account: 'my-bot', chatKey: 'app:violet', person: 'violet' },
  read: () => selfExperience.loadAll(dir),
  stamp: () => folderStamp(dir) // skip re-reading when nothing has changed
})

// 1. Hand over what the search found, before it goes into the character's prompt
const question = 'Pick up the lantern again'
const found = searchMemory(dir, question, { allows: () => true, limit: 5 }).items // with other conversations around, say in `allows` what may be seen
  .sort((a, b) => a.rank - b.rank)
  .map((x) => ({ id: x.records[0].id, score: x.score, text: x.records[0].fields.map((f) => f.text).join('\n') }))
const asked = learner.ask({ question, goal: 'resume', items: found })
console.log(asked.changed, asked.reason, asked.items.map((x) => x.text)) // use this order in the prompt

// 2. Later, report which one the person picked back up on their own
const seen = learner.result({ forId: asked.id, target: found[0].id })

// 3. Reported the wrong one? Take it back, then report again (a quote can only be taken back)
if (seen.id) learner.takeBack(seen.id)
```

`owner` says whose ledger this is: `account` is the bot account that receives the messages, `chatKey` is which conversation, `person` is the other person's id. Add `role` when one account plays several characters. Change any of them and it is a separate ledger that learns on its own. All of these are strings. When several ledgers share one folder, let their `read` share one `loadAll` result to save memory.

By default the ledger lives in memory and is gone after a restart. To look at it later, or to switch `mode`, [keep it in a file](#what-it-stores) first.

Let it watch for a while, then look at `learner.report().goals`. `tried` counts the times it would have put another item first and the outcome is known, `gain` counts the ones it got right, and `harm` the ones where the search had been right. Each kind of question counts its latest sixty results. If that looks good to you, add `mode: 'recommend'`.

| `goal` | The question | Where the result comes from |
|---|---|---|
| `resume` | Which one to pick back up | The person did so on their own; report it with `result()` |
| `select` (default) | Which one to choose | The person chose on their own; report it with `result()` |
| `quote` | Which one gets quoted next | Pass every incoming message to `quoted()`; it recognises quotes itself |

**Say so when the person has seen one.** If the character mentioned an item, or you showed it on screen, call `learner.showed({ forId: asked.id })`. A choice made after seeing it might be yours rather than theirs, so that question no longer counts.

`quote` needs one more thing, the message each memory came from:

```js
createLearner({ owner, read, stamp, messageId: (e) => messageOf(e.id) }) // messageOf is your own lookup
learner.quoted({ account, chatKey, senderId, mid, replyMid, ts, self: false })
```

`mid` is the id of this message, `replyMid` the one it quotes, `ts` is in milliseconds, and `self` must say explicitly that the character did not send it. You can ask on every message, but **call `quoted()` first and `ask()` second**. The other way round it misses the quote, because a quote answers the latest question only, for ten minutes by default. Quoting is not agreeing. Someone who quotes a memory to correct it looks the same here.

## What it holds to

- **Ask first, report later.** One result per question, within a day by default. It cannot tell if you already knew the outcome when you asked. That part is up to you.
- **It moves things only when it beats the search.** Reordering the recent questions by what it learned must get at least three more of them right. It looks at the latest twenty results only, so when habits change it catches up after ten or so.
- **Three things only**: whether something is unfinished, how recent it is, and whether it carries someone's exact words. If two of them always appear together and it cannot tell which one matters, it learns neither. It compares the first fifty items at most. If any item has no score, it uses its own word-match score for all of them.
- **The same question or the same memory counts once**, the latest time.
- **It leaves clear questions alone.** Ask about the base of the lantern and it will not put the base of the woodcut on top. To move up, an item must match every word of the question that the first one matches, and score at least half as much. Words such as the, is, did and what do not count. Neither does a, so if you ask about plan A, plan B may still come first.
- **When a memory goes, so does what came from it.** Seal, erase or edit a memory and what was learned from it stops counting. Unseal it and it comes back.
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
Same preferences, better and better search (after 20 results)
  search was right    34    41    49    59    69    77
  average          +20.6 +15.7 +10.5  +4.6  +1.8  +0.4
```

When people have a real preference, such as always picking up unfinished things, it learns it. When they have none, it sometimes learns one by chance and gets slightly fewer right, less than one point on average. The first few times after a habit changes are the worst, and it takes ten or so to turn around. The first three groups mix several kinds of people with five kinds of search; "worst kind" is the worst of those combinations.

**The better the search, the less it helps.** In the first three groups the search's first item was right only 30 to 40 percent of the time, which makes the gain look large. The last group shows the rest: when the search is already right 70 percent of the time, it adds about two points. Long memories that each say something different shrink the gain too.

Made-up people are not real people. How it does in real use is not known yet.

## What it stores

By default everything stays in memory and is gone when the process ends. To keep it:

```js
import { sqliteStore } from 'then-later-learning/node'

const store = sqliteStore('./learning.db') // call store.close() when you are done
const learner = createLearner({ owner, read, stamp, store })
```

The file holds memory ids, their order in time, search scores, which words of the question they matched (by position), whether that covers every word the first one matched, the three features, which one was chosen, and times. Questions, accounts, message ids and the content of each memory are kept as fingerprints, never as text. Protect it like the memory library. Several processes can use the same file; while one is writing, the others wait, up to five seconds at a time. After that `ask()` hands back what you gave it and the other calls throw. Old entries are cleared, so it does not keep growing: for each kind of question it keeps the latest sixty with a result and the latest hundred still waiting.

`learner.forget(id)` forgets a memory or a question, deletes everything that came from it, and never learns from it again. This cannot be undone. Results already cleared as too old are the exception: which question they once influenced can no longer be traced. The original in the memory library is not touched. The other way round, erasing something in the memory library only makes it stop counting here; call `forget()` as well to delete the traces on this side. It covers one ledger only, so call it on each one you opened. A fingerprint of the forgotten id stays, so that it can be recognised and skipped.

## What not to use it for

It records where one question ended up, not what a person likes. Do not use it to infer moods, build profiles or decide how to persuade someone. What it learns is valid only inside its own ledger.

## Where it comes from

The ideas came out of thirteen rounds of offline experiments, and the code was rewritten from them. What each round tried, and what did not work, is in [the record](../../docs/en/learning-record.md). For why this is hard in the first place, read [The concert never happened. The score changed anyway.](../../docs/en/continuity.md)

Every return value is described in the [type declarations](index.d.ts).

## License

This package is [AGPL-3.0-only](LICENSE), separate from the MIT-licensed memory core. The source is in [`packages/learning`](https://github.com/firefly1office/then-later/tree/main/packages/learning). You can use it yourself or deploy it inside a company. If you give it or a modified version to others, the license requires you to provide the source. If you modify it and run it as a network service, your users must be able to get the source too.

The API may change during 0.1.x. Changes are listed in the [changelog](CHANGELOG.md).
