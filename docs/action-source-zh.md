# 发起来源判据：只认结构化证据

[English](en/action-source.md) · 中文（本页）

> 实验层入口（见包里的 `api-tiers.json`）：`/action-source` 可能在小版本里改名或改参数，用的话请锁定版本。

`then-later/action-source` 回答一个问题：**这条动作，是别人要她做的，还是她自己做的？**

它是纯函数：不含私有数据、不碰存储、不依赖宿主，只把一条动作落进三个桶：`asked`（被要求）、`self`（自己发起）、`unknown`（判不出）。

## 什么时候用

你要记录角色的行动并区分主动与被动（例如配合 [自主行动日志](self-actions-zh.md) 的 `source` 字段）。

先说不能做的事：**不能从用户说的那句话里猜。**中文口语没有可依赖的边界，"初稿看起来还行""先别存稿"这类句子都会让关键词判断出错。所以你需要在自己的回合模型里判出这一轮的触发种类，再交给库；库只做受约束的判定。**自由文本一律不当证据。**

## 用法

```js
import { classifySource, noExternalInput, describeSource } from 'then-later/action-source'

classifySource({ action: 'draft_read', trigger: null })                       // 'self'
classifySource({ action: 'draft_read', trigger: noExternalInput() })          // 'self'
classifySource({ action: 'draft_read', trigger: { kind: 'system' } })         // 'unknown'
classifySource({ action: 'draft_read', trigger: { kind: 'user-mention' } })   // 'unknown'
classifySource({ action: 'draft_read', trigger: { kind: 'user-request' } })   // 'asked'
classifySource({ action: 'draft_delete', trigger: { kind: 'user-request', action: 'draft_read' } }) // 'unknown'
classifySource({ action: 'draft_read', trigger: '帮我看看初稿' })              // 'unknown'（文本不是证据）

describeSource('unknown', { system: true }) // '系统触发（定时/空闲/提醒），不计入自己发起'
```

## 判定规则

| `trigger` | 结果 | 理由 |
| --- | --- | --- |
| `null` | `self` | 你显式声明"这一轮没有外部输入" |
| `{kind:'none'}` | `self` | 同上，只是写法不同 |
| `{kind:'system'}` | `unknown` | 定时器 / 空闲窗口 / 提醒。**系统触发永远不算她自己发起** |
| `{kind:'user-mention'}` | `unknown` | 提到了，但不是要求 |
| `{kind:'user-request'}` | `asked` | 用户要求。若触发里带了 `action` / `tool`，必须与本次的一致，否则 `unknown` |
| `undefined` / 字符串 / 数组 / 其它 | `unknown` | 取不到值，或者是自由文本，都不当证据 |

入参是 `{ action?, tool?, trigger? }`：`action` 是这条动作的名字（如 `draft_save`），`tool` 是这一轮调用的工具名。`kind` 去掉首尾空白后再判。只有 `user-request` 才核对名字：值为 `undefined` 算没填；本次填了就得是字符串，触发里填的还得去掉首尾空白后非空，并与本次去掉首尾空白后的名字完全一致。否则返回 `unknown`。

常量：`SOURCES`（`asked`/`self`/`unknown`）、`TRIGGER_KINDS`（`user-request`/`user-mention`/`system`/`none`）。`describeSource(source, { system, lang })` 给出一句说明，默认中文，英文传 `lang: 'en'`，只用于日志和报表，不参与判定。只有 `source` 为 `unknown` 且 `system: true` 时才显示系统触发。

## 为什么系统触发要单列

假设她原本没有自己发起的动作，把一夜里 7 次定时触发的动作都算成"自己发起"，计数就从 0 变成 7。想统计主动性，分子只能来自 `self`。只有确认这一轮没有外部输入时，才声明 `null` 或 `{kind:'none'}`。

## 局限与注意

- **不从文本里猜。**传字符串直接 `unknown`；没有"智能一点"的开关。
- **没人叫她，不等于 self。**没有触发有很多原因（文本没采到、会话键对不上、长回合过期），只有你显式声明才算。
- **`null` 容易被意外造出来。**`turn.trigger ?? null`、映射成 `null` 的数据库 NULL 都可能把"没取到"变成"没有外部输入"。JSON 往返时，对象里值为 `undefined` 的属性会消失，数组里的 `undefined` 会变成 `null`。只在确实没有外部输入时传 `null`。怕写错就用 `noExternalInput()`，名字本身是一次提醒；也可以只用 `{kind:'none'}`。
- **原型链上的 `action` / `tool` 也算"标了"**，不能靠继承绕过核对。
- **永不抛错。**任何异常输入（`null`、数字、数组、抛错的 getter）都落到 `unknown`。
- 只传你已经判好的种类与名字就够了，不必传对话原文。

开发过程（早期关键词判断为什么被放弃）与测试清单见 [报告](reports/action-source-zh.md)。
