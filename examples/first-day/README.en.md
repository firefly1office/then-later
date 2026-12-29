# The story from day one still connects on day two

[中文](README.md)

This example does not ask whether something can be stored. It asks two other things: does the host bring yesterday back **on its own**, and can the character **decide to let it go**?

On day one the character reads a fictional story and keeps one line of it along with a thought. The app closes. On day two the user asks a passing question. **Nobody types a recall command.** The host decides the topic is related and hands yesterday's entry back. The character may change her mind, or leave it.

```sh
node examples/first-day/run.mjs
```

The demo speaks Chinese. Data goes to a temporary directory and is removed at the end. Add `--keep true` to keep it for the next step:

```sh
node examples/first-day/run.mjs --keep true
```

The last lines print the data directory and three commands you can copy.

**Pick one. Do not run both in the same directory.** To try both, use two data directories:

```sh
# Directory A: she worked it out
node examples/first-day/choose.mjs --data <dirA> --state done

# Directory B: put it aside
node examples/first-day/choose.mjs --data <dirB> --state shelved

# Directory B: put aside, then picked up again
node examples/first-day/choose.mjs --data <dirB> --state reopen
```

After `done`, the "still unfinished" line is gone from the next waking block. `shelved` does not nag. `reopen` brings it back. Reading the entry shows its state, and both the original line and what was unfinished at the time are still there.

**To see her as she was on day one**, use the command on the last line of `run.mjs --keep true`. `--as-of` cuts off at the moment day one ended:

```sh
node adapters/cli/memory-cli.mjs read --data <dirA> --as-of <time printed by run.mjs>
```

That entry has no later note and no outcome. She does not yet know she will change her mind on day two. In real use a date is enough: `--as-of 2026-11-15` means the last moment of that local day. The demo's two days pass within seconds, so it needs a time down to the millisecond.

## What it prints, in order

1. `[第 1 天]` Day one: she leaves an entry. The app closes and the process ends.
2. `[第 2 天]` Day two: the user asks, "That lighthouse story yesterday, did the keeper sleep in the end?"
3. `[宿主]` The host judges it related and hands yesterday back, with no recall command from the user.
4. `[第 2 天]` She changes her mind. The original text is not overwritten.

`run.mjs` runs each day in its own `node` process with nothing shared in memory, like closing an app and opening it again. `choose.mjs` is a separate process too: it writes, exits, and the next read picks it up.

## What it does not show

- That a host always judges relevance correctly. This one only checks whether the topic matches.
- Retrieval quality. It uses `mode: 'loose'`, which would rather hand back too much.
- A real model. Changing her mind, working it out and putting it aside are all scripted.

It shows one thing: **someone else's host can hand her own yesterday back to her on day two without her asking for it, and she can decide to let it go.**
