# Check recall with a local model

English (this page) · [中文](../local-recall-zh.md)

Without a previous topic, ordinary `recall` defaults to literal matching. It is fast and needs no model. Hybrid recall also uses a small table of Chinese synonyms. If you want a local model to check whether a candidate passage answers the question, use `recall-local`.

This feature is **experimental, optional and off by default**. It is read-only. It leaves memories and recall counts unchanged.

## When to use it

- People often rephrase questions, such as "Where did that sound come from?", and literal matching misses them.
- You want a closer check against similar events and can afford extra requests. A single query can make several.
- Your machine can run a local model of about 4B parameters. You are comfortable sending the query and candidate text to a local process. See [Privacy](#privacy).

If speed matters most, you have no GPU or the library is small, try ordinary recall first.

## Start llama-server

Use a local service that supports the OpenAI `/v1/chat/completions` endpoint and the decoding options your review mode needs. This example uses `llama-server` from llama.cpp. Substitute your own model file.

```sh
llama-server -m Qwen3-4B-Q4_K_M.gguf --alias recall-judge \
  --host 127.0.0.1 --port 8081 --no-webui --reasoning off \
  -ngl 99 -c 8192 -np 4 --flash-attn on
```

- Listen only on `127.0.0.1`. Requests target IPv4 loopback and reject redirects. If Node uses an environment proxy, add `127.0.0.1` to `NO_PROXY`. Otherwise the text and token may pass through the proxy.
- Each inference slot (`-np`) needs room for the whole request. An input that exceeds the context window may fail. For an HTTP error, the caller gets the status code without the service's error body.
- If several models share a port through llama-swap or the built-in `llama-server` router, forward `grammar`, `logprobs`, `top_logprobs` and structured JSON output settings (`response_format`) unchanged. Dropping any of these settings makes the check unreliable.

## Configuration

| Environment variable | What to set |
| --- | --- |
| `THEN_LATER_LOCAL_RECALL_PORT` | An integer from 1 to 65535. A valid port enables `memory_recall_local` in the full MCP profile and supplies the CLI default for `--port` |
| `THEN_LATER_LOCAL_RECALL_MODEL` | Model name or alias as configured in the router. You can leave it empty for a single model |
| `THEN_LATER_LOCAL_RECALL_TOKEN` | The bearer token if required. Enter just the token |

The client attaches the token only when the destination port matches `THEN_LATER_LOCAL_RECALL_PORT`. Overriding `--port` with a different port leaves the token out. Each old `WHALE_` variable still applies if the corresponding `THEN_LATER_` variable is unset or blank.

## Command line

Start the model service first. Use an empty `./demo` directory for this fictional experience.

```sh
export THEN_LATER_LANG=en
export THEN_LATER_LOCAL_RECALL_PORT=8081
then-later write --data ./demo --text "During the move, June left the jingling trinket on the windowsill."
then-later recall-local --data ./demo --query "Where did June leave the jingling trinket?"
```

| Option | Meaning |
| --- | --- |
| `--query` | What to look for. Up to 500 UTF-16 code units. A missing or blank query returns no match |
| `--context` | Previous topic in the same conversation, for follow-ups like "that one" or "what happened next?". Up to 500 UTF-16 code units |
| `--review` | Review mode. Defaults to `grounded` |
| `--limit` | Maximum number of results, 0 to 10. Defaults to 3 |
| `--as-of YYYY-MM-DD` | Only what had been written by the end of that day. Seals apply as they stand now |
| `--port` / `--model` | Override the environment. Supply the port here or in the environment |

On success the CLI includes `ok: true`. The `status` is `related` or `unmatched`. Each entry in `items` has an `id`, a `method` and `passages`. A `verified` hit came from the rules. The model supplied a `local-model` hit. Each passage gives the field path in `source` and a verbatim excerpt in `text`. An item also has `speaker: 'user'` when the excerpt is something the user said (the host wrote `state.speaker: 'user'`): the "I" in it is the user, not the character. The text sent to the model carries the same label.

Here is one CLI result. The local test service declined to select a candidate. The rules still found the record. Your id will differ.

```json
{
  "ok": true,
  "status": "related",
  "items": [
    {
      "id": "exp_my8n9nwyz8g1",
      "method": "verified",
      "passages": [
        {
          "source": "then.text",
          "text": "During the move, June left the jingling trinket on the windowsill."
        }
      ]
    }
  ]
}
```

**A related experience may support only part of the question.** Check the actual passages before answering a detail. An empty result means this search found nothing. Leave missing details open.

## Review modes

Except for `event`, each mode keeps the hits the rules can verify. The model can add at most one more within the limit.

| Mode | What it does |
| --- | --- |
| `grounded` (default) | The model chooses one event from up to five candidates and checks the premise separately. An added hit needs a quote found verbatim in the record |
| `contrast` | Adds a check to `grounded`. The model describes what happened and looks for unsupported parts of the question. This stricter check can leave more queries unanswered |
| `premise` | If places remain, a record sharing at least two uncommon Chinese characters with the question can enter the pool. The model identifies the missing detail, the action the question assumes and what the record says, then selects a supporting passage. It allows more rephrasing. Some Chinese questions about who did something or whether it happened trigger an extra event comparison |
| `event` | The model compares dates and excerpts to distinguish similar events, then checks the selected record separately. It returns **at most one** result even with a higher `--limit` |

Start with `grounded`. For rephrased questions, try `premise`. It was tuned on the project's own fictional questions and has had no independent acceptance test. It found more on some sets, but it can confuse similar events. For example, it matched a question about a deep-sea submarine to a museum's deep-sea exhibit. If a wrong answer costs more than a miss, test on your own data first. Use `contrast` for a stricter check. See the [comparison with grounded](../reports/local-recall-zh.md) (Chinese).

## Dual-channel recall

`recall-dual` checks the event first for a general question. If that fails or you narrow the search to a layer, it searches the same passages by wording (BM25) and by vector similarity. It combines the rankings and asks the local model to check the evidence. You can also separate original thoughts from later reflections. See [Layered recall](layered-recall.md).

```sh
then-later write --data ./demo --text "I picked up the lamp at the exhibition hall." --unfinished "Measure the base"
then-later recall-dual --data ./demo --query "What still needs doing with the base of the lamp at the exhibition hall?" --layer working
```

Both commands for recall take `--port`, `--model`, `--query`, `--context` and `--as-of`. `recall-dual` rejects `--review` and `--limit`. It accepts `--layer` (`all`, `working`, `episodic`, `reflective`, `then` or `later`). Set `--embed-port` and `--embed-model` together for your own `/v1/embeddings` service. For e5-style models, add `--embed-query-prefix "query: "` and `--embed-text-prefix "passage: "`. Without an embedding service, vectors come from word co-occurrence in the library. Checking candidates still uses the local model.

## MCP

With `THEN_LATER_LOCAL_RECALL_PORT` set, the full profile offers the read-only `memory_recall_local` tool. It requires `query`. Optional arguments are `context`, `limit`, `review` (`grounded`, `contrast`, `premise` or `event`) and `asOf`. Starting as the owner (`--owner true`) also enables [`memory_recall_dual` and `memory_attention`](layered-recall.md).

`memory_recall_local` does not filter by conversation key. Hosts must keep different users' data directories separate. For stdio, set the variables in the client's environment settings. For HTTP, set them in the terminal that starts the memory server. See [Connect your client](connect.md).

## Library

```js
import { recallLocal } from 'then-later'

const memoryDir = './demo/plugin-data/biomimetic-memory'
const result = await recallLocal(memoryDir, 'Where did June leave the trinket?', {
  port: 8081,
  context: 'We were talking about the move',
  review: 'grounded',
  limit: 3
})
// result.status: 'related' | 'unmatched'
// result.items[i]: { id, method, speaker?, passages: [{ source, text }] }
```

This is an asynchronous, read-only call. Pass `port` explicitly. Both `query` and `context` have a limit of 500 UTF-16 code units each.

## What stays unchanged

- Sealed and withdrawn experiences are excluded. The library checks visibility before and after model calls and drops material sealed during inference.
- The call leaves memories and recall counts unchanged.
- Ordinary `recall` and automatic injection by the host keep their existing settings.

## Limits

- The first pass in `grounded`, `contrast` and `premise` takes up to five candidates. Each contributes its first eight nonempty fields, up to 400 UTF-16 code units per field. Long text or later notes may be missing from the input.
- `event` compares up to eight candidates. Each preview has up to five passages, at most 180 characters each and 260 in total. The check on the selected record can also use an open unfinished item.
- In the library, `premise` with `deep: true` can try again after a miss. It screens the opening 20 UTF-16 code units of up to 60 records.
- Scores are compared with thresholds. They do not tell you how likely an event is to be true. A genuine quote may still describe a different event.
- English output leaves the model prompts in Chinese. English-only questions do not trigger the extra Chinese character matches or the Chinese rules for an additional comparison. The rules catch some explicit sequences of actions, lasting effects and tool use. They can miss a real event described in different words.
- Latency depends on hardware, the model and its queue. Each model request has a two-minute timeout.
- Service errors reach the caller as errors. An empty result has a different meaning.

## Privacy

**For review, the local process on the selected port receives your query, any previous topic you supplied and excerpts from candidate records.** Use a service you trust. Check the token and proxy settings above. The project ships no model weights.

## Run the evaluation again

From the repository root, run the fixed fictional questions against your own model.

```sh
node tools/eval-local-recall.mjs --port=8081 --split=v3 --review=grounded --check
```

- Built-in `--split` values are `dev`, `holdout`, `v3`, `pairs` and `smoke`.
- With `--check`, use `--review=grounded` (default), `contrast` or `premise`. Add `--prod` to score the `recallLocal` entry point (`limit: 10`, `deep: true`). This also allows `event`.
- Without `--check` the default review is `binary`. You cannot combine it with `--check`.
- For `--split=external` also supply `--prod`, `--fixture=<path>` and `--sha256=<file digest>`.
- `--check` counts a hit if the expected event appears in the result list. It exits with code 1 if fewer than 90% of positive cases hit or any negative case returns a record.
- `--trace=<new file path>` saves per-question diagnostics. It will not overwrite an existing file.

See the [development notes](../reports/local-recall-zh.md) (Chinese) for baselines, changes and observed false recalls.
