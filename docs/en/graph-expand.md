# Graph expansion in recall (`graphExpand`)

English (this page) · [中文](../graph-expand-zh.md)

When recall finds an experience, it can also return records already connected to it. They may be records it cites, ones you linked later or others in the same chapter.

**Off by default.** Omitting `graphExpand` or setting it to `false` leaves ordinary recall unchanged.

## When to use it

Use this if your character writes `refs`, links experiences afterwards with `linkExperiences` or gives names to stretches of time. Treat the extra records as leads. A connection alone tells you little about whether they answer the question.

With few references, links or chapters, there is little to add.

## Turn it on

Start with an empty `./memory` directory. `linkExperiences` requires a `reason`.

```js
import { graphExpand, selfExperience } from 'then-later'

const dir = './memory'
const a = selfExperience.addExperience(dir, { text: 'I finished the lighthouse chapter at night. The keeper stayed awake all night.', thought: 'He was waiting for someone.' })
const b = selfExperience.addExperience(dir, { text: 'I picked up a seashell on the beach. It had a crack in it.', thought: 'Like a sentence left unfinished.' })
selfExperience.linkExperiences(dir, { from: a.id, to: b.id, reason: 'Both left me waiting for the rest.' })

const baseHits = selfExperience.recall(dir, 'lighthouse keeper', { limit: 5 })
// Only a

selfExperience.recall(dir, 'lighthouse keeper', { limit: 5, graphExpand: true })
// [a, b]. The extra record b has via: { seeds: [a.id], seedCount: 1, kind: 'link' }
```

`via` explains why each extra record came up.

| Field | Meaning |
| --- | --- |
| `seeds` | The ids of all base hits that point to this record, in rank order |
| `seedCount` | The number of those base hits |
| `kind` | The strongest connection, in order of priority `refs` > `link` > `chapter` |
| `view` | Present only in the full view, with the value `full` |

## What counts as a neighbor

Expansion follows recorded connections. It never infers a link from similar wording.

| Kind | Source | Direction | What connects the records |
| --- | --- | --- | --- |
| `refs` | `then.refs` | Both ways | An experience cites another when it is written |
| `link` | `link-events.jsonl` (`from`, `to`, `reason`) | Both ways | A link added afterwards |
| `chapter` | `chapter-events.jsonl` | All members | The records fall in the same named stretch of time. The record's `day` must fall between `from` and `to` inclusive. An omitted `to` leaves the chapter open. Chapters can overlap |

**One hop only.** With dense connections, following a neighbor's neighbors could bring back much of the library.

## How many records and in what order

Expansion fills only the places left under `limit`. It appends the extra records after the base hits.

```text
Base hits       [s1, s2]       limit = 5, three places left
Added records   [c1, c2, c3]   follow s1 and s2
```

The base hits keep their contents and order. With no base hits there are no seeds. If the list is already full, nothing is added.

The extra records are ranked by these criteria, in order.

1. More distinct seeds first.
2. Better rank of the highest-ranked seed first. A link from hit 1 beats a link from hit 9.
3. Newer `at` first, then ascending `id` for ties.

**Only base hits count as recalls.** With `mark: true`, only those hits go into `recall-events.jsonl`. Following a connection leaves the neighbor's `recalls` count unchanged.

## Boundaries

- **Sealing.** The graph excludes sealed records and references or links to them by default. To read the full view, pass both `includeSealed: true` and a nonempty `reason` string to `selfExperience.recall` or `selfExperience.loadAll`. Omitting the reason raises `SEALED_REASON_REQUIRED`.
- **`asOf`.** The graph uses the rows from `selfExperience.loadAll(dir, { asOf })`. A neighbor written after that date cannot appear. You cannot combine `asOf` with `mark: true`.
- **`backend`.** The `file` and `sqlite` backends give the same expansion when they read the same records and events.
- Missing references and rows marked `duplicateOf` are skipped. For each id, the graph keeps the first eligible row.
- Combining expansion with `ranker: 'verified'` throws an error.
- With `hybrid` or `embed`, the chosen ranker finds the base hits first. Expansion then adds neighbors.

## Call the graph functions directly

The functions in `graph-expand.js` do no file I/O. They take rows in the form returned by `loadAll`.

```js
// Continue the example with the same dir, a and baseHits.
const rows = selfExperience.loadAll(dir)
const graph = graphExpand.buildAdjacency(rows) // { byId, edges, chapters, rowChapters }
graphExpand.neighboursOf(graph, a.id) // [{ id, kind }] for one hop
graphExpand.expandHits({ rows, hits: baseHits, limit: 5 }) // only the additions, each with via
```

## Limits

- A neighbor can be unrelated to the question. Show it as a lead and check the original before using it.
- A chapter with hundreds of entries can fill many places. There is no per-chapter cap beyond the ranking and overall limit. You can trim the additions yourself.
- The graph is built on demand when there are both base hits and open places. Performance with tens of thousands of records has not been measured.
- In the full view, expansion can return sealed records. With the pure functions, first read the full view, then pass `includeSealed: true` to `buildAdjacency` or `expandHits`.

## Credits

The design draws on graph expansion in Lysmor (AGPL-3.0). No code was copied. See the [credits](attribution.md) and the [evaluation and mutation tests](../reports/graph-expand-zh.md) (Chinese).
