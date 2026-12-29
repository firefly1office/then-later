# What the mechanisms check, and what is left to you

[English](discipline.md) · [中文](../discipline-zh.md)

Some rules in then-later have tests, some have evaluations, and some are outside the mechanisms entirely. This page groups them by what can be checked, so you can see what the evidence covers and what your product must handle.

The three groups mean:

- **Tested:** Tests, assertions, or tools check the listed behavior. They can catch regressions covered by those checks; they do not formally guarantee behavior for every input or host.
- **Partly measurable:** There are signals, thresholds, or evaluations, but the samples are limited or the judgment is subjective. Spot-check these; do not treat them as guarantees.
- **Not measurable by the library:** The mechanisms cannot check this. It depends on your own conventions; do not promise it to users.

## Tested: checks can catch listed regressions

| Rule | Where it is checked |
| --- | --- |
| Appending a `then` record through the library's write path does not rewrite earlier records | Append-only path in `self-experience.js`; contract test `tests/contract-v1.test.mjs`; `doctor` inventories record and event files and reports corrupt rows |
| If no record matches, `recallDetail` returns `unmatched` with `value: null`. This checks retrieval, not what a model says. | `detail-recall.js` and `tests/detail-recall.test.mjs` |
| Default `book` and `recap` views exclude sealed content. The full `book` view (`includeSealed: true` with a `reason`) can include it. | Seal filters in `book` / `recap`; `tests/book-as-of-seal.test.mjs` |
| Whole-entry withdrawal leaves a tombstone without the body | `erase.js` and `tombstones.js`; `tests/erase-audit-*.test.mjs`; `doctor` checks tombstones against seal events |
| Items in the unsaid drawer are not automatically injected on the tested read paths | `unsaid.js` and injection-path separation; `tests/unsaid-backup.test.mjs` |
| Imagined records are not automatically injected on the tested read paths; rows carry `imagined: true` and cannot be written as experiences | `imagined.js` and read-path separation (opened-file monitoring, canaries, static scans); `tests/imagined.test.mjs`, `tests/imagined-isolation.test.mjs` |
| Check defaults feature by feature. For example, `manners` is off by default | `manners.js` and `tests/manners.test.mjs` |
| The tested read paths fail closed on corrupt experience or seal data by default, reporting an error instead of “no record” | `tests/jsonl-fuzz.test.mjs` and `tests/experience-corrupt.test.mjs` |

## Partly measurable: thresholds need spot checks

| Rule | Mechanism | Why it is only partly measurable |
| --- | --- | --- |
| Retrieve relevant records without bringing in unrelated ones | Evaluation and thresholds in `tools/eval-v2.mjs` (recall@10, MRR, false-recall rate on negative cases) | The corpus was written for this project; real conversations have a different distribution. Scores show whether these cases regressed. |
| Knowing something does not always mean saying it | Rules in `manners.js`; see [Manners](manners.md) | People define the rules. Whether a response is appropriate still needs case-by-case review. |
| Nightly consolidation appends events without changing records in place | Consolidation tool defaults to dry-run and compares record bytes | The comparison can catch changed text, not a mistaken merge. |
| Cue hints are rate-limited only with a `cueGate` carried across turns. By default the same key can appear at most three times in a row, with turn numbers at least two apart | Cue table and pre-injection gate; see [Cue table](cue-table.md) | The thresholds are estimates. Tests cannot measure a person's patience. |

## Not measurable by the library: your responsibility

| Question | Why the mechanisms cannot check it | What you can do |
| --- | --- | --- |
| Is what she said true? | The library records that she said it at the time; it does not judge truth. | Keep the original words and timestamp; let her correct them. |
| How much did that statement matter at the time? | Emotion, tone, and setting are not in the JSONL record. | Do not overwrite the original with your interpretation. |
| Should this be brought up now? | There is no measurable rule for judging the setting. | When unsure, leave it out. If you do bring it up, make it possible to seal or withdraw. |
| What happened after it was said? | The library does not interact with the outside world. | Leave an audit trail for destructive actions (tombstone and audit) so people can check later. |
| Will users trust it? | Trust is not a data property. | Do not make promises, inflate numbers, or present hopes as guarantees. |
| Did you describe something untested as tested? | No mechanism can determine that automatically. | Say what you did not verify when describing the work to others. |

## Using this page

- Assign each feature to a group. Add tests for tested behavior; add evaluations and thresholds with sample details for partly measurable behavior; list unmeasurable matters as responsibilities, not product promises.
- Describe what the tests actually cover. For partly measurable behavior, say that it has an evaluation and threshold. For unmeasurable behavior, say that it depends on your conventions. Do not turn test coverage into an unconditional guarantee.
- Every item in “Where it is checked” must point to a runnable mechanism, not a wish.

The three-group format was adapted from a project listed in [Attribution](attribution.md). The original checklist, including internal numbers, is in the [report](../reports/discipline-zh.md).
