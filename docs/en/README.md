# Documentation (English)

English (this page) · [中文](../README.md)

These documents are maintained in English. Where an English and a Chinese version disagree,
the Chinese version is authoritative.

## Getting started

- [Connect your client](connect.md): MCP over stdio or HTTP, where the memory lives, connecting a local model
- [From an empty folder](tutorial.md): build a chat program that remembers yesterday, put in your own model and take the memory with you. For beginners. Works offline once installed
- [Connect a character to your host](integrate.md): save experiences and handle emotion candidates
- [Host responsibilities](host-boundary.md): the library looks after the data, the host looks after people and settings
- [What changed with the name](renamed.md): this was formerly called whale-memory. If you already use it, there is nothing to do

## Read these first

- [Pitfalls](pitfalls.md): things that will disappoint you, stated up front
- [Limits](limits.md): scale, plaintext storage, what "delete" means
- [Results and limits](eval.md): what it guarantees, what it does not, how to re-run the evaluation

## Recall

- [Look up past conversations in the CLI](command-line.md)
- [Layered recall and dual-channel recall](layered-recall.md): what she thought then, and what she thought later
- [After a match, see what it rests on](search-evidence.md): return the cited passages along with a match, and work out which answer holds now (experimental)
- [Recall traces, excerpts and unconfirmed candidates](recall-views.md): inspect a recall and fit evidence into a context
- [Check recall with a local model](local-recall.md): have a small local model review the candidates
- [Use model embeddings](embed.md): rank matches by meaning
- [Graph expansion in recall](graph-expand.md): follow recorded connections to a few more experiences
- [Cue tables](cue-table.md): before handing over a memory, see whether the message contains anything that would bring it to mind

## The character's own things

- [The concert never happened. The score changed anyway.](continuity.md): a fictional rehearsal, a limit of nightly review and open questions about continual learning
- [Play it again](reappraisal.md): association, daydreams and reappraisal. How can an exact quote reverse a story?
- [then-later-learning](../../packages/learning/README.en.md): a separate experimental package. Learn which of two similar memories to look at first from choices people really made. Withdrawing a result leaves the remaining choices to learn from
- [Learning from experience: thirteen offline rounds](learning-record.md): what each round tried, what held up and what did not
- [Versioned drafts](drafts.md): the page she wrote today, still there tomorrow
- [Self-action log](self-actions.md): what she did, and who initiated it
- [Who started the action?](action-source.md): classify actions from structured triggers
- [Plans and consequences](self-plan.md): make the time she chose count
- [Emotion intake](emotion-intake.md): keep "she understands" apart from "she feels"
- [Fact keys](fact-key.md): facts that can be superseded and keep their history
- [Four ledgers and six trust levels](ledger.md): what is owed in a relationship, and how far trust goes
- [Knowing does not always mean saying](manners.md): whether something should be said in this setting

## Operations

- [Files in the data directory](storage-files.md): what you must back up, how to move, what you can delete
- [Scale and health checks](scale.md): read methods, runtime metrics, scheduled checks and benchmarks
- [Storage backends: JSONL and SQLite](storage-backend.md): migrate, read, write and compare
- [Erase and audit](erase-audit.md): withdraw an experience and check what remains
- [Nightly review](nightly-consolidate.md): check later notes against the original wording
- [Local admin page](admin.md): inspect a library, export HTML, withdraw an experience
- [Preflight before sharing text](preflight.md): scan for private details before anything leaves your machine

## Principles

- [Keep facts and self-reports separate](facts-not-self-report.md)
- [What the mechanisms check, and what is left to you](discipline.md)
- [Ask before going live](consent-before-building.md): when a feature changes what a character meets, ask first
- [Don't speak for the user](no-impersonation.md)

## Reference

- [v1 data contract](contract-v1.md) — what hosts can rely on and what the library rules out
- [Local service](service.md): the loopback HTTP API, its routes and error codes
- [Design sources and acknowledgments](attribution.md)

## Evaluation data and development notes

[reports/](../reports/README.md) (Chinese) holds evaluation results, experiments, design history and retrospectives with the raw numbers. You do not need it to use the library.

[archive/](../archive/) keeps older documents that are no longer maintained.
