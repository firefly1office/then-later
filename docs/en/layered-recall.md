# Layered recall and dual-channel recall

English (this page) · [中文](../layered-recall-zh.md)

A character may think one thing when she writes about an event and something else much later. Layered recall keeps those thoughts separate. You can ask what she thought at the time or look up her later reflections. Dual-channel recall can search by wording and vector similarity, then ask a local model to check the source.

Use these features when you need them.

- CLI commands are `memory-layers` and `recall-dual`.
- MCP tools are `memory_recall_dual` and `memory_attention`. Use the full profile, start with `--owner true` and set `THEN_LATER_LOCAL_RECALL_PORT`.
- In the library, use `import { memoryLayers, dualRecall, activeMemory } from 'then-later'`.

`recall-dual` needs a local model service to check sources. See [Check recall with a local model](local-recall.md).

## The layers

| Layer | What it contains | When it is visible |
| --- | --- | --- |
| Working memory (`working`) | Unfinished items the character wrote down | Open or reopened items only. Completing or shelving one removes it from this layer |
| Episodic memory (`episodic`) | The original account, scene, quotation and its source | Subject to the experience's time and read permissions |
| Reflections (`reflective`) | Thoughts and feelings recorded at the time and added later | Each field keeps its own source path and timestamp |
| At the time (`then`) | `then.thought` and `then.feeling[i]` | Follows the experience's time, permissions and seal |
| Later (`later`) | `later[i].thought` and `later[i].feeling[j]`, plus the notes written when an unfinished item was closed or set aside: the latest is `unfinishedState.note`, earlier ones are `unfinishedState.earlier[i].note` | The later note must already exist and its entire chain of sources must be visible. Once an item is reopened, its earlier closing notes are no longer returned |

In a January entry, June writes "I liked gray at the time." In February, she adds "Now I like indigo." The two passages can be found at `then.thought` and `later[0].thought`. Looking back as of January shows only what she had written by then.

These views come from the same experience at read time. No migration is needed.

### Seals and permissions

Use the existing `seal` and `unseal` commands. Before dual-channel recall, the library checks which records are visible and follows `then.refs`. If a source is sealed, withdrawn or outside the current permissions, records that depend on it drop out too. The library follows only recorded references. After a model call, it checks the source fields and visibility again.

## Try it

Start the local model on port 8081 and use an empty `./demo` directory. Replace `EVENT_ID` with the `id` returned by `write`. The `working` layer searches only unfinished items. Including "base" in the question gives it a word from the item itself.

```sh
export THEN_LATER_LANG=en
then-later write --data ./demo --text "I picked up the lamp at the exhibition hall." --unfinished "Measure the base"
then-later memory-layers --data ./demo --layer working
then-later recall-dual --data ./demo --port 8081 --query "What still needs doing with the base of the lamp at the exhibition hall?" --layer working
then-later seal --data ./demo --id EVENT_ID
```

- For `recall-dual`, supply the local model port (1 to 65535) with `--port` or through the environment. `--query` and the optional `--context` each take up to 500 UTF-16 code units. For a model name or token, see the [configuration](local-recall.md#configuration) for `THEN_LATER_LOCAL_RECALL_PORT`, `THEN_LATER_LOCAL_RECALL_MODEL` and `THEN_LATER_LOCAL_RECALL_TOKEN`.
- `--layer` accepts `all` (default), `working`, `episodic`, `reflective`, `then` or `later`.
- For pretrained embeddings, set `--embed-port` and `--embed-model` together, or set `THEN_LATER_EMBED_PORT` and `THEN_LATER_EMBED_MODEL`. Use a service compatible with `/v1/embeddings`. For e5-style models, also set `--embed-query-prefix` and `--embed-text-prefix` (or `THEN_LATER_EMBED_QUERY_PREFIX` and `THEN_LATER_EMBED_TEXT_PREFIX`); they do much worse without them. Requests target `127.0.0.1`. Redirects, incomplete batches and changes in vector dimensions are rejected. If Node uses an environment proxy, add `127.0.0.1` to `NO_PROXY`.
- Dual-channel recall sends up to eight passages per batch. Recomputing vectors can be slow for a large library. Since 0.48, setting `THEN_LATER_EMBED_PORT` and `THEN_LATER_EMBED_MODEL` also enables [search by meaning in `memory_search`](connect.md#searching-by-meaning). Filling the cache sends unsealed text from across conversations, later thoughts, any cues you wrote (`recallCues`), any note left when an item was closed or set aside, and 200 fixed small-talk sentences to the embedding service. The cache is `meaning-vectors.v1.jsonl` in the memory directory. Read-only mode skips filling and writing it.

`memory-layers` returns `ok` and `items`. It takes the last eight entries by default. Use `--limit` to change that. Each entry has `id`, `sourceIds` and `fields`. Here is the output from the example before sealing. Your id and time will differ.

```json
{
  "ok": true,
  "items": [
    {
      "id": "exp_my8n9mqrrdxo",
      "sourceIds": [],
      "fields": [
        {
          "layer": "working",
          "source": "then.unfinished",
          "text": "Measure the base",
          "at": "2026-12-29T11:50:19.491Z"
        }
      ]
    }
  ]
}
```

`recall-dual` returns `status` (`related` or `unmatched`) and `items`. A match includes `route` (`event` or `fusion`) and one item with `id`, `layer` and `passages`. The passage contains the field path (`source`), a verbatim quote (`text`) and the time it was recorded (`at`). The item also has `speaker: 'user'` when the quote is something the user said. A miss has an empty `items` array and no `route`.

## How a question selects a layer

**For English questions, specify `--layer then` or `--layer later` to restrict the time of a reflection.** The automatic rules look for Chinese wording. For example, the Chinese equivalents of "Did I find it convenient at first?" and "What did I think later?" select `then` and `later`. Both English questions stay on `all` by default.

Questions about a place, person or procedure generally stay on the event search, even with words about feelings. One example is "Where did I put the chart I liked at first?"

When you ask about a specific phase, up to 160 characters each from the account and scene help resolve words like "it" or "that". The model selects an event first and a quote second. It may select an event with no reflection for that phase. In that case you get no result. Only thoughts and feelings from the requested phase receive passage numbers. The model's explanation is never saved as a memory.

## How the two searches work together

General questions first go through event verification in `premise` mode. A rule hit can supply the result directly. After a miss, the model can try again with the opening 20 UTF-16 code units of up to 60 accounts. A quote must still occur verbatim in a currently visible field.

If that fails, recall combines the two searches below. A query restricted to a specific layer or active memory triggered by a private message goes straight to this step.

1. Split visible fields into overlapping passages. The lexical search uses BM25 with the project's tokenization and Chinese synonym variants.
2. Search the passages independently by vector similarity. By default, word co-occurrence in the visible corpus supplies the vectors. Ranking uses cosine similarity. You can substitute the embedding service above. Rare words, small libraries and entirely new wording may offer too little shared context for the default vectors.
3. Each search keeps up to 20 distinct events. Reciprocal rank fusion combines their rankings. The local model selects from at most five candidates and checks the premise and supporting text. The result is one traceable quote or no match.

## Active memory

A private message or a wake event can bring an experience, reflection or unfinished item to mind. Messages use the candidate search and checks described above.

- A wake event cycles through open working memory items without calling the model.
- With turns processed in order, one conversation instance returns at most one item per turn and the same event at most once in 24 hours.
- A late result from an earlier turn is discarded if a newer turn finishes first.
- Recreating the host instance resets these limits.
- Only private conversations qualify.

Create one instance per owner conversation. Use the same function for incoming messages and wake events. Await each turn in order. The required `allows` callback should return a boolean synchronously, using the host's identity and persona checks. Here `memoryDir` points to `./demo/plugin-data/biomimetic-memory`. The host supplies the other variables. Use `lang: 'en'` for English labels. The default is Chinese.

```js
import { activeMemory } from 'then-later'

const onEvent = activeMemory.createActiveMemory(memoryDir, {
  chatKey: ownerChatKey,
  allows: row => hostCanRead(ownerChatKey, row),
  port: localJudgePort,
  lang: 'en'
})
const hint = await onEvent({ turn: turnNumber, trigger: 'message', text: incomingText })
if (hint.block) contextBlocks.push(hint.block)
```

Use `hint.block` only in the current turn's context. An empty block means stay quiet. `hint.reason` tells you why. Use increasing nonnegative safe integers for `turn`. Set `trigger` to `'wake'` or `'message'`. You can supply the previous topic in `context`. When the quote is something the user said, the block says so and the result includes `hint.speaker: 'user'`.

For MCP, bind the owner server to a separate data directory, set `THEN_LATER_LOCAL_RECALL_PORT` and start with `--owner true`. The host must call `memory_attention` on wake and on incoming messages. Supply `trigger` and an increasing `turn`. Put the message in `text`. The host decides how to deliver the result. Both events need to be connected for this to run automatically.

To try the reference host, set `THEN_LATER_LOCAL_RECALL_PORT` first. If you sealed the only unfinished item above, run `then-later unseal --data ./demo --id EVENT_ID`. From the repository root run `node examples/reference-host/host.mjs --active --data ./demo`. The reference host's prompts stay in Chinese. It wakes on startup and treats each ordinary input as a message turn. It skips items already shown in the last 24 hours. Enter `/quit` to exit.

## Limits and privacy

- A miss means this search found nothing. Leave missing details open.
- The default vectors come from the corpus. For very different wording, you may need a separate embedding service.
- A quote from a visible field may support only part of a question. Check the quote before answering a detail.
- The local review model receives the query, previous topic and candidate passages for review. An embedding service also receives the query, previous topic and visible passages searched in the layer, including background for resolving references. See [Privacy](local-recall.md#privacy).

## Run the evaluation again

From the repository root, run the following commands.

```sh
export THEN_LATER_LOCAL_RECALL_PORT=8081
node tools/eval-dual-recall.mjs v3
```

You can replace `v3` with `v4`, `smoke`, `layers` or `temporal`. The script checks the fixture digest and reports the expected and returned event for each question. Two consecutive HTTP 5xx responses from the review service count as an error. Set `THEN_LATER_EVAL_WORKERS` to 1 through 4 (default 1). Stay within the number of inference slots on your server. See the [development notes](../reports/layered-recall-zh.md) (Chinese) for results, case comparisons and design credits.

## Inspect misses and fit passages into context

Run `then-later recall --data ./demo --query "lighthouse at sea" --explain true` to see hits and a trace. `visible` counts records compared. Literal recall distinguishes no overlap, overlap below the threshold and hits cut by the limit. Hybrid and `verified` hits come from their own rankers. For rejected records, the terms and coverage come from a separate literal comparison. The read-only trace is available in the CLI and library.

Pass `excerptChars` (an integer of at least 80) to MCP `memory_recall` or library `injection.surface`. For `injection.surface` supply a private `chatKey` and message `text`. Long originals can then show just the relevant passages. If only a later note matches, the original starts at the beginning. The time, original thought and normally displayed later notes remain. The last line tells you to read the full text by id. By default you get the full original.

To assemble context yourself, import `renderHitsForContext` from `then-later`. Pass the hits and `{ query, budgetChars, excerptChars, lang: 'en' }`. The required `budgetChars` is a nonnegative safe integer. It counts JavaScript string length, including headings and separators. The function shortens excerpts first. If an entry still cannot fit, its id appears in `omitted`.

Pass recent messages in `history` to `injection.surface`. If the top hit's original text has a trimmed length of at least eight and appears in full in a single plain-text message, the turn returns an empty `block` with `reason: 'in-history'`.

## Find records that still need checking

If the question may assume something wrong or ask about a missing detail, pass `candidates: true` to `memory_recall`. Normal hits stay in `items`. Entries in `candidates` carry matching terms, evidence windows and `status: 'unconfirmed'`. Read the original by id with `memory_read` before deciding what it supports. Even a question about an event that never happened can share words with a record. Candidates are off by default. Automatic injection uses only normal hits.

The library offers `explainRecall(dir, query, opts)` and `recallWithCandidates(dir, query, opts)`. Both accept `asOf`, reject `includeSealed: true` and preserve the normal hits and order. Both are read-only and leave recall counts unchanged.

## Fact card sources

Set `provenance` on each card passed to `factStore.saveFacts`. Cards missing `kind` or `value` are skipped. From strongest to weakest, the sources are `user-confirmed`, `tool-observation`, `self-report` (the default), `reported`, `bot-inference` and `roleplay`. Merging the same fact keeps the stronger source.

`relevantFacts` normally hides roleplay and inferences. Use `includeInferred: true` to let inferences compete. Some categories, including names, depend on Chinese question patterns and may be missed in English. `renderFactsLine` labels inferences and reports from others.

## Browse experiences by day

Use `--from 2024-02-01 --to 2024-02-29` with CLI `read` or pass `from` and `to` to MCP `memory_read` or `selfExperience.readTimeline`. Each bound is inclusive and uses the record's `day`. You can supply either bound alone and combine the range with `id` and `asOf` (`--as-of` in the CLI). The limit applies after filtering.

Default reads omit sealed counts. In the full library view (`includeSealed: true` and a nonempty `reason` string), omitting `id` gives you `sealedHidden` for the whole snapshot, before date filtering and the limit. It excludes records first sealed after the snapshot.

## Keep group statements in their room

Set `groupToPrivate: 'owner-only'` on `conversationPrivacy.createAudience`. Supply a nonempty `ownerId` or even same-room access is denied. To let a group message leave its room, pass `{ ownerStatement: true }` to `permits(source, dest, meta)` only if trusted author information identifies the owner as the speaker. Without that information, the message stays in its group. Same-room persona restrictions still apply. Private messages cannot go to groups. The default policy is `'all'`.

## Token cache

Hybrid recall reuses tokens for identical text within the process. `THEN_LATER_TOKEN_CACHE_MAX` sets the maximum number of cached texts. The default is `20000`. Set it to `0` to disable caching. Edits and new later notes give the tokenizer new text to process. The cache is released when the process exits.
