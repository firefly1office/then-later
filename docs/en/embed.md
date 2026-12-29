# Use model embeddings with `ranker: 'embed'`

English (this page) · [中文](../embed-zh.md)

`recall` can rank matches by embedding similarity. Supply a synchronous function that takes text and returns a `Float64Array`. The repository has an Ollama adapter that fetches embeddings asynchronously and provides a synchronous cache lookup.

Embedding ranking is off by default. Omit `ranker` for literal matching, which uses neither embeddings nor the network.

## When to use it

- Try embeddings when users describe an experience in different words and you want another way to rank matches.
- Run an embedding model, such as bge-m3 in a local Ollama installation, or supply your own vectors.
- For some tolerance of synonyms without an external model, try `ranker: 'hybrid'`. It uses BM25, character n-grams and a small synonym table.

## Warm the cache, then recall

The adapter fetches vectors over HTTP and writes them to a cache. `recall` uses a synchronous function that reads from the loaded cache. Run this example in a disposable directory with Ollama and the model already available.

```js
import { selfExperience } from 'then-later'
// Point this relative import at the file in your repository checkout.
import { probe, warmEmbedCache, makeCachedEmbedder } from './tools/ollama-embed.mjs'

const dir = './memory'
const cache = './embed-cache.jsonl'
const info = await probe()
if (!info.available) throw new Error('Embedding model unavailable: ' + info.reason)

selfExperience.addExperience(dir, { text: 'I read a book about a lighthouse keeper' })
const rowText = (r) => [r.then.text, r.then.quote?.text, (r.later || []).map((l) => l.thought).filter(Boolean).join(' ')]
  .filter(Boolean).join(' ')
const query = 'lighthouse keeper book'
await warmEmbedCache({
  texts: [...selfExperience.loadAll(dir).map(rowText), query],
  file: cache,
  model: info.model,
  dim: info.dim
})

const emb = makeCachedEmbedder({ file: cache, model: info.model, dim: info.dim })
const hits = selfExperience.recall(dir, query, { ranker: 'embed', embed: emb.embed, embedKind: emb.kind })
console.log(hits[0]?.embedKind)
```

With the default model name and a simulated Ollama response, this printed:

```text
ollama:bge-m3
```

- Pass both `embed` and the actual `embedKind` for model embeddings. If you omit the label, hits use the stub label. You can also override the label while using the stub. The label comes from the caller.
- Warm exactly the strings that recall will look up. For each experience, join `then.text`, `then.quote.text` and the `thought` from each later note with spaces, skipping empty parts. For a query, normally use the query itself. When `context` is nonempty and the query has at most one content unit, warm `context + ' ' + query`. If context is an array, `recall` drops empty entries and joins the rest with spaces first. Coverage counts whole English words and considers individual Chinese characters and their neighbors.
- A missing string causes `EMBED_CACHE_MISS`. The cache lookup never falls back to the stub. Warm new queries and changed experience text before recall.
- A candidate must have enough **literal coverage** before embeddings can affect its rank. For example, `beacon caretaker` returned no hits for the example record even when the supplied vector function returned the same vector for every string. Turning on `graphExpand` can add linked records after ranking. See [Graph expansion](graph-expand.md).

## The stub and model embeddings

Without an `embed` function, `ranker: 'embed'` uses a deterministic character n-gram hash stub and makes no network requests. The stub exercises the ranking path. Its scores give no evidence of semantic matching.

| Hit field | Stub by default | Ollama adapter |
| --- | --- | --- |
| `embedKind` | `stub:char-ngram-hash` | `ollama:bge-m3` (`'ollama:' + model name`) |
| `embedScore` and `embedCover` | Present | Present |

Show the actual `embedKind` in your UI or logs so readers can tell the two apart.

`ranker: 'hybrid'` also accepts an `embed` function. With one supplied, it tries a semantic fallback when literal matching and passage checks find nothing. It embeds individual passages and later notes. With context it also embeds `context + '，' + query`, using the full-width comma shown here. The whole-record cache recipe above does not cover those inputs.

## Ollama adapter

`tools/ollama-embed.mjs` comes with the repository checkout. The npm package does not include it. The adapter has no dependencies and uses Node's built-in `fetch` (Node 18+). The default URL is `http://127.0.0.1:11434`, and the default model is `bge-m3`. If you have Ollama and need to download the default model, run `ollama pull bge-m3`. Set `OLLAMA_URL` or `OLLAMA_EMBED_MODEL` to change the defaults. The adapter calls `/api/embeddings`.

```sh
node tools/ollama-embed.mjs probe
node tools/ollama-embed.mjs warm --texts=texts.json --cache=embed-cache.jsonl
```

Both commands accept `--model=bge-m3` and `--url=http://127.0.0.1:11434`. For `warm`, put an array of strings in `texts.json`. You can also pass `--dim` with the dimension reported by `probe`. A successful command exits with 0. An unavailable probe exits with 1, and a warming error exits with 2. The CLI's explanatory lines are currently in Chinese.

For example, with the simulated two-dimensional response and a fresh cache, warming `["lighthouse keeper","lighthouse keeper","late boats"]` printed:

```json
{"requested":3,"cached":0,"written":2,"total":2,"model":"bge-m3","dim":2}
```

| Function | Behavior |
| --- | --- |
| `probe({ url, model })` | Checks the service and measures the length of a returned vector. Returns `{ available, model, dim, url, hasModel, models, reason? }`. If the service cannot supply a vector, it returns `available: false`, `dim: null` and a `reason`. |
| `warmEmbedCache({ texts, file, url, model, dim })` | Warms the required cache `file`. Requests each distinct uncached string once per call. Returns `{ requested, cached, written, total, model, dim }`. |
| `embed(texts, { file, url, model, dim })` | Accepts a batch of texts and reuses any vectors in the content hash cache. `warmEmbedCache` calls it. |
| `makeCachedEmbedder({ file, model, dim })` | Requires `file`. Returns `{ embed, kind, model, dim, size, bad, missing(text) }`. Its synchronous `embed` looks up vectors in the loaded cache. |
| `readCache(file)` / `writeCache(file, entries, opts)` | Read or write the cache directly. |

Pass the measured `dim` after probing so a mismatch stops cache warming.

## Cache and failures

- The cache key is the first 32 hexadecimal characters of `sha256(model + '\n' + text)`. Vectors are rounded to six decimal places when written. The file is JSONL, with one entry per line, and writes replace it atomically. Use a separate cache file when changing models.
- Cache warming throws `EMBED_DIM_MISMATCH` before writing if vectors used by that call disagree in length or with the specified `dim`. `makeCachedEmbedder` checks all valid rows when it loads the cache.
- `embed` and the synchronous lookup reject NaN, Infinity and zero vectors with `EMBED_BAD_VECTOR`. Accepted vectors are scaled by their largest component and then normalized. A vector whose norm is within `1e-6` of 1 is returned unchanged.
- When a vector cannot be fetched, `probe` returns `available: false`. While warming, an unavailable service or an HTTP error on the embedding request causes `EMBED_UNAVAILABLE`. A JSON response without a nonempty vector array causes `EMBED_BAD_RESPONSE`. Warming checks that the service is up even if every needed vector is already cached. In that case, it skips requests for embeddings.
- The cache reader counts bad lines and keeps usable ones. Examples include invalid JSON, a dimension that disagrees with the array length and NaN components. You can rebuild the cache by warming it again with a fresh file.
- The dimension checks matter because the cosine helper otherwise returns 0 for vectors of different lengths.

## Privacy

The cache is plaintext. Vectors can reveal information about what the memory text means. Keep the cache as private as the memory text.

## Limits

- Evaluate the model with your own data, in the languages you use. The linked evaluation gives no bge-m3 result for `recall`.
- The adapter has no write lock. If two processes warm the same cache at once, the last writer may overwrite the other's updates.
- Writes to memory do not update this cache. Each recall looks up the query and every candidate that passes the literal coverage gate. When the combined text changes, warm it again and construct a new cache lookup.
- There is no vector store or index. Keeping tens of thousands of vectors in memory can be costly.
- This guide covers `recall`. [Search past conversations](../../README.en.md#search-past-conversations) covers `searchMemory`, which maintains its own vectors in a separate format.
- The adapter calls Ollama's older `/api/embeddings` endpoint. It has no support for the newer `/api/embed`.
- For a service that speaks `/v1/embeddings`, see [Layered recall](layered-recall.md) and [Local recall](local-recall.md).
- See the [embedding evaluation notes](../reports/embed-zh.md) (Chinese) for the evaluation switches and results. Use `node tools/eval-v2.mjs --ranker=embed --embed-cache=<file>` for a warmed cache or `node tools/eval-v2.mjs --ranker=embed --embed-live` for a live probe.
