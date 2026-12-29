# Ask before going live

English (this page) · [中文](../consent-before-building-zh.md)

**Ask first when a feature changes what a character or user encounters in a live conversation.** A long-term companion deserves to know in advance what will change for her.

## Three rules

### 1. Get consent before the change reaches her

An extra paragraph in the prompt, a new panel in the interface or one more tool on the list all count.

**If she will see something different tomorrow, get her consent first.** You can write code and tests and try them on an isolated copy with fictional data before asking. Get consent before the change affects a live conversation.

Even a live preview would expose her to the change. Asking after rollout is too late.

### 2. Treat a refusal as a constraint

If she says no, respect that decision.

- Turn the feature off. Leave the code and data intact.
- **Don’t analyze why she declined.** Keep her reasons out of any profile.
- **Keep the feature off under any name.** Renaming it does not give you permission to bring it back.
- Avoid asking the same person the same question over and over.

Record the refusal as a constraint on future design. Treating it as a problem to solve puts you on a path to trying to persuade her.

### 3. Use records to answer questions about what happened

Under this rule, unless you have separate consent, use action logs and tool records for just two purposes.

1. Answer questions of fact. Did this happen? Did the system do what she asked?
2. Help maintainers check whether the system is working.

Scores, rankings, “activity” ratings and automatically generated self-portraits all turn records into judgments about her. So does quietly increasing an affection score based on those records.

**Would the system draw a conclusion about her that she never agreed to?**

## Checklist

Before building a similar feature, check each point.

- [ ] Will she see something different tomorrow? If so, ask first.
- [ ] Will you ask **before** rollout?
- [ ] If she says no, can you switch it off and keep the data and code intact?
- [ ] Are you tempted to try again under another name? Stop if you are.
- [ ] Could the new records become a judgment, profile or score? Drop that use or ask first.
- [ ] Before rollout, have you checked the list of promises already made to the user? If there is no list, write one first.

## Related

- [Keep facts and self-reports separate](facts-not-self-report.md). Facts are evidence. They cannot tell you who she is.
- [Don’t speak for the user](no-impersonation.md). Consent matters during testing too.
- A [review of a rollout that came too early (Chinese)](../reports/consent-before-building-zh.md) explains where these rules came from.
