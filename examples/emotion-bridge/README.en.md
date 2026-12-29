# What this meant to me

[中文，完整说明](README.md)

An optional experiment on fictional experiences. Lending out your only canoe can grant one wish, "I want my neighbour to get out on the lake", and spoil another, "I wanted to paddle today too". The example asks a model to list the two wishes separately and point each one back to the words in the experience. For a key of unknown origin, having no feeling about it yet is a valid answer.

## Run it

`node --test tests/emotion-bridge.test.mjs` checks everything offline. A host can import `reflectOnExperience` from `appraisal.mjs` and pass a temporary store that belongs to one fictional character:

```js
const result = await reflectOnExperience({
  enabled: true,
  chatKey: 'local:owner',
  dir: fictionalStore,
  id: chosenExperienceId,
  generate: generateStructuredJson
})
```

It is off by default. The host must check who is operating it, which experience was chosen, whose directory it is, and which model the text may be sent to. `chatKey` is a label from a trusted host. It does not verify anyone's identity.

- `generate` receives two messages and returns a parsed JSON object, or `null` or `{ skip: true }`.
- Every wish has to quote both the event and the wish. Causes and options may be "unknown". A later understanding needs a later note to rest on.
- The checks confirm that quotes exist and that fields agree with each other. They cannot confirm that a reading is right.
- `recordedFeelings` holds the feelings written down at the time. `appraisal` is this run's interpretation. They stay apart.
- Nothing is saved. Mood and relationships are not updated, and nothing runs on every turn.

## Comparing ten scenes

`cases.json` has ten fixed scenes. Each is answered twice by the same model: once with only the format and quoting rules, once with extra guidance on how to appraise an event. A full run sends 20 paid requests to DeepSeek and needs `DEEPSEEK_API_KEY`:

```sh
node examples/emotion-bridge/probe.mjs comparison.json
```

In one full trial, both versions found whether the wish was helped or blocked in 4 of 4 single-wish scenes, found both directions in 2 of 2 double-wish scenes, and left 2 of 2 scenes without a wish empty. The extra guidance showed no clear gain. That is one model, once per scene. It cannot measure what anything feels like.

How can the same past lead to different todays? The [next-day experiment](next-day/README.md), in Chinese, keeps yesterday fixed and changes only what happens the day after.
