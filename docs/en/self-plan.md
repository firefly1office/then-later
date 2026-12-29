# Plans and consequences: making a character's chosen time count

[English](self-plan.md) · [中文](../self-plan-zh.md)

This is an integration pattern, not a standalone library module. A character sets a time, the host surfaces the plan when it is due, checks later records for evidence, then reports the result on the character's next turn. The repository has no `self_plan` implementation. Your host must implement registration, prompt injection, and verification; this page describes a design.

## When to use it

A character can say, “I want to read tonight,” and then the statement disappears. Without registration, there is no due time. Without evidence, there is no way to tell whether she did it. Without a later review, the statement has no consequence. Use this pattern if you want a character's plans to have consequences.

You do not need it if you only want the character to mention an intention in conversation.

## States

```text
active ── surfaced when due ──> shown ── target page opened in window ──> done
   │                              │
   │                              └── window ends without evidence ──> missed
   └── window ends before surfacing ──> expired
Any state ── character changes the time ──> rescheduled
```

Suggested rules:

- Inject each plan into the prompt at most once. Mark it as `shown` only after successful injection. If injection fails, retry on the next turn.
- Mark `done` only from a record of an action within the window, such as a page opened or a successful tool result. Do not rely on the model's self-report. See [Record facts, not self-reports](facts-not-self-report.md).
- Do not backfill a plan if its window had already passed on the first turn.
- Keep the review neutral if the target is unclear.
- Keep plans separate by character or persona. Do not inject them in group chats.

## What a review can say

State only facts from the records. Avoid words such as “should,” “please,” “remember,” or “unfinished.”

```text
[Plan review · <registration time> You set: “<original text>” | Window ended <time>]
Record: page N was opened during the window.
Record: page N was not opened during the window.
Record: no injection record for this plan was found during the window.
Record: you moved it to a new time.
Record: this plan has no verifiable target page; no conclusion is available.
```

“The record shows...” describes evidence without turning the review into an accusation that the character failed.

## Let the character know the tool exists

If the character never registers a plan on her own, you can add a neutral note that names the tool without asking her to use it:

```text
(You have a tool called `self_plan` for choosing a time for yourself. It is a tool, not a requirement.)
```

In the acceptance checks, the host showed this note at most once a day for up to three days. It skipped days when a plan or review had already been injected. The note only mentioned the tool without asking the character to act.

## Modules that can work with this pattern

- [Self-action log](self-actions.md): record actions such as registering a plan and their outcomes.
- [Initiation source criteria](action-source.md): distinguish a plan the character chose from one she was asked to make.
- [Versioned drafts](drafts.md): check revision numbers if the plan targets a draft.

## Notes

- “She chose it” and “the system scheduled it” are different. The note only says that the tool exists; it does not choose an action for her.
- Review only behavior you can verify, such as opening a particular page. Keep unverifiable outcomes neutral.
- Do not manage her plans with completion rates, deadlines, or priorities, and do not turn reminders into pressure.

See the [development report](../reports/self-plan-zh.md) for design background and acceptance checks.
