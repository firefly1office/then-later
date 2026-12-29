# 事实键（`factKey`）

[English](en/fact-key.md) · 中文（本页）

把某件事的「某一面」记成一条可以被取代的事实。同键追加新值时，旧事件保留，读取时才标出取代关系。

**默认关闭。** 新库首次用 `factKey.setFact` 写事实时创建文件。导入备份也能带回这个文件。事实键不接召回、不进注入、不参与封存判定。

## 什么时候用

经历记录是整条不可变的：`then` 一个字都不改，改主意是追加 `later`，别再提起是封存。但有些事比「整条」更细。她上个月说爱喝拿铁，这个月说戒了：把整条经历封掉太重，改 `then` 又违背不可变。

事实键按 **`对象.方面`** 把这类事切开，只追加：

- 想知道「现在这一面是什么」，读现行事实；
- 想知道「以前怎么说过」，读这个键的家谱；
- 想退回旧说法，把旧值再写一次。

## 最小例子

```js
import { factKey } from 'then-later'

const dir = './memory'   // 你的记忆目录（首次写入时创建）

factKey.setFact(dir, { key: '她.咖啡', value: '喜欢拿铁', about: '阿秋' })
// → { ok: true, noop: false, id, at, key, value, about }，首次写入没有 supersededBy

const r = factKey.setFact(dir, { key: '她.咖啡', value: '戒了，改喝无糖茶', about: '阿秋', note: '她自己说的' })
// → r.supersededBy 是被取代的那条的 id。无法确认旧记录可见时省略这个字段。

factKey.currentFacts(dir)                // 每个键只剩最新一条：[{ key: '她.咖啡', value: '戒了，改喝无糖茶', ... }]
factKey.historyOf(dir, '她.咖啡')         // 可见的家谱（按追加顺序），旧的那条带 supersededBy
```

其他读取方法：

```js
const { rows, bad } = factKey.readAll(dir)
const until = Date.now()
const expId = 'exp_example'               // 换成你要查的经历 id
factKey.readFacts(dir)                    // { all, current, byKey, bad }；all 里旧的一代带 supersededBy
factKey.factsForExp(dir, expId)           // 某条经历带出来的事实，每条带 isCurrent（0.43 起默认视图：经历封存着就是空清单）
factKey.factsForExp(dir, expId, { includeSealed: true, reason: 'erase-check' }) // 撤回前核对用全量视图
factKey.derive(rows, { until })           // 只按传入的行算 { all, current, byKey }，until 用毫秒
```

- **noop**：写入的值、`about` 和 `expId` 都与该键最后一条事件相同时，不产生新事件，只返回 `{ ok: true, noop: true, key, value }`。`note` 不参与这个判断。
- **按某一刻回看**：`readFacts` / `currentFacts` / `historyOf` 收 `{ until }`。只看 `at` 不晚于截止时间的事件，仍按文件顺序取代。可传毫秒时间戳或日期（如 `'2026-11-15'`，取本地当天最后一毫秒）。空串不限时间，无法解析的非空日期抛 `FACT_BAD_UNTIL`。封存按现在算。
- **撤销**：想退回旧说法，再 `setFact` 一次旧值就行，家谱不会丢。

## 文件：`fact-events.jsonl`

`setFact` 在记忆目录下追加事件，一行一条。下面另举一条带 `expId` 的记录。长度按 JavaScript 字符串的 `.length`（UTF-16 码元）算。

```json
{"v":1,"type":"fact_set","id":"fact_mhx7k2a9","key":"她.咖啡","value":"戒了，改喝无糖茶","about":"阿秋","expId":"exp_mhx7k2a9","note":"她自己说的","at":"2026-11-27T00:41:02.113Z","day":"2026-11-27"}
```

| 字段 | 口径 |
| --- | --- |
| `v` / `type` | 恒为 `1` / `fact_set`（认不出的当坏行） |
| `id` | 库生成的 id 带 `fact_` 前缀，不要解析。生成时不查重 |
| `key` | 必填，去掉首尾空白后最多 120 字。形如 `对象.方面`，第一个点两边都不为空，`她.喜欢.咖啡` 也行 |
| `value` | 这一面现在是什么；必填，不能全是空白，最多 500 字，原样保存（不 trim） |
| `about` | 可选，最多 120 字：这件事是关于谁的（人或物），不改变键，但会影响 `noop` |
| `expId` | 可选，最多 120 字。须是可见经历的 id，不能含空白、英文或中文逗号、竖线。格式错报 `INVALID_EXPERIENCE_KEY`，不存在或已封存报 `EXPERIENCE_NOT_FOUND`。撤回该经历时一起清 |
| `note` | 可选：一句说明，最多 200 字 |
| `at` / `day` | ISO 8601 时刻与本地日。默认用当前时间，可在输入中传 `now`（Date 或日期字符串），无效时间抛 `FACT_BAD_NOW` |

**取代关系不存在文件里**，由「同一 `key` 的下一条事件」在读时推出来（标 `supersededBy` / `supersededAt`）。`setFact` 不改旧行。追加中断仍可能留下半行。

## 坏行与擦除

- **坏行 fail closed。** 事实文件有坏行时，`readFacts`、`currentFacts`、`historyOf`、`factsForExp` 默认抛 `FACT_EVENTS_CORRUPT`，`setFact` 也拒写。除 `historyOf` 外，这些读取可以传 `allowCorrupt: true`。`readAll` 直接返回 `{ rows, bad }`。有坏行的结果只供备份、计数，别拿来展示。
- **封存。** 0.43 起，默认读取（含 `readAll`）遇到坏封存日志抛 `SEAL_EVENTS_CORRUPT`，隐藏 `expId` 指向已封存经历的事实。全量读取要传 `includeSealed: true` 和非空字符串 `reason`，缺理由抛 `SEALED_REASON_REQUIRED`。
- **封存最新一代不会让旧值复活。** 默认读时，这个键可以没有现行值，旧行也会隐去指向封存行的取代标记。别用 `derive(readAll(dir).rows)` 代替 `currentFacts(dir)`，前者少了封存行，可能把旧值算成现行。
- **与 `erase` 配合。** `eraseExperience(dir, { id, reason, actor })` 需要当前 id、撤回理由和请求人。成功撤回会清掉 `fact-events.jsonl` 中挂在这条经历上的事件，条数见 `removed.fact`。删掉最新一代后，剩余的最后一代成为现行，封存的仍不展示。
- 事实文件里有坏行时，擦除整次拒绝（`ERASE_EVENTS_CORRUPT`，`file: 'fact-events.jsonl'`），不假装删干净了。

## 局限与注意

- **不接召回。** 事实键不影响 `recall` 排序，不进注入，不进 `waking` / `book` / `recap`。要让角色用上现行事实，由你读出来放进提示词。
- **不进 SQLite。** `backend: 'sqlite'` 时事实事件仍只在 JSONL 里。
- **不检测冲突。** 同一个键写两个互相矛盾的值，后写的赢，库不判断哪个更可信。
- **不自动抽取。** 事实由你的应用（或角色自己）显式写，库不从对话里猜。
- **与 `fact-cards.jsonl` 并存。** 那是另一套「关于他的稳定事实」（`fact-store.js`），口径不同：它带置信度，默认给同一主体的单值类（项目、地点、名字、关系）的旧值标 `supersededBy`，预算和喜好类可以同时保留多条。
- **没有 undo API。** 撤销就是再写一次旧值。
- **撤回按关联清，不按原话清。** 如果你把记录原句写进 `value`，又让 `expId` 指另一条，撤回后按字节扫目录仍能搜到那句话。撤回前先用 `factsForExp(dir, id, { includeSealed: true, reason: 'erase-check' })` 看有哪些事实指向它（经历封存着时默认视图给的是空清单）。
- **判坏的口径一样。** `erase` 和 `fact-key` 都按 `isValid` 判：事实文件里有一行不合格，`currentFacts` 会抛 `FACT_EVENTS_CORRUPT`，撤回也整次拒绝（`ERASE_EVENTS_CORRUPT`）。导入要剔行时事实文件有坏行，也拒绝导入（`IMPORT_FACTS_CORRUPT`）。
- **坏行检查。** `then-later doctor <记忆目录>` 会查 `fact-events.jsonl` 的非法 UTF-8，但不按 `isValid` 验行。用 `then-later selftest --data <数据根>` 查事件坏行合计，记忆目录应为 `<数据根>/plugin-data/biomimetic-memory/`。单查事实文件看 `factKey.readAll(dir).bad`。
- **并发。** `setFact` 和 `erase` 共用记忆目录的写锁，同一目录的写入会串行执行。
- `value` 不做 trim：`'拿铁'` 和 `'  拿铁  '` 算两代。

## 致谢

「对象.方面」的事实键思路借自 [dsh-fish-memory](https://github.com/Yuuyuko-uu/dsh-fish-memory)（自定义许可，只学思路，未复制代码）。详见 [借鉴与致谢](attribution-zh.md)。开发记录见 [reports/fact-key-zh.md](reports/fact-key-zh.md)。
