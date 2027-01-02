# Connect your client

You can use Node.js 20 or later to run the MCP server on the same computer as your client.

Use `--profile compact` for five tools (detail, recall, read, write and revise). Use `--profile compact --readonly true` for just the first three. Setting reminders with `remindOn` or `remindWhen` requires the default `full` profile. With `--readonly true` alone, it still includes other tools such as `memory_search`.

In the full profile, supply the required `id` and boolean `sealed`, then add `dryRun: true` to `memory_seal` to preview sealing or unsealing. `sealed` is the requested state and `noop` indicates whether the operation would skip appending an event. The CLI accepts `--dry-run true` for both `seal` and `unseal`, for example `then-later seal --data <data-root> --id <id> --dry-run true`. Use the directory shown in the server's startup log. Without `--data`, the CLI may open a different store and report that the ID was not found. The actual operation checks the current state again.

Stdio supports MCP 2024-11-05, 2025-03-26 and 2025-06-18. Streamable HTTP supports the latter two via POST only. Legacy HTTP+SSE is unavailable.
Only 2025-03-26 accepts batches. Stdio uses the negotiated version. HTTP defaults to 2025-03-26 when `MCP-Protocol-Version` is absent. Notifications receive no reply.
On HTTP, initialization returns an `Mcp-Session-Id`. Send it back so the waking block, reminders, turns and failure counts are kept separately for each client. An ID keeps working after a service restart or a day without use, with those counts starting over. Calls without a session ID also work and share one set.

## Stdio

Add an MCP server named `then-later`. Choose **Stdio**, enter `npx` as the command, then enter `-y` and `then-later-mcp` as two separate arguments. You can leave the working directory blank. The equivalent terminal command is `npx -y then-later-mcp`.

`then-later-mcp` is the MCP server from `then-later` under its own name, and both packages share the same version. The library was formerly called whale-memory; configurations written back then keep working, see [what changed](renamed.md).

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

Which file this goes into depends on the client (checked against each vendor's own documentation in December 2026). If the file already lists other servers, add only the `then-later` entry and keep the rest.

| Client | File | Notes |
| --- | --- | --- |
| Claude Desktop | Settings → Developer → Edit Config opens it. Windows: `%APPDATA%\Claude\claude_desktop_config.json`; macOS: `~/Library/Application Support/Claude/claude_desktop_config.json` | Quit the app completely after saving, then reopen it |
| Cursor | For every project: `~/.cursor/mcp.json`; for one project: `.cursor/mcp.json` inside it | Its documentation lists `type` as required. If the server does not connect, add `"type": "stdio",` above `"command"` |
| VS Code (Copilot) | For every project: `~/.copilot/mcp-config.json`; for one project: `.mcp.json` in the project root | Add `"type": "stdio",` and `"tools": ["*"],`. The older `.vscode/mcp.json` uses `servers` as its top-level key, so this block cannot be pasted there as is |

`~` is your home folder; on Windows that is `%USERPROFILE%`.

If your Windows client cannot launch `npx`, use `cmd` with the arguments `/c`, `npx`, `-y`, `then-later-mcp`. Once connected, look for `memory_read` in the tool list.

Tool arguments are checked against the types in the tool list. A wrong type usually returns an error that names the expected type. For a typo such as `limti`, check `tools/list` for the accepted fields. MCP also accepts strings for `feeling` and `refs`. Over MCP, `memory_read` treats both `null` and `{"limit":null}` as omitted arguments. The local HTTP endpoint for `memory_read` returns 400 for both. Over MCP, `memory_search` still returns `SEARCH_ARG_INVALID` for `{"query":"harbor","limit":null}`.

When the same tool fails repeatedly with the same arguments, the third and subsequent error responses include the count in `repeatFailures`. Use the error message to adjust the arguments or stop retrying.

### Using a source archive

Use `node` as the command and supply one argument, the full path to `packages/core/bin/mcp.mjs` inside the extracted folder. You can leave the working directory blank. In JSON, double each backslash, for example `"D:\\apps\\then-later\\packages\\core\\bin\\mcp.mjs"`.

## Data location

Keep your data **outside the program folder** so you can replace the program at upgrade time. New installations create `~/.then-later/data` (`%USERPROFILE%\.then-later\data` on Windows). If the working directory already contains `data/plugin-data/`, the server continues using that `data` directory. Otherwise it prefers the home store with memories, checking `~/.then-later/data` before `~/.whale-memory/data`. It does not merge the stores.

You can set `THEN_LATER_DATA_DIR` or append `--data` and the absolute path to your data root as separate arguments. This is the directory containing `plugin-data`. The command-line setting takes precedence. Without it, conflicting `THEN_LATER_DATA_DIR` and `WHALE_DATA_DIR` paths cause an error. The startup log on stderr shows the resolved path. To move existing memories, stop the server, copy the entire data root, then change the configuration and reconnect.

### Upgrading and rolling back

Before going back to 0.51.0 or earlier, check for items written with `remindOn`. Older versions ignore the date and may bring them up early.

Going back to 0.52.0 loses nothing. Cues (`recallCues`) and closing notes written by 0.53.0 stay in the files and work again when you return. While you are on 0.52.0, cues have no effect, and a few places again mention a plan without the “cancelled” you wrote when closing it. With an embedding service, 0.52.0 removes the vectors of cues, closing notes and the 200 small-talk sentences the next time it fills in vectors, so they are computed once more when you come back. If you set prefixes, the vectors of the records themselves are discarded too, and the whole library is recomputed once on 0.52.0 and once more when you return.

If your host calls the library directly and stores what it returns, query again after upgrading. `selfMemory.recall` and `loadExperiences` keep every old field and may add `laterNotes` or `sameTextLater` when there are later thoughts, so read the fields you need instead of comparing whole JSON values. Query again as well after something is cancelled, sealed or withdrawn, or when the audience changes. `sameTextLater` belongs to a different record, so clearing a cache by the main ID alone would miss it.

## Streamable HTTP

> For Python’s `ThenLaterHTTP`, use the [local JSON service](service.md) at `http://127.0.0.1:7411` by default. The `/mcp` address below returns 404 for this client.

Run `npx -y then-later-mcp --http 7777` and keep it running. Select **Streamable HTTP**, enter `http://127.0.0.1:7777/mcp`, and copy the `Authorization: Bearer …` header from the startup log. The service accepts loopback addresses only. You can also specify `--http 127.0.0.1:7777`.

You can supply a token file with `--token-file <path>` or set `THEN_LATER_MCP_TOKEN`. Use visible ASCII characters without spaces. The file takes precedence. With neither option, the server generates and reuses a token in `mcp-token` next to the data directory (by default `~/.then-later/mcp-token`). If the client cannot set headers, you can append `?token=<URL-encoded-token>` as a fallback. Treat that URL as a password because client history and logs may retain it.

## Local model routing

To enable `memory_recall_local` in the full profile, set `THEN_LATER_LOCAL_RECALL_PORT` to your llama.cpp `llama-server` port or router port. Set `THEN_LATER_LOCAL_RECALL_MODEL` to the model alias if the router needs one. Each chat request then includes that alias. Set `THEN_LATER_LOCAL_RECALL_TOKEN` if the inference service requires a bearer token. You can use llama-swap or the built-in `llama-server` router. It must forward `grammar`, `logprobs` and structured JSON output settings to `llama-server`. For stdio, set the variables in the client and reconnect. For HTTP, set them in the terminal before starting the server. The model token is separate from `THEN_LATER_MCP_TOKEN`. It is sent only to the configured model port.

## Searching by meaning

`memory_search` matches wording only by default. If this machine runs an embedding service that speaks `/v1/embeddings` (Ollama, llama-server and the like; the endpoint uses `127.0.0.1`), set `THEN_LATER_EMBED_PORT` and `THEN_LATER_EMBED_MODEL`, for example `11434` and `bge-m3`, and wording and meaning each count for half of the ranking (0.48+). The old names `WHALE_EMBED_PORT` and `WHALE_EMBED_MODEL` still work. Set both, because with only one, search stays on wording and the startup log says so. `memory_recall_dual` reads the same two variables, so **if you already set them for it, `memory_search` starts using them after the upgrade**.

- It writes one more file, `meaning-vectors.v1.jsonl`, to the memory directory: roughly 15 MB for 10,000 short records without later notes at 1,024 dimensions. It omits the original passages, but it gives away the gist, so guard it like the records themselves.
- The service receives queries, and searchable passages needing vectors across conversations, including later thoughts, any cues you wrote (`recallCues`) and any note left when an item was closed or set aside, plus 200 fixed small-talk sentences used to set the line. Sealed records and assistant messages are skipped. If it forwards to an outside one, you are sending all of that out. If you turned on Node's `NODE_USE_ENV_PROXY` and have a proxy set, list `127.0.0.1` in `NO_PROXY`; otherwise the text may go through the proxy first.
- If you want neither, leave the variables unset.
- Before a search, missing passages this search can see are filled in, up to 27 of them, with a wait of about 2 seconds; the rest, including other conversations, follow in the background. If you seal a record later, its lines are removed the next time passages are filled in, which does not happen with `--readonly true` or while the service is off. A search can use vectors as soon as its own passages are ready. If you quit halfway, the next search can resume from saved batches.
- A passage the service finds too long is cut in half and tried again, down to 200 characters, so its vector covers only the beginning. On a later fill, a longer sample can trigger recomputation.
- If the service does not answer in about 2 seconds, or returns vectors that cannot be used, that search goes by wording, and the service normally gets a one-minute pause. A late answer can end the pause early.
- With `--readonly true` nothing is filled in or written; vectors that are already there are still used and the query is still sent to the service.
- If two programs share one memory directory, spell the model name exactly the same in both, and set the same prefixes. With `bge-m3` in one and `bge-m3:latest` in the other, alternating writes can make them repeatedly rebuild the vectors.
- Ollama unloads a model after five idle minutes by default, and loading it again can take longer than 2 seconds. If you search only now and then, set `OLLAMA_KEEP_ALIVE` to something longer.

The result gains `vectors`: `{ used: true }`, or `{ used: false, reason }`. The reasons are `missing` (`missing` also says how many original passages have no vector yet; if it never drops, check for read-only mode and service limits), `language` (the model does not know the language of the question; any Chinese character makes it Chinese, everything else counts as English), `service` (no answer in time, or unusable vectors), `model` (the stored vectors come from another model; they are recomputed at the next search, or by a server that may write if this one is read-only), `line` (no word matched, and the small-talk vectors that set the line are not all there yet; try again shortly. A read-only server does not fill them in, so one that may write has to; if it never goes away, check whether the service refuses one of the sentences), and `no-hit` (this search can see no records at all). `{ used: true, wording: false }` means no word matched and the search went by meaning; only records that are similar enough are returned, so check `status`.

Tested with bge-m3, the one we recommend. multilingual-e5-small finds more in both Chinese and English when each record is one event; for conversations stored line by line it does not help. Do not use an English-only model on Chinese memories. The first time you use a model, it is tested on ten pairs of short sentences per language that mean the same thing; questions in a language it does not know are ranked by wording alone. This only catches models that do not know the language at all; it was tried with bge-m3, multilingual-e5-small and all-MiniLM.

For e5-style models, also set `THEN_LATER_EMBED_QUERY_PREFIX=query: ` and `THEN_LATER_EMBED_TEXT_PREFIX=passage: `; they do much worse without them. If no word matches, only records that are similar enough are returned, and the text says they were found by meaning.
