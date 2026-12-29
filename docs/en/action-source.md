# Who started the action?

English (this page) · [中文](../action-source-zh.md)

> Experimental. The package lists `./action-source` in `api-tiers.json`. Its name or parameters may change in a minor release. Pin the version if you use it.

Did the user ask the character to do something, or did she start it herself? `classifySource` from `then-later/action-source` returns `asked`, `self` or `unknown`. The classifier is a pure function. It holds no private data and needs no storage or host services.

Use it to fill in `source` in the [self-action log](self-actions.md).

**Your host must identify the trigger for the turn.** Keywords can easily misread conversational Chinese. Think of “The first draft looks fine” or “Don’t save the draft yet.” A mention can look like a request, and a keyword can miss a negation. The classifier accepts only structured evidence.

## Example

```js
import { classifySource, noExternalInput, describeSource } from 'then-later/action-source'

classifySource({ action: 'draft_read', trigger: null })                       // 'self'
classifySource({ action: 'draft_read', trigger: noExternalInput() })          // 'self'
classifySource({ action: 'draft_read', trigger: { kind: 'system' } })         // 'unknown'
classifySource({ action: 'draft_read', trigger: { kind: 'user-mention' } })   // 'unknown'
classifySource({ action: 'draft_read', trigger: { kind: 'user-request' } })   // 'asked'
classifySource({ action: 'draft_delete', trigger: { kind: 'user-request', action: 'draft_read' } }) // 'unknown'
classifySource({ action: 'draft_read', trigger: 'Can you read my first draft?' }) // 'unknown'

describeSource('unknown', { system: true }) // '系统触发（定时/空闲/提醒），不计入自己发起'
```

The last line means “Triggered by the system (timer, idle period or reminder). Does not count as self-initiated.”

## How the classifier decides

| `trigger` | Result | Why |
|---|---|---|
| `null` | `self` | You confirm there was no external input this turn |
| `{kind:'none'}` | `self` | The same declaration |
| `{kind:'system'}` | `unknown` | A timer, idle period or reminder never counts as self-initiated |
| `{kind:'user-mention'}` | `unknown` | The user mentioned it without asking for it |
| `{kind:'user-request'}` | `asked` | The user asked for it. If the name checks below fail, the result is `unknown` |
| `undefined`, a string, an array or any other value | `unknown` | Missing or unusable evidence |

The input is `{ action?, tool?, trigger? }`. Give the action name in `action` (for example, `draft_save`) and the name of the tool called this turn in `tool`. The classifier trims `kind` before checking it.

Only `user-request` checks names. A value of `undefined` counts as omitted. On the action being classified, each supplied name must be a string. On the trigger, each supplied name must also be nonempty after trimming and match the corresponding name exactly after both are trimmed. Inherited names count too.

`SOURCES` lists `asked`, `self`, `unknown`. `TRIGGER_KINDS` lists `user-request`, `user-mention`, `system`, `none`.

`describeSource(source, { system, lang })` returns a one-line description for logs and reports, in Chinese unless you pass `lang: 'en'`. It describes a system trigger only for `unknown` with `system: true`. It has no effect on classification.

## Why timers matter

Suppose the character started nothing herself overnight. Count seven scheduled actions as self-initiated and the count jumps from 0 to 7. If you measure initiative, count only `self` in the numerator. Declare `null` or `{kind:'none'}` only when you know there was no external input.

## Things to watch for

- A string passed as the trigger always gives `unknown`. There is no option to infer intent from text. The trigger kind and names are enough. Leave out the conversation itself.
- A missing trigger might mean the host missed the text, matched the wrong conversation key or let a long turn expire. Only an explicit declaration of no external input counts as `self`.
- Beware of `turn.trigger ?? null` and database NULLs mapped to `null`. A JSON round trip drops an object property set to `undefined` but turns an `undefined` array element into `null`. Use `noExternalInput()` to make a deliberate `null` easy to spot, or use only `{kind:'none'}`.
- `classifySource` catches exceptions, including a getter throwing as it reads a field. The fallback is `unknown`. An invalid input such as a number, an array or a top-level `null` should also give `unknown`. A top-level `null` differs from `{ trigger: null }`.

The [development notes (Chinese)](../reports/action-source-zh.md) explain why keyword matching was dropped and list the tests.
