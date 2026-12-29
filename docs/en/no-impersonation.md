# Don’t speak for the user

English (this page) · [中文](../no-impersonation-zh.md)

**Never put words into a character’s conversation under the user’s identity.** Some hosts call this user the “owner.” If a test fixture can establish the result, keep the real person’s identity out of the test.

A host may have a local interface that can insert a message into a particular conversation. When checking a fix, it can be tempting to send a line and see how the character reacts. That carries three risks.

1. **Impersonation.** A companion relies on being able to trust who is speaking. Once the system can speak for the user, every future message raises the question “Did they really say that?”
2. **Changes to her memory.** If the host saves her reply, tool calls or action log in memory, the test becomes part of her experience.
3. **Observing her without consent.** If she or the user has declined to be a test subject, “just checking a fix” still crosses that line.

## If the host has this interface, restrict it

It can be useful during development when a bridge fails, the console is down or an urgent notice needs to get through. If you keep it, set these rules.

- Require an explicit manual action. Keep scripts and automated agents out.
- Record who used it, why and what they said.
- Keep it off by default. Turn it on explicitly when needed and off again afterwards.
- Make the team rule clear in writing. **Never use this interface for tests.**

## How to check a fix

| Method | Acceptable? |
|---|---|
| Run with fixtures, an empty library or a sandbox | Yes. Start here |
| Wait for a natural turn from the real user | Yes. Slower, but leaves the conversation undisturbed |
| Ask the user to say the line themselves | Yes, with their knowledge |
| Have an agent speak for the user | **No** |
| Insert a message into the production library and delete it afterwards | **No.** Deleting it causes further harm |

## If it happens

- **Leave the record intact.** Keep the inserted message, the character’s reply and the resulting logs as they were. Deleting them would erase part of what happened.
- Put an account in version control. Say who did it, how and why they thought it was acceptable. “A test produced bad data” leaves out who acted and why.
- Change the procedure. Put the prohibition in the handoff document where the next person will see the team’s rules.

## Checklist

- [ ] Can an interface insert messages as the user? Who can call it, and what record does it leave?
- [ ] Has a test script ever contained a real conversation key?
- [ ] Did the character or user agree to observation? Has anyone revived something they declined under another name?
- [ ] Can fixtures alone verify a fix to attribution or counting? If they cannot, what is missing?
- [ ] Is the incident procedure in writing? Preserve the record, take responsibility and change the process.

## Related

- [Ask before going live](consent-before-building.md)
- [Who started the action?](action-source.md) shows how to distinguish a request from a self-initiated action using structured triggers in a fixture. No real user needs to speak.
- An [internal test incident (Chinese)](../reports/no-impersonation-zh.md) led to this rule.
