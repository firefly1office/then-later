# Knowing does not always mean saying (manners)

[English](manners.md) · [中文](../manners-zh.md)

> Experimental entry (see the package's `api-tiers.json`): `/manners` may be renamed or change its parameters in a minor release. Pin the package version if you use it.

A character may remember something without being able to say it in every setting. `manners` only handles the output decision: say it directly, keep it general, or withhold it this time.

**Off by default.** Unless you pass `enabled: true`, `decideManners` returns `say` and `renderMannersHint` returns an empty string. The host does not need an extra branch for the disabled case.

Import it from its subpath; it is not part of the package root:

```js
import { decideManners, renderMannersHint } from 'then-later/manners'
```

## When to use it

- A third party's private conversation should not be repeated in a group.
- The owner's private conversation should not be repeated to other people.
- Private matters should not always be stated directly.

This mechanism does not change memory or recall. It provides a hint at the output stage. It makes a decision from labels; it does not identify them. **The host supplies the setting, sensitivity, and source.** The library does not infer them.

## Minimal example

```js
import { decideManners, renderMannersHint } from 'then-later/manners'

const d = decideManners({
  enabled: true,              // off unless explicitly enabled
  place: 'owner-private',     // owner-private | other-private | group | public
  sensitivity: 'private',     // normal | private | secret
  source: 'other-said',       // owner-said | other-said | herself | unknown
})
// d = { mode: 'paraphrase', reason: 'third-party-private-in-owner-dm' }

renderMannersHint(d, { lang: 'en' }) // 'Keep this one general: no quotes, no specifics.'

// When disabled
const off = decideManners()        // { mode: 'say', reason: 'disabled', off: true }
renderMannersHint(off)             // ''
```

Put the line returned by `renderMannersHint` beside this memory in the prompt. Add nothing when it returns an empty string.

## Three output modes

| Mode | Meaning | Hint |
| --- | --- | --- |
| `say` | The original wording may be used | You can say this one directly. |
| `paraphrase` | Keep it general; do not quote or mention specific details | Keep this one general: no quotes, no specifics. |
| `withhold` | Do not bring it up this time | Do not bring this one up this time. Not forgotten — just not said now. |

Do not turn `withhold` into “I don't remember” or “that never happened.” That changes a choice not to disclose into a claim of ignorance. The hint says that the memory is not forgotten; it is not being shared this time.

## Decision table

The first matching rule wins:

| # | Condition | Mode | Reason ID |
| --- | --- | --- | --- |
| 1 | Disabled (the default) | `say` | `disabled` |
| 2 | Sensitivity is `secret` | `withhold` | `secret` |
| 3 | Sensitivity is `private` and the setting is not a one-to-one conversation with the owner (group, public, or someone else's private chat) | `withhold` | `private-outside-owner` |
| 4 | Source is the owner and the setting is not a one-to-one conversation with the owner | `withhold` | `owner-topic-outside-owner` |
| 5 | Sensitivity is `private`, source is `other-said`, and the setting is a one-to-one conversation with the owner | `paraphrase` | `third-party-private-in-owner-dm` |
| 6 | Sensitivity is `private` and the source is unknown | `withhold` | `unknown-source-private` |
| 7 | Anything else | `say` | `normal` |

## Parameters

| Parameter | Values | Default | If unrecognized |
| --- | --- | --- | --- |
| `enabled` | Only `true` enables the rules | `false` | Treated as disabled |
| `place` | `owner-private` / `other-private` / `group` / `public` | `owner-private` | Treated as `group` |
| `sensitivity` | `normal` / `private` / `secret` | `normal` | Treated as `secret` |
| `source` | `owner-said` / `other-said` / `herself` / `unknown` | `herself` | Treated as `unknown` |

Unrecognized labels use the fallbacks above. With `normal` sensitivity, an unknown source still yields `say`. The result is `{ mode, reason, off? }`; `off: true` means the rules were disabled and the item was allowed through.
`renderMannersHint` accepts `lang: 'zh'` or `'en'` and defaults to `'zh'`. At runtime, a value other than `'en'` selects Chinese. An unrecognized `mode` is rendered as `withhold`.

## Limits and notes

1. The library does not decide which statements are sensitive or detect sensitive words. The host supplies the labels. Automatic detection would add another fallible judgment.
2. A memory can have different sensitivity in different settings. Pass labels for the **current setting**; do not cache an earlier decision.
3. “Keep it general” is not a redaction tool. It only asks the model not to quote or mention details. Use the `conversation-privacy` layer to redact items such as numbers or keys.
4. There are only three output modes. There is no politeness mode, and `withhold` does not mean inventing a reason. The result is a hint for the host and model; it does not block model output.
5. Enabling it changes how the character speaks. Check it against the character's settings and commitments before deployment.

The decision model was adapted from [dsh-rugu](https://github.com/QiuYeDx/dsh-rugu) (MIT); this implementation was written independently without copying its code. See [Attribution](attribution.md) and the [development report](../reports/manners-zh.md).
