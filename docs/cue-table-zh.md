# 线索表（`cueTable`）

[English](en/cue-table.md) · 中文（本页）

一个便宜的旁路：在递记忆之前，先看用户这条消息里有没有「角色可能被问到的词」。它不做召回、不给内容，只回答两件事：

1. 要不要在记忆前面带一句迟疑，比如「我好像有点印象，但不一定对得上」；
2. （可选）一个线索都对不上时，要不要跳过这次全库检索。

**默认关闭。** `injection.surface()` 不传 `cueTable` 就走原来的路径，注入的 block 一个字都不会多。

## 什么时候用

- 你用 `injection.surface()` 在每条用户消息前做记忆注入，希望角色在「只有一点印象」的时候说话更有分寸，而不是要么全想起、要么全不提。
- （进阶）你的库很大，想对短问句跳过无谓的全库检索。注意这会漏掉一部分本该递的记忆，见「局限」。

## 怎么打开

建一张表，传给 `surface`。同时传私聊会话键 `chatKey` 和本轮消息 `text`。

```js
import { cueTable, selfExperience, injection } from 'then-later'

const dir = './memory'
const userText = '你还记得灯塔那个守灯人吗'
const n = 1
const table = cueTable.buildCueTable(selfExperience.loadAll(dir))   // 每次 loadAll 之后重建；纯函数，不读盘
const gate = cueTable.createCueGate()                               // 频控；由你的宿主保存状态

const r = injection.surface(dir, {
  chatKey: 'local:owner',
  text: userText,
  cueTable: table,      // 不传就是老路径
  cueGate: gate,
  turn: n               // 当前是第几轮，频控用
})
// r.block 前面可能多一行 CUE_HINT_LINE
// r.cue = { cover, bestId, hint, hintReason, hintKey }（传了 cueTable 且走到查表时才有）
```

只用线索表查一下消息：

```js
const look = cueTable.lookupCues(table, '你还记得灯塔那个守灯人吗')
// 空库返回 { units: 4, cover: 0, bestId: '', hits: [] }。命中时 hits 每项含 id、matched、cover。
```

## 线索怎么抽、覆盖怎么算

- 沿用召回的 `contentUnits`，过滤常见词，英文按整词（至少 2 个字母），中文取相邻两字组。同一条消息或经历里的词去重。
- 一张表收多条经历。只用有 `id` 和非空 `then.text` 的未封存记录，从 `then.text` / `then.thought` / `then.quote.text` 取词。默认只留出现在不超过 `max(1, ceil(记录数 × 0.5))` 条记录里的词，越少见越靠前，每条最多 8 个（`CUE_PER_RECORD`）。例如 3 条里有 2 条用到的词仍可入表。
- 每条命中的 `cover` 是它的线索匹配了**消息里多少比例的词**。消息有 4 个不同的词，某条经历匹配 3 个，覆盖率就是 0.75。查表结果的 `cover` 取最高值，`bestId` 是线索匹配排第一的 id，实际递哪条由召回决定。
- 默认覆盖率达到 `CUE_HINT_COVER`（0.6）、有记忆要递且频控放行，才插迟疑提醒。
- 建表后才封存的经历，直接 `lookupCues` 仍可能命中。`surface` 会按当前可见性剔除这些命中，再算覆盖率和 `bestId`。

## `surface` 的相关参数

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `cueTable` | `null` | `buildCueTable` 的结果。不传 = 老路径 |
| `cueGate` | `null` | `createCueGate` 的结果。不传就不限制提醒次数 |
| `turn` | `0` | 当前轮次，频控用 |
| `cueHint` | `true` | 传了线索表后，要不要插迟疑提醒。`false` 仍查表，但不插提醒 |
| `cueMinCover` | `0.6` | 覆盖率门槛 |
| `cuePrefilter` | `false` | 只有传了表且没有可见线索命中时才可能跳过全库检索。`false` 不跳过，`'short'` 只跳过有 1 到 6 个不同词的消息，`'any'` 跳过任何非空消息（含 0 个词）。有提醒先递提醒，否则跳过时返回 `reason: 'no-cue'` |
| `lang` | `'zh'` | `'en'` 让库写的文字和提醒用英文，原文不翻译 |

`surface` 没有出 block 时，`reason` 可能是 `vetoed` / `not-private` / `no-cue` / `no-hit` / `in-history` / `recently-shown`。守卫否决、非私聊、空白消息都在查表前返回，没有 `cue`。`in-history` 表示原文去掉首尾空白后长度至少为 8（按 JS 的 `.length` 算），且已在传入的 `history` 中。

## 频控

`createCueGate({ maxStreak: 3, minGapTurns: 2 })`：

- 同一个键（默认 `cue:<经历id>`）最多连着贴 3 次，直到贴了别的键或重置频控。空过几轮不会打断连续计数；
- 同一个键两次的轮次号至少相差 2，第 1 轮贴过，最早第 3 轮再贴；
- 状态用 `gate.toJSON()` 存、`gate.load(state)` 恢复，跨轮保存由你的宿主负责；
- `cueTable.cueHintFor({ lookup: look, gate, turn: n })` 只判断、不记状态。自己用它时，真贴了提醒再调 `gate.note(key, turn)`。`surface` 生成带提醒的 block 时就记次数，不等宿主调用 `confirm()`。递给模型后再调 `r.confirm()` 记下这次召回。

## 局限与注意

- **每种语言的迟疑提醒各有一句固定措辞**，中文是 `CUE_HINT_LINE`。如果需要不同的语气，用 `cueHint: false` 取线索信息，自己写提醒。
- **线索表不会新增召回。** 不开预筛时，它只可能在 block 前加一行字，不会多递或换掉任何一条记忆。
- **`cuePrefilter` 会漏。** 跳过全库检索意味着，消息里一个线索词都对不上时，即使全库检索本来能命中，这次也不递。所以默认不跳过，只有显式设置才开；开之前，用你自己的对话数据对比一下少递了多少。
- **线索是字面的。** 同义改写、换一种说法，线索可能对不上。
- 没有跨会话、跨人的线索隔离：一个记忆目录只服务一个人。
- 频控状态是内存对象，多进程各存各的。
- `node tools/eval-cue.mjs` 跑仓库自带的虚构语料，`--json` 出机器可读结果。脚本没有传入自有语料的参数。对照数字见 [reports/cue-table-zh.md](reports/cue-table-zh.md)。

## 致谢

线索表、覆盖率门槛与频控的设计借自 [dsh-xiaoyu-wake](https://github.com/abrahamadams2436-glitch/dsh-xiaoyu-wake)（MIT）；只学设计，未复制代码。详见 [借鉴与致谢](attribution-zh.md)。
