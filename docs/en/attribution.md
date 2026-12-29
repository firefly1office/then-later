# Design sources and acknowledgments

English (this page) · [中文](../attribution-zh.md)

These projects influenced the design of then-later. The table gives the licenses recorded by the project.

We drew on ideas and interface designs and wrote our own implementations. The exceptions are the ports listed in [THIRD_PARTY_NOTICES.md (Chinese)](../../THIRD_PARTY_NOTICES.md), which includes their sources and full license texts. The headers of `audit.js` and `evidence-windows.js` in the core npm package also carry the corresponding notices.

| Project | License | What we used |
|---|---|---|
| QiuYeDx/dsh-rugu (如故) | MIT | Design, implemented here |
| zxl176463834/dsh-emotion-state | MIT | Design, implemented here |
| abrahamadams2436-glitch/dsh-xiaoyu-wake | MIT | Design and a way to document limits, implemented here |
| Yuuyuko-uu/dsh-fish-memory | Custom (NOASSERTION, derivative works must keep the same license) | Design only, no code copied |
| Yuuyuko-uu/dsh-xingxi (星晞) | Custom (same requirement as above) | Design only, no code copied |
| Lingximo/Lysmor | AGPL-3.0 | Design only, no code copied |

## [QiuYeDx/dsh-rugu](https://github.com/QiuYeDx/dsh-rugu) (如故)

Knowing something does not mean the character should say it. The setting, sensitivity and source help decide whether to say it, paraphrase it or leave it out. Public channels where a message cannot be taken back deserve extra care.

See `packages/core/lib/manners.js` and [what to say](manners.md). This feature is off by default.

## [zxl176463834/dsh-emotion-state](https://github.com/zxl176463834/dsh-emotion-state)

The design uses four ledgers for promises, boundaries, refusals and repair, and six levels of trust. Another idea was to leave combinations of emotions unnamed.

See `packages/core/lib/ledger.js`, `packages/core/lib/trust.js` and [ledgers and trust levels](ledger.md). Both modules are off by default.

## [abrahamadams2436-glitch/dsh-xiaoyu-wake](https://github.com/abrahamadams2436-glitch/dsh-xiaoyu-wake)

- A short session card reminds the character who she is and where her records are. It tells her to avoid making things up when she cannot read them. See `packages/core/lib/session-card.js`. It is off by default.
- The [cue table](cue-table.md) uses a coverage threshold and lets the host limit how often a hint appears.
- We used the three categories from `DISCIPLINE.md` to describe [what the system can check](discipline.md). The categories are measurable, partly measurable and unmeasurable.
- Tracking what still needs to be written down remains a design idea. It has no implementation yet.

## [Yuuyuko-uu/dsh-fish-memory](https://github.com/Yuuyuko-uu/dsh-fish-memory)

Because the license is custom, we drew on the design alone. We copied no code.

A **fact key** (`subject.aspect`) lets you change one fact at a time. The last value written for each key is current. Earlier values remain in the history, marked as superseded. To restore an old value, write it again. There is no separate undo operation. Superseding a fact leaves the original experience available for recall. Sealing would affect the whole experience.

See `packages/core/lib/fact-key.js` and [fact keys](fact-key.md). This data layer is off by default and does not take part in recall.

## [Yuuyuko-uu/dsh-xingxi](https://github.com/Yuuyuko-uu/dsh-xingxi) (星晞)

Because the license is custom, we drew on the design alone. We copied no code.

The **memory star map** lets you see the shape of a collection. Each experience is a star. Lines show relationships. Stars stand out more as recall counts rise.

`tools/star-map.mjs` reads the library without changing it. It runs outside normal reads and writes. The data comes from our own `loadAll`, `then.refs`, `link-events` and `recall-events`. We wrote the clustering, layout and rendering code. The HTML loads no external resources. URLs in the original text appear as plain text.

## [Lingximo/Lysmor](https://github.com/Lingximo/Lysmor)

The recorded license is AGPL-3.0. We drew on design ideas only and copied no source code.

- [Graph expansion](graph-expand.md) extends recall along connections. The memory star map in `tools/star-map.mjs` shows experiences and associations together.
- For recovery on another machine, use `archive.exportArchive` to back up the library as a package and `archive.importArchive` to restore it. See also [nightly review](nightly-consolidate.md).
- Two ideas have yet to be merged. One is to let importance decay over time, more slowly for experiences that have been accessed, while protecting important ones. The other is pinning.

## What we credit

For the designs above, we write our own code and run this project’s contract tests and evaluation checks. Sources and licenses are listed here and in the [third-party notices (Chinese)](../../THIRD_PARTY_NOTICES.md). `CHANGELOG.md` covers only some of them. We leave out features that use no third-party code or design.
