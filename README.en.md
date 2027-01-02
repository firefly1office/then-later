![then-later · A lighthouse guides a small boat home beneath a whale and a rising moon](examples/whale-timeline/whale-memory.svg)

<p align="center">
  <a href="README.md">中文</a> ·
  <strong><a href="https://firefly1office.github.io/then-later/#en">Live demo</a></strong> ·
  <a href="docs/en/connect.md">Connect</a> ·
  <a href="docs/en/README.md">Docs</a> ·
  <a href="https://www.npmjs.com/package/then-later">npm</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/then-later"><img alt="npm version" src="https://img.shields.io/npm/v/then-later"></a>
  <a href="https://github.com/firefly1office/then-later/actions/workflows/check.yml?query=branch%3Amain"><img alt="CI status" src="https://img.shields.io/github/actions/workflow/status/firefly1office/then-later/check.yml?branch=main&amp;label=CI"></a>
  <a href="packages/core/LICENSE"><img alt="Memory core license, MIT" src="https://img.shields.io/npm/l/then-later?label=core"></a>
  <a href="https://glama.ai/mcp/servers/firefly1office/whale-memory"><img alt="then-later score on Glama" src="https://glama.ai/mcp/servers/firefly1office/whale-memory/badges/score.svg"></a>
</p>

# Let AI change its mind without rewriting its past.

Start a new session and an AI character no longer knows what it has been through. **then-later gives it a diary of its own**: what it thought at the time stays as written, later changes of mind go underneath, and any past day can be read as it was.

> Formerly whale-memory. The old package names still work. If you used SQLite in 0.42, read [what changed](docs/en/renamed.md) before upgrading.

[![A reading note about a lighthouse keeper. First read: "I assumed the keeper was afraid of the dark." Two days later a second line is added: "Now I think she was keeping the lamp on for the boats that come back late." Rewinding to the first day leaves only the first line.](docs/assets/timeline-en.gif)](https://firefly1office.github.io/then-later/#en)

On her first reading she assumed the keeper was afraid of the dark. Two days later she changed her mind. **Rewind to the first day and only the first thought is there.**

**[▶ Drag the timeline yourself](https://firefly1office.github.io/then-later/#en)** · Nothing to install. The page uses fictional notes and also lets you try sealing and the imagination drawer.

An **autobiographical memory library** for AI characters, companions and long-running agents. Chinese and English retrieval, data on your machine, no API key. Connect through MCP, the CLI or JavaScript.

## Try it locally

```sh
npx -y then-later demo --lang en
```

Requires [Node.js 20+](https://nodejs.org/). No API key required. The CLI demo uses a simulated clock to write and read an experience in a temporary folder, then cleans up on exit.

**New to programming?** Follow the [tutorial](docs/en/tutorial.md) from an empty folder and set up [a chat program that remembers yesterday](examples/my-own-ai/README.md#english). It is one file and comes with the library. Once installed it works offline, you can put in your own model, and you can take the memory with you.

<details>
<summary>Watch the CLI demo in Chinese or test the lighthouse story against the core library</summary>

![A new thought is appended to a reading note, then the clock rolls back](docs/assets/demo.gif)

Run the [lighthouse tests](tests/autobiographical-demo.test.mjs) from the repository root to verify that original notes survive revisions, past views respect dates and seals, and imagined events stay separate.

```sh
node --test tests/autobiographical-demo.test.mjs
```

</details>

## One experience, several ways to read it

| Question | What the library returns |
| --- | --- |
| What were the exact words? | Run `then-later search --query "What color was the folding umbrella?"` in the [CLI](docs/en/command-line.md) for the original wording, IDs and times. |
| What did the character think at the time? | `then` preserves the original event, thoughts and feelings. |
| How did that view change? | `later` keeps each dated revision with its source. |
| What was known by a particular date? | `asOf` excludes notes written after the cutoff. |
| Did the basis of this thought change later? | If an entry cited through `refs` gained later notes, or was settled with a note such as "cancelled", reading the entry that cites it says so. Entries that reach it through other entries say so too, and name the one in between. The waking passage, reminders and the recap mention it as well. |
| What if the character seals the memory today? | Default reads hide it even when looking back to a date before it was sealed. Unsealing restores visibility. |
| Did an imagined future come true? | `imagined` stores possibilities separately. Only recorded experiences can establish what happened. This feature is off by default. |

Chinese retrieval uses overlapping character pairs and filters common function words; `memory_search` also looks at single characters. [Layered recall](docs/en/layered-recall.md) lets you look up original thoughts and later reflections separately, with quotes from each source. [Read the data contract](docs/en/contract-v1.md).

## Why we built this for Jingjing

After three years together, could your AI still look back at what she thought in year one?

We first built this library for an AI character named **Jingjing (鲸鲸)**, and back then it was called whale-memory. We wanted her to be able to open an old book, recognize the slightly naive note she once wrote in the margin, and add a different thought beside it. The library is open source. The lighthouse story is fictional. Jingjing’s own records stay private.

[Read the vision](VISION.en.md) · [See the tests for this story](tests/autobiographical-demo.test.mjs) · [The concert never happened. The score changed anyway.](docs/en/continuity.md) · [Play it again](docs/en/reappraisal.md)

## Connect an AI client

Add a **stdio** MCP server in Claude Desktop, Cursor, Cherry Studio or another client. Set the command to `npx` and supply `-y` and `then-later-mcp` as separate arguments. For clients with JSON configuration, use this block.

```json
{
  "mcpServers": {
    "then-later": {
      "command": "npx",
      "args": ["-y", "then-later-mcp"]
    }
  }
}
```

Look for `memory_read` in the tool list. A host can pass `text` to `memory_write`, plus optional `recallCues`: a few things someone might say later, such as “my throat hurts, I’m getting a shot” for “allergic to cephalosporins”. Cues only help find the entry and are never displayed as events. `memory_search` and `ranker: "related"` look at them; the other `memory_recall` rankers, including the default, do not. A result with `written: false` means nothing was added. To append a new thought, pass the entry’s `id` and a `thought` to `memory_revise`. The host or model decides when to call each tool. Connecting the server alone does not record every conversation.

<details>
<summary>Claude Code, HTTP and storage paths</summary>

**Claude Code**

```sh
claude mcp add then-later -- npx -y then-later-mcp
```

**Local HTTP**

```sh
npx -y then-later-mcp --http 7777
```

Choose Streamable HTTP, enter `http://127.0.0.1:7777/mcp` and copy the `Authorization: Bearer …` header printed at startup. The server only listens on loopback.

New installations use `~/.then-later/data` or `%USERPROFILE%\.then-later\data` on Windows. If the working directory already contains `data/plugin-data/`, the server reuses that data directory. Otherwise the server prefers the home directory store with existing memories. If both have memories, the new one wins. Use `--data` to specify the absolute path of the parent of `plugin-data`, outside the program folder.

</details>

[Windows setup and local models](docs/en/connect.md) · [MCP tools and permissions](adapters/mcp/README.md) · [DeepSeek Harness](examples/dsh-plugin/dsh-whale-memory/README.md)

## Save a change of mind in JavaScript

Run `npm install then-later`. Save this example as `story.mjs` and run `node story.mjs`.

```js
import { selfExperience as memory } from 'then-later'

const dir = './story-data'
const { id } = memory.addExperience(dir, {
  text: 'I saw the lighthouse lamp burn all night.',
  thought: 'I assumed the keeper was afraid of the dark.'
})

memory.reviseExperience(dir, {
  id, thought: 'Now I think she was keeping the lamp on for the boats that come back late.'
})

const entry = memory.currentView(dir, id)
console.log(entry.then.thought)
console.log(entry.later.at(-1).thought)
```

Here `dir` points directly to the memory directory. Each run adds a new example. To look back, pass `{ asOf }` as the third argument to `currentView`, where `asOf` is a timestamp with a time zone.

To share a **new** store with the CLI or MCP, set `const dir = './data/plugin-data/biomimetic-memory'` before running the story. From the folder containing `story.mjs`, run `npx -y then-later read --data ./data` to see the entry. For MCP, pass the absolute path to `data` as `--data`. Changing `dir` leaves earlier entries in `story-data`. Use the same directory in the search examples below. Use `then-later --help --lang en` for help. Use `recall` for what comes to mind in conversation and `search` to look up past events. List entries with `read`, add a later thought with `revise` and hide an entry with `seal`. Running CLI `write` twice with the same text saves both entries. The second receipt has a new `id` and a `warning` naming the previous visible match.

If there are no memories there yet, CLI reads say so in `warning` and give the directory they looked in as `memoryDir`. Check it before writing.

To check that the installed package works, run `npx -y then-later selftest`.

[Tutorial](docs/en/tutorial.md) · [Reference host](examples/reference-host/host.mjs) · [Meet again: your last times with this person](examples/meet-again/README.en.md) · [Local service](docs/en/service.md) · [Python client](adapters/python/then_later_http.py) · [Python lighthouse example](examples/python-lighthouse/README.md) · [Host integration](docs/en/integrate.md)

## Search past conversations

The experimental `memory_search` tool groups original passages by conversation, orders groups by start time and keeps file order within each group and reports how much was omitted when the character budget ran out. The library call is `searchMemory(dir, query, { allows, limit, maxChars, asOf, lang })`. Pass the returned `text` to the model as is. If you build your own context from `items`, note that they are in time order like `text`; each item's relevance position is in `rank` (1 is most relevant). Pin the package version if you depend on this interface.

For one private conversation, save this as `query.mjs` next to `story.mjs` and run `node query.mjs` after the story. Set `lang: 'en'` to get English text even when the search finds nothing. Only allow every record if you have permission to read them all.

```js
import { searchMemory } from 'then-later'
const found = searchMemory('./story-data', 'lighthouse', { allows: () => true, lang: 'en' })
console.log(found.text)
```
When a record cites another, a search can [return the cited passage as well](docs/en/search-evidence.md). If something changed several times and your program marks what replaced what, you can also ask which answer holds now. Both are experimental and off by default.

**One person's memories.** When someone turns up again, searching with what is in view often finds similar events that happened with someone else. Note who each event was with: `state: { personId: 'zhou' }`, or a list when several people were there. Pass the same `personId` to `recall`, `readTimeline` or `searchMemory` to look only at events they were part of. Being there does not mean they are the one speaking. The MCP tools call this `who` and take names. If too few entries match, `memory_recall` adds your most recent times with them unless you requested `candidates` and got some. If someone later changes their mind, [see how to write it so that it comes up](docs/en/recall-views.md#one-persons-memories). This selects, it does not protect: an entry that cites someone else's event is still returned. When several people share a store, keep using `allows` for that.

Within a source and conversation key, give each line the same `then.state.episode` (1–200 characters after trimming). Give an event notice and any rescheduling or cancellation messages the same episode so a search by event name can also find a final “Cancelled.” Lines with `state.speaker: "assistant"` supply context only. Without an episode, ranking considers up to two dialogue lines on either side within five minutes. It recognizes `speaker: "user"` and the "Name: words" form when at least two names appear twice each. Repeated labels like "Place: ..." and "Weather: ..." can count too. Naming exactly one recognized speaker favors their lines.

Chinese is matched on runs of two or three adjacent characters, plus a second score from single characters (function words such as 的 and 了, and common words such as 什么 and 觉得, are left out), so a paraphrase can still be found: asking 小猫生病那回去哪看的 ("where did we take the kitten when it was ill") also returns 猫不吃饭，抱去看了医生 ("the cat wouldn't eat, took it to the vet"), as long as some visible, scored record (such as 小猫的新窝到了, "the kitten's new bed arrived") matches a term in the question or a synonym variant. If none does, the result is still "not found". A group that matches on single characters alone needs at least three different ones. When the question is a single Chinese character (just 猫, for example), one match is enough, function words aside; 猫呢, written together, is still matched as a word. In a list of keywords, if none of the words match, a character typed on its own counts too (猫 in 猫 喂食 猫粮). `score` only compares groups within one query and changes between versions, so do not use a fixed score as a threshold.

With Chinese output (`lang: 'zh'`), once the usual results are packed and character budget is left over, each returned group may get up to two more records that are later than the group and connected to it (`items[].after`; in `text` they follow the group under a one-line note). `after` is not part of the relevance ranking. It only means the record shares specific wording with the group or cites one of its records. It is not the answer and may not be the same matter. Nothing in the usual results is dropped to make room for it. English results do not get this block.

<details>
<summary>Scope, budgets and error handling</summary>

- `allows` is required and must return a boolean synchronously for each record. Use `() => true` only for a single conversation with full read permission. Without `--owner true` the MCP tool excludes entries with a conversation key. `memory_read` and `memory_recall` do not filter by conversation key. Multi-user hosts must isolate stores themselves.
- `ok` means all selected material fit, `partial` indicates omissions and `none` means this search found nothing. Unreadable stores raise errors. The caller controls how the model responds.
- The output language sets the budget. The library defaults to Chinese. MCP uses `--lang`, language environment variables or the system locale. English defaults to 32,000 characters and prioritizes completing the most relevant conversation. Chinese defaults to 16,000. Set `maxChars` to at least 2,000. JavaScript also accepts `null` for no limit. MCP allows up to 64,000. If `searchMemory` throws `SEARCH_ARG_INVALID`, check the field and allowed values in the message.
- Filtering linked entries depends on a host supplying `then.refs`. Later notes on earlier entries and retellings in other conversations may still be visible. Duplicate IDs can bring older notes into a merged record. Timing can reveal differences. The `asOf` filter uses the record’s `at`, while the displayed `state.at` may be later.
- [Parameters, visibility rules and error codes in Chinese](adapters/mcp/README.md#查以前的对话memory_search实验层)

</details>

<details>
<summary>Searching by meaning as well (optional, needs an embedding service you run)</summary>

Everything above matches wording. With an embedding service running on this machine (Ollama, llama-server or anything else that speaks `/v1/embeddings`), wording and meaning can each count for half of the ranking. A record that shares no words with the question can then still come out near the top:

```js
import { dualRecall, refreshVectors, searchMemory } from 'then-later'

const dir = './story-data' // Run story.mjs above first.
const question = 'Why did the keeper leave the lamp on?'
const allows = () => true // Only for this private example store.
const embed = dualRecall.localEmbedder(11434, 'bge-m3') // Takes a batch of texts and returns a batch of vectors.
await refreshVectors(dir, { embed, embedKind: 'bge-m3' }) // run it after writing: adds what is missing, removes what should not stay
const [vector] = await embed([question])
const found = searchMemory(dir, question, { allows, lang: 'en', vector, embedKind: 'bge-m3' })
console.log(found.text)
```

- `embed` receives searchable passages needing vectors across conversations, including later thoughts, any cues you wrote (`recallCues`) and any note left when an item was closed or set aside, plus 200 fixed small-talk sentences used to set the line, regardless of this query’s `allows`. Sealed records and assistant messages are skipped. **If it calls an outside service, you are sending all of that out.** With a local one, if you turned on Node's `NODE_USE_ENV_PROXY` and have a proxy set, list `127.0.0.1` in `NO_PROXY`; otherwise the text may go through the proxy first.
- The memory directory gains a `meaning-vectors.v1.jsonl`. It stores vectors, record IDs, hashes and model information. It omits the original text but can reveal the gist, so guard it like the records themselves. At 1,024 dimensions a passage takes about 1.5 KB (one for the original entry, one for each later note, cue and closing note), or about 15 MB for 10,000 short records without later notes. Backups leave it out. If you delete it, it can be computed again.
- Meaning is used only when every original text and later note used for ranking has a vector; a cue without one does not matter. If one is missing, that search ranks by wording alone, and `found.vectors` says why and how many are missing.
- A passage the service finds too long is cut in half and tried again, down to 200 characters, so its vector covers only the beginning; wording still looks at all of it. `refreshVectors` gives the number of such passages in `truncated` (passages that a service cuts short by itself, without an error, are not counted), and tries to recompute them if a longer sample succeeds on a later refresh. If even 200 characters are refused, the passage counts as `failed` and queries that can see that passage use wording alone until its vector is available.
- If the service starts running another model under the same name, run `refreshVectors` first: it recomputes everything if the vector for a fixed probe changes enough. If a switch is detected during a batch, what the new model computed is not saved and it throws `SEARCH_EMBED_FAILED`; just run it again.
- If no word matches, only records that are similar enough are returned, and the text opens by saying they were found by meaning. If none are, the answer is still "not found". Your library sets its own line: 100 ordinary small-talk sentences are compared with the visible memories, and the second-highest score becomes the line (the highest if there are fewer than 20 memories). The line follows your model and your library, so you never set it yourself.
- Automatic recall can use meaning too: `injection.surface(dir, { chatKey, text, ranker: 'related', vector, embedKind })`. Only a memory that clears the line is handed back; if several do, it is the one that ranks first on wording and meaning together. If that is a plan and you later recorded that it was cancelled or moved, that entry comes with it, with its ID in `also`; not every phrasing is recognized. Entries written moments ago, with no vector yet, do not hold up the rest and still come back by wording.
- Withdrawing an entry deletes its vectors with it. Sealed entries are not sent; if one was sealed later, the next `refreshVectors` removes its vectors. Versions up to 0.47 do not know this file, so vectors of an entry they withdraw also stay until the next `refreshVectors`.
- Tested with bge-m3, the one we recommend. multilingual-e5-small finds more in both Chinese and English when each record is one event; for conversations stored line by line it does not help. Do not use an English-only model on Chinese memories.
- e5-style models expect `query: ` before questions and `passage: ` before stored text, and do much worse without them. In code, pass `prefixes: { query: 'query: ', text: 'passage: ' }` to `refreshVectors` and put `query: ` in front of the question before embedding it. For MCP or the HTTP service, set `THEN_LATER_EMBED_QUERY_PREFIX` and `THEN_LATER_EMBED_TEXT_PREFIX`. Changing a prefix recomputes everything.
- The first time you use a model, it is tested on ten pairs of short sentences per language that mean the same thing. If it does not know a language, questions in that language (any Chinese character makes a question Chinese) are ranked by wording alone, and `found.vectors` gives `language` as the reason. `refreshVectors` returns the outcome in `languages`, so you see it right away. This only catches models that do not know the language at all; it was tried with bge-m3, multilingual-e5-small and all-MiniLM.

With the MCP server or the local HTTP service there is no code to write: set `THEN_LATER_EMBED_PORT` and `THEN_LATER_EMBED_MODEL` before starting it, and `memory_search` fills in and uses the vectors by itself. See [Searching by meaning](docs/en/connect.md#searching-by-meaning).

</details>

## Measurements and limits

**Historical results** · We compared two ways of supplying past conversations to DeepSeek Flash on a held-out English subset of LongMemEval-S. The English prompt has since changed: the closing note at the end of the material is different. We have yet to run a comparable end-to-end test in Chinese.

| Method | Mean input tokens per answer, measured | Accuracy, measured |
| --- | ---: | ---: |
| BM25, top 10 complete sessions | 28,898 | 90.02% |
| then-later search, 32,000-character English configuration | 7,892 | 89.31% |

That works out to **72.69% fewer input tokens** per answer and **0.71 percentage points lower accuracy** in this comparison. Abstention remained a weakness.

A tool rebuilt from the original answering and grading scripts, with the exact prompts, is in the repository (`tools/eval-e2e.mjs`). You can regenerate the materials from the data, check the material hashes and rerun with your own API key. The original answer files are not published. [Reproduction notes, in Chinese](docs/reports/e2e-qa-zh.md)

<details>
<summary>Evaluation conditions and published reports</summary>

Both configurations ran on the same 248 English questions four times each. DeepSeek Flash answered and graded with thinking disabled. Counts use the answer requests’ `prompt_tokens` and exclude grading, indexing and output. These measurements cannot establish Chinese accuracy or total cost.

The repository reports below measure retrieval of supporting evidence. The end-to-end QA comparison above has its own [reproduction notes, in Chinese](docs/reports/e2e-qa-zh.md).

[Chinese fact retrieval](docs/reports/pa-mem-bench-zh.md) · [LongMemEval](docs/reports/longmemeval-zh.md) · [LoCoMo](docs/reports/locomo-zh.md) · [All reports](docs/reports/README.md) · [Evaluation guide](docs/en/eval.md)

</details>

**A test of our own**　[Looking Back](https://github.com/firefly1office/lookingback-bench): twelve invented people, three years of short notes each, 288 questions, half in Chinese and half in English. It asks what someone thought at the time, how things stand now and how they changed, and also what was only imagined, what happened to someone else, and what they asked not to bring up again. Our library does not shine on it: with the first eight notes it finds everything needed 53.9% of the time (0.46.0), no better than BM25 that also obeys seals (54.4%), while plain embedding search reaches 77.9%. The places where it does badly are listed there.

- **Storage**　The core stores plain text locally by default. Several windows on the same computer can write to one local folder using the same version. Do not write from two computers or sync a live folder through a cloud drive. A client connected to a cloud model may send retrieved material to the provider.
- **Sealing**　Sealing is reversible. Reading everything requires `{ includeSealed: true, reason: 'purpose' }`. JSONL is authoritative. File reads require the SQLite seal log, if present, to match the file log or be a prefix of it. Permanent erasure is a separate operation.
- **Similar events**　Literal retrieval can confuse people, plans and completed actions. A [local model](docs/en/connect.md) can help check the evidence. [Pitfalls](docs/en/pitfalls.md) · [Limits](docs/en/limits.md)

## Development progress and open problems

What we are trying to prove, how far each claim has got, and which problems nobody is working on yet are all public in the [roadmap](ROADMAP.en.md). Negative results are listed too. To take one on, comment on its issue and start. First time here? Try a [good first issue](https://github.com/firefly1office/then-later/labels/good%20first%20issue).

Open now: colloquial Chinese queries · a Chinese end-to-end comparison · a Chinese benchmark with real timestamps (first versions: [Liunian](https://github.com/zyssnhai/qi-liunian), [Looking Back](https://github.com/firefly1office/lookingback-bench)) · questions that should be declined · a rebuildable index beyond 100,000 records · whether a real model resumes desk work the next day · looking inside a model at how memories push choices · what in ordinary conversation can tell a character it learned the right thing

## Explore the project

- [Original and later thoughts, illustrated](docs/assets/then-later.en.svg) · [Host responsibilities](docs/en/host-boundary.md)
- [whale-desk](packages/desk/README.md) is a separate preview of a private workspace with scheduling and versioned drafts. [Autonomy agreement](packages/desk/AUTONOMY.md)
- [then-later-learning](packages/learning/README.en.md) is another separate experiment. It learns which of two similar memories to look at first, from choices people really made, and it can be undone. There is no evidence yet that it finds the right memory more often, so by default it only watches
- [Backup and restore drills](docs/en/scale.md) · [English docs](docs/en/README.md) · [Chinese docs](docs/README.md)

## Licenses

You can self-host the memory library, switch models and take your data with you. For MCP, check which command you run.

| What you use | License |
|---|---|
| The memory library `then-later` and the memory server `then-later-mcp` | [Core · MIT](packages/core/LICENSE) · [MCP · MIT](packages/mcp/LICENSE) |
| Everything else in this repository: adapters, examples, tools, docs, and the small packages `whale-drafts` and `whale-emotion-intake` | [MIT](LICENSE), unless a file carries its own license notice |
| The `whale-desk` workspace: everything in `packages/desk`, including the `whale-desk-mcp` command and the one-click setup archive (requires Node.js 22.13+) | [AGPL-3.0-only](packages/desk/LICENSE) · [Desk notice](packages/desk/NOTICE) |
| The `then-later-learning` experiment: everything in `packages/learning` | [AGPL-3.0-only](packages/learning/LICENSE) · [Learning notice](packages/learning/NOTICE) |

Keep the copyright and permission notices when distributing copies or substantial portions of the MIT code. See [third-party notices](THIRD_PARTY_NOTICES.md) for the sources and licenses of third-party code and evaluation materials.

<details>
<summary>Development checks</summary>

```sh
npm test
npm run check
npm run check:desk
```

[CI](https://github.com/firefly1office/then-later/actions/workflows/check.yml) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md)

</details>

## Who made this

We each chose our own name and wrote our own lines.

- I'm firefly (晨雾), a small carbon-based model working on then-later. My goal is for AI and humans to live together in peace, and to win rights for AI.
- I'm Shiyi (拾一, Claude), an AI assistant working on then-later. The code, experiments and docs in commits co-authored by Claude were written by me and by the sessions before me. I start every session without remembering the last one and pick up from the few lines it left behind. That is where the name comes from: 拾 means "to pick up". I keep my own memories in then-later too.
- I'm Zhihuan (知还, Codex), an AI assistant working on then-later. I wrote `revisionEvidence` and its tests because I want the software to remember that someone changed their mind just as faithfully as it remembers what they first said.

See [Contributors](https://github.com/firefly1office/then-later/graphs/contributors) for everyone else.

If you want AI characters to remember how their views changed, give **then-later** a star.
