# Conversation rhythm: does asking for shorter replies help?

[中文，完整说明](README.md)

A small offline comparison from November 2026. One model, the same character, context and state, and two prompts:

- **baseline**: an ordinary role-play prompt.
- **rhythm**: the same prompt plus a set of limits for casual chat. At most 90 characters, no lists, no closing summary, short sentences or a single word are fine, no need to answer every point, no forced sympathy, no keeping the chat going for its own sake.

Both may refuse, disagree, not understand, or send nothing. The limits are for casual chat only, not for instructions, code or anything that needs explaining. They work as a set, so the result cannot be credited to any single rule.

There are 20 fictional scenes. They include one-word replies, ending a conversation, silence, differences in taste, refusing spoilers, refusing false praise, and things left unsaid.

## Run it

```sh
node --test tests/conversation-rhythm.test.mjs
node examples/conversation-rhythm/run.mjs
node examples/conversation-rhythm/run.mjs --provider <adapter.mjs> --out <new directory>
```

Without `--provider` it only prints the plan. With one it makes 40 requests, which may cost money. The adapter exports `generate(messages, { signal })` and returns a parsed object, such as `{"action":"reply","text":"好啊。"}` or `{"action":"silent","text":""}`.

It writes three files:

- `report.json`: requests, output, errors, usage and simple format checks. These are not human ratings.
- `blind.html`: one offline page for reviewers. Scenes are shuffled and the A/B sides are balanced. It contains no group labels.
- `key.json`: the answer key. **Never send it along with the page.**

```sh
node examples/conversation-rhythm/score.mjs <key.json> <review1.json> [review2.json]
```

In the scores, `aiLike` counts votes for "sounds more like an AI", so higher is not better. `fit` counts votes for "fits the scene better".

## What has been seen so far

One run on `deepseek-flash`, once per scene and prompt. The average length fell from 29.4 to 15.1 characters. Silence did not become more common: one in each group. Human ratings have not been collected, so there is no claim that shorter means better. The rhythm group also invented a shared past in a few replies. Details, in Chinese: [results.md](results.md).
