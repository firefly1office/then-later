# Preflight before sharing text

English (this page) · [中文](../preflight-zh.md)

Before sending text outside your machine, scan it for local paths, usernames, number strings that look like account IDs, long hashes, and private-key headers.

> In short: **the text you wrote may pass review while the process carrying it may not.**

## When to use it

Run it even if the text looks safe. Use it before any external sharing, including sending text to an outside model, pasting it into a ticket, emailing it, or publishing it. It only reads; it does not connect to the network or change files.

## Run it

From the repository root:

```bash
node tools/preflight.mjs material.md evidence.json      # scan files; any match gives exit code 1
node tools/preflight.mjs --text "A short passage"       # scan text directly
```

Each readable file gets a result line. `干净` means no matches. `命中 2 类` means two rule categories matched. The lines below give the count (`×`) and first example (`例`) for each category. These examples can expose sensitive text.

For example, this command flags only the seven-digit number and exits with code 1.

```bash
node tools/preflight.mjs --text 'The sample has ID 1234567 and date 20261125.'
```

```text
✗ (文本)：命中 1 类
    - 6–11 位连续数字（像账号/手机号） × 1  例：1234567
```

Scan results are in Chinese, with no language switch. An unreadable file produces a bilingual error on stderr. Exit code `0` means no matches, `1` means a match or an unreadable file, and `2` means no arguments. Bare `--text` scans an empty string and returns `0`.

UTF-8 works with or without a byte-order mark. UTF-16 LE/BE requires one for detection. Decoding errors or NUL characters make a file unreadable and cause exit code 1.

## What it scans

| Rule | Example | Why |
| --- | --- | --- |
| Local home directory | The current user's full home path | It contains a username |
| Local username | Last component of the home path, with no adjacent ASCII letter or digit | A username is often part of an account identifier |
| Drive-letter path with at least three characters after the backslash (excluding whitespace, quotes and `< > \|`) | `D:\abc` | It reveals directory structure |
| Unix-style home path | `/Users/<name>` | It reveals a home directory and name |
| 6 to 11 consecutive digits | A phone number or a QQ messaging account ID | It may look like a phone or account number; `YYYYMMDD` is skipped for years 1900–2099, months 01–12 and days 01–31, even for impossible dates like `20260231` |
| 16 or more consecutive hexadecimal digits with a word boundary (`\b`) at each end | A key, token, or long hash | It may be a secret or identifier |
| Private-key header | `-----BEGIN ... PRIVATE KEY-----` | It is often copied into examples |

The rules are fixed. There is no configuration or allowlist, so a one-off exception cannot quietly weaken future checks. To loosen a rule, change `tools/preflight.mjs` and review it as a code change.

## Two parts of an external send

| Part | Controlled by | Can this tool inspect it? |
| --- | --- | --- |
| Text you are sending | You | Yes; it scans the text character by character |
| Call chain (CLI prompts, environment variables, implicit SDK fields) | Not necessarily you | **No.** Use another channel or approach if you need to inspect it. |

Clean text does not prove the call chain is clean. A command-line tool may include a local home directory in its own system prompt, exposing a username even when the text contains none. `tools/preflight.mjs` checks only the first part.

## Limits

1. **It cannot inspect the call chain.** System prompts, default arguments, telemetry, and proxy settings are outside the script's view. Use an auditable channel or avoid sending material that depends on those fields.
2. **It cannot detect semantic leaks.** It will not recognize rewritten names, split identifiers, or aliases. Review those by hand.
3. **It cannot inspect binary metadata.** Clean image EXIF, PDF metadata, and Office author fields before sending those files.
4. **It can report false positives.** Digit strings and long hexadecimal strings are matched by shape. Review a reported ordinary number or hash yourself.

`tests/preflight.test.mjs` covers clean text, dates, digit-length boundaries, paths, private-key headers, long hexadecimal strings, and exit codes. Update those cases when changing the rules.

See the [design report](../reports/preflight-zh.md).
