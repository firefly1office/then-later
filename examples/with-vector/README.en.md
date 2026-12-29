# Use it with a vector store: others find, it tells

[中文](README.md)

This example splits the work:

- The vector store decides which entry may be relevant. Here it builds 64-dimension vectors locally from character pairs and calls no model.
- then-later tells what she thought at the time and how that changed later.

```sh
node examples/with-vector/host.mjs
```

For real use, replace `vector-store.mjs` with pgvector, sqlite-vec, Chroma or anything else. The example's `search` returns an array of `{ id, score }`. `score` is only printed; entries are fetched by `id`.

Full notes, in Chinese: [docs/archive/composition.md](../../docs/archive/composition.md).
