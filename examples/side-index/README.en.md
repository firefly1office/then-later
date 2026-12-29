# A rebuildable side index

[中文](README.md)

Use this for repeated queries against a JSONL store in a long-running process. Requires Node 20 or newer. No packages or SQLite needed. Run the demo from the repository root. It removes its temporary store on exit.

```sh
node examples/side-index/host.mjs
```

Give each store its own private cache directory outside the memory directory. Reuse the instance.

```js
import { openIndex } from './examples/side-index/side-index.mjs'

const host = openIndex('./memory', './memory-cache', {
  onFallback: () => console.warn('Index unavailable. Queries will scan the store.')
})
host.add({ text: '灯塔下有只白猫', thought: 'A quiet evening' })
console.log(host.search('还记得灯塔吗？', 5))
console.log(host.search('猫'))
console.log(host.search('evening'))
```

## When the host reads the whole store

- The first `sync()` or search loads all currently visible records through core's `loadAll`, even with a valid disk index. Memory use grows with the store.
- `add` writes the record first, then syncs. Use core APIs for other writes. Each query checks file identity, size and timestamps before and after reading, including later notes, seals and withdrawals. A change triggers a full reload and rebuild. Sync blocks the thread. This works best for infrequent writes.
- **Call `host.sync()` after a withdrawal or seal** to refresh immediately. Otherwise the next search syncs automatically. The next successful sync replaces the old index and removes partial files. Delete unused caches yourself. The file contains a digest, numeric term hashes and positions in the visible view. Keep it private since terms can be guessed.
- The writer takes a lock, flushes a `.partial` file and renames it. Missing, incomplete or damaged indexes can be rebuilt from the records. Explicit sync throws on failure. Automatic sync reports failure through `onFallback`. A successful record write stands. Search falls back to core recall and propagates core read errors.

## Comparing results

The index takes the union of matching positions for Chinese characters, character pairs and whole English words. It preserves file order, with no early cutoff or candidate counts in the results. Core's default view handles identity, withdrawals, seals and references. Core filters candidates again with `dropMarked` and matches and ranks them with `literalRank`.

This example only supports read-only literal recall on the current default view. For questions about one character (“猫”, “猫呢？”, “还记得猫吗”), the host queries that character alone with `minOverlap: 0` and keeps core's coverage threshold. Replies such as “好吧” and words such as “酒吧” are searched as written. With no bigram score, recency breaks ties. Some conversational fillers are ignored. Paraphrases may miss. The example uses internal modules. Rerun the tests on upgrades and delete the index or bump the format version if tokenization changes.

## Synthetic short records

Windows, Node 24.21.0. Query times are median / maximum in milliseconds, excluding opening.

| Rows | Initial build | Disk | Full scan | Indexed | Peak RSS for indexed queries |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 100,000 | 1.43 s | 5.42 MiB | 429.25 / 618.77 | 14.55 / 32.58 | 494 MiB |
| 300,000 | 4.78 s | 16.25 MiB | 1,305.59 / 1,810.65 | 47.14 / 175.25 | 1,427 MiB |

At the same threshold, the top five IDs and their order matched for all 200 queries in each store, including eight empty results. With the default core threshold, 160 matched in each store. The remaining 40 were single Chinese characters, which return no hits by default. Opening with an existing index took 0.90 s and 4.98 s respectively.

## Reproduce the measurements

```sh
node examples/side-index/bench.mjs generate 100000
node examples/side-index/bench.mjs build DIR
node examples/side-index/bench.mjs scan DIR
node examples/side-index/bench.mjs index DIR
node examples/side-index/bench.mjs recall DIR 0 5
node examples/side-index/bench.mjs plain DIR
node examples/side-index/bench.mjs report DIR
```

Replace `DIR` with the system temp directory printed by the generator. Repeat with `generate 300000` and the new directory. The 300,000-row measurements used `node --max-old-space-size=1664`. Run one command at a time. Each `scan`, `index` or `plain` batch stops after the query crossing 38 seconds. Repeat until query 199. You can also pass a starting offset and count after the directory. Remove both temporary directories when finished.

Compare the first five IDs in order for 200 queries, including empty results. `scan` uses the same core ranker over all loaded visible rows. `index` includes version checks and candidate selection. Both time opening separately. `recall` also measures the first five queries with a fresh read per call. `plain` compares with the default core threshold, rerunning only queries whose wording or threshold changed. Peak memory is the largest process RSS across batches.
