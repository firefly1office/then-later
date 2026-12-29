# 作品稿本：她写下的那一页，隔天还读得回来

[English](en/drafts.md) · [中文](drafts-zh.md)

`whale-drafts` 给角色存"她写下的东西"：一件作品一个文件，每次保存追加一版，旧版永远读得回来。纯 Node.js（>= 20），无依赖，不联网，不调用模型。

## 什么时候用

角色会写故事、日记、信，你希望她明天还能接着改，改坏了能翻回去，两个进程同时改不会互相覆盖。

聊天记录存的是"说过的话"（流水，改口就是新的一句）。稿本存的是"一页"：第二版要能读回第一版，而且每次改稿都要知道"我上次读到的是哪一版"。如果你只想存一句话，不需要它。

## 最小例子

```js
import { saveDraft, readDraft, listHistory } from 'whale-drafts'

const dir = './data' // 你的数据目录

saveDraft(dir, { scopeKey: 'private:owner', itemId: 'story-1', baseRevision: 0, text: '灯灭的时候，海刚好退了。' })
// { ok: true, itemId: 'story-1', revision: 1, at: ... }

// 基线过期：别人（或另一个进程）已经存过第 1 版
saveDraft(dir, { scopeKey: 'private:owner', itemId: 'story-1', baseRevision: 0, text: '直接覆盖' })
// { ok: false, code: 'conflict', itemId: 'story-1', currentRevision: 1 }

readDraft(dir, { scopeKey: 'private:owner', itemId: 'story-1' })
// { ok: true, itemId: 'story-1', revision: 1, text: '灯灭的时候，海刚好退了。', at: ..., corrupt: 0 }

listHistory(dir, { scopeKey: 'private:owner', itemId: 'story-1' })
// { ok: true, itemId: 'story-1', versions: [{ revision: 1, at, bytes }], nextBefore: null, corrupt: 0 }
```

在仓库里也可以直接 `import ... from './packages/drafts/index.js'`。

## 它怎么保证

- **版本只追加。** 每次保存追加一行，旧版原样保留，包括她的原话。库不会替你清理禁词或统一措辞；这类加工不要写回稿本。
- **整份正文，不是补丁。** `saveDraft` 收完整正文，避免补丁叠加出无法回滚的状态。
- **按基线拒绝冲突。** `baseRevision` 必须是你真的读到的那一版（第一次写用 0）。对不上就返回 `conflict` 并附 `currentRevision`；库不猜、不自动合并。
- **重试不会多出一版。** 带非空 `operationId`（去掉首尾空白后）的重复提交：同内容回原回执（`replayed: true`），哪怕你这时传的 `baseRevision` 已经更新；同 id 但内容不同返回 `operation_conflict`。新的 `operationId` 仍要求基线精确。
- **能翻回过去。** `readDraft` 可以用 `revision` 读指定版，或用 `asOf` 读"截至那一刻（含）的最后一版"。`asOf` 比较的是记录里的 `at`（保存时用 `now` 指定），时钟回拨会让结果看起来错位，那是调用方时钟的问题。
- **读不到就说读不到。** 整份文件读不懂时返回 `unreadable`，不会返回空稿。"她还没写"和"我们弄丢了"必须长得不一样。
- **有上限，不静默裁剪。** 单版 16 KiB、每件 2000 版；到顶返回 `text_too_large` / `version_limit` 并拒绝写入。

## 接口参考

```js
saveDraft(dir, { scopeKey, itemId, baseRevision, text, operationId?, now?, lockTimeoutMs? })
readDraft(dir, { scopeKey, itemId, revision?, asOf? })
listHistory(dir, { scopeKey, itemId, before?, limit? })
```

| 参数 | 说明 |
| --- | --- |
| `scopeKey` | **必填**。作用域，例如 `private:owner`；不同作用域互不可见；不能为空 |
| `itemId` | **必填**。作品 id，去除首尾空格后最长 200 个 UTF-16 码元；不能是空串或含控制字符；中文和空格可用 |
| `baseRevision` | **保存时必填**。你读到的非负整数版本号；空稿是 0 |
| `text` | **保存时必填**。非空正文字符串；只检查是否全为空白，不会改写正文 |
| `dir` | **必填**。数据目录路径 |
| `operationId` | 可选的幂等键，重试时用同一个 |
| `now` | 可选的写入时间戳，默认 `Date.now()`；主要用于可重复的测试和示例 |
| `lockTimeoutMs` | 抢锁等待上限，默认 3000 |
| `listHistory.limit` | 默认 20，最大 200；按版本从新到旧，`before` 省略或传 `null` 从最新版开始，`nextBefore` 用于翻页，没有更多时为 `null` |

`readDraft` 对空稿返回 `{ ok: true, itemId, revision: 0, empty: true, corrupt }`；显式传 `revision: 0` 也返回这个空稿结果，即使已有后续版本。结果里的 `corrupt` 是读不懂的行数（0 表示没有）。`listHistory` 只给版本号、时间和字节数，不给正文，要看正文请逐版 `readDraft`。

失败码：`invalid_input`、`conflict`、`operation_conflict`、`revision_missing`、`text_too_large`、`version_limit`、`busy`、`unreadable`、`storage_error`。导出常量：`MAX_TEXT_BYTES`、`MAX_VERSIONS_PER_ITEM`、`MAX_ID_LENGTH`。

## 存储

```
<dir>/drafts/<hash(scopeKey)>/<hash(itemId)>.jsonl
```

`scopeKey` 和 `itemId` 先取哈希再进文件名，所以路径字符不会把稿子写出数据目录；`itemId` 仍受上表的长度和控制字符限制。一行一版：

```json
{"v":1,"scopeKey":"private:owner","itemId":"story-1","revision":2,"baseRevision":1,"operationId":"","at":1795432493803,"text":"…"}
```

写入会先拿同目录下的 `<hash(itemId)>.jsonl.lock` 目录锁（默认等 3 秒，拿不到返回 `busy`；同机按 pid 判断持有者是否还活着），然后单行追加并 `fsync`，不会重写整份文件。读不懂的旧行原样留着。如果上次崩溃停在半行，下一次写入会先补换行，让半行保持为坏行、新版本照常可读；前提是还有完整的旧版，全是坏行时读写都返回 `unreadable`。

## 局限

- 不判断内容好坏、不生成正文。
- 不替她决定"该写了"或"该改了"：什么时候让她写，是你的应用的事。
- 不做遗忘和裁剪：旧版是她的过去，删不删由你决定。
- 稿本里是她写的原文。如果作品属于私密内容，请把数据目录当成私人数据保管。
- 版本 0.1.x，接口不保证稳定，变化会写进 CHANGELOG。

开发过程与测试清单见 [报告](reports/drafts-zh.md)。
