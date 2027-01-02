# Look up past conversations in the CLI

Use `recall` for what comes to mind in conversation and `search` (experimental) to look up past events. Existing commands still work. Use `memory --diary true` to include diary entries.

```sh
then-later search --data ./data --query "What color was the folding umbrella?" --lang en
```

Point `--data` at the directory containing `plugin-data/`. The query can be up to 500 characters.

- `--who Lin,Jo` requires both people to have been present. Use the names as recorded.
- `--as-of 2026-03-01` includes the entire local day. You can also give a timestamp with a time zone.
- `--limit` accepts 1 to 20 groups and defaults to 10.
- `--max-chars` limits `text` to 2000–64000 characters. The default is 16000 for `--lang zh` and 32000 for `--lang en`.

Search matches words without using vectors. Like `memory_search` with default settings, it only searches records without a chat key. Sealed and withdrawn entries and those citing hidden sources stay hidden even when looking back.

Search also looks at the cues left when an entry was written. Record “allergic to cephalosporins”, leave “my throat hurts, I’m getting a shot”, and searching for the second finds the first. A group found only through a cue carries `"via": "cue"`. Leave cues with `write --recall-cues "one cue; another"`: up to five, each up to 120 characters. Semicolons and vertical bars both separate cues, so do not use either inside one. On Windows, prefer semicolons: when the command starts through a `.cmd` file, a vertical bar can be taken for a pipe and the rest run as a command.

The command prints one JSON object. Read `text` for original wording, IDs and times, or `items` for groups by conversation. A `status` of `ok` means a match, `none` means no matches and `partial` means some text did not fit. Try increasing `--max-chars` for a partial result. All three exit with 0.

After SQLite migration, search checks the JSONL originals and reports the comparison in `storage.relation`. Invalid arguments, unsupported databases and read failures exit with 1. See `code` and `error`.
