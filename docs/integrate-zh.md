# 接入指南：把角色接到你自己的宿主

[English](en/integrate.md) · 中文（本页）

> `then-later` 负责“经历过什么、后来怎么想”，`whale-emotion-intake` 负责“这句话是不是她的感受”。两者互相独立，也不绑定任何具体的聊天平台或宿主。
>
> 还没写过程序的，先走[从一个空文件夹开始的教程](tutorial.md)。

## 1. 安装

```sh
npm i then-later whale-emotion-intake
```

Node.js 20+。两个包都是 ESM，无原生依赖。只用记忆、不管情绪，只装 `then-later` 即可。

## 2. 最小可用：一条经历

```js
import { selfExperience } from 'then-later'

const dir = './data'
const text = '读到守灯人怕黑'
const { id, at } = selfExperience.addExperience(dir, {
  text,
  thought: '我以为他怕黑'
})
while (Date.now() <= Date.parse(at)) await new Promise((r) => setTimeout(r, 1))
const revised = selfExperience.reviseExperience(dir, { id, thought: '他在给晚归的船留灯' })
if (!revised.ok) throw new Error(revised.error)

selfExperience.currentView(dir, id, { asOf: at })  // 只有「当时」
selfExperience.currentView(dir, id, {})            // 「当时」+「后来」
```

`then` 写下后不可改，修订通过追加 `later` 事件完成。`asOf` 的截止时间算在内，所以例子等时钟走过写入时刻才修订。传日期（`YYYY-MM-DD`）则看到本机时区那天结束时已有的修订。默认视图按现在的封存状态过滤，见[宿主责任边界](host-boundary-zh.md)。

`addExperience` 要有非空的 `text`，成功时返回整条记录（含 `id`、`at`），校验失败会抛错。用默认的文件后端时，`reviseExperience` 要有 `id` 和非空的 `thought`。成功返回 `{ ok: true, id, at }`（有修订感受时还带 `feeling`），拒绝则返回 `{ ok: false, code, error }`。`currentView` 返回带 `then` 和 `later` 的记录，指定记录不存在或在当前视图不可见时返回 `null`。

## 3. 情绪候选：一条消息

```js
import { scoreTurn } from 'whale-emotion-intake'

const r = scoreTurn({
  otherText: '房间有点闷',        // 评价对象是房间 → 只进证据
  selfText: '我觉得心里闷',       // 第一人称体验 → 她的感受
  prevAskedSelf: false
})
// r.write          → 可写候选 { dim, value, source, a }；没有就是 null
// r.moment         → 是否构成“时刻”候选（true / false）
// r.selfEvidence   → ['闷']，她自己说的体感词
// r.otherEvidence  → ['闷']，对方说的词，只做证据，不直接改情绪
```

**关键约定**：宿主只用采纳的 `write` 改情绪；证据可以参与时刻候选的判定。`recordWrite` 要传有限数值的 `now`，成功时返回新状态，不修改入参。

## 4. 宿主接线的四个点

事件名和工具名由你的宿主决定，下表只说每个时机该做什么：

| 时机 | 做什么 |
| --- | --- |
| 上下文注入 | 到点的计划、后果回看、跨天陈述、相关旧经历 |
| 回合结束 | 采集：`scoreTurn` → 宿主决定是否采纳 `write` / `moment` |
| 工具注册 | 给她定时 / 跨天小事的工具——她主动用才算数 |
| 定时任务 | 巩固、封存、清理；不要替她决定做什么 |

回合结束时的采集，大致长这样（`on('after-turn')` 是示意，换成你的宿主的钩子）：

```js
import { allowWrite, askedSelf, recordWrite, scoreTurn } from 'whale-emotion-intake'

let state = {}            // 宿主自己持久化；缺省空对象即可
let prevAskedSelf = false
let turnIndex = 0

// 采纳策略由宿主定；这里示意“配额内的候选都采纳”
const adopt = (r) => true

on('after-turn', (turn) => {
  turnIndex += 1
  const r = scoreTurn({ otherText: turn.other, selfText: turn.self, prevAskedSelf })
  prevAskedSelf = askedSelf(turn.other)
  const now = Date.now()
  if (r.write && adopt(r) && allowWrite(state, { turnIndex, now })) {
    const next = recordWrite(state, { turnIndex, now, write: r.write })
    if (next) {                 // 可能返回 null（非法 state / 缺 now / 空候选）
      state = next
      applyToMood(r.write)      // 你的宿主怎么改情绪，自己定
    }
  }
  if (r.moment && adopt(r)) queueMoment(r)
})
```

`allowWrite` 检查写入配额（冷却、近期回合和每日上限）。`adopt` 是宿主的采纳决定。`moment` 只是候选；需要限制时刻的触发频次时，宿主另用 `momentDue` 和 `recordMoment`。

## 5. 隐私

- 情绪模块在本地计算，返回候选和证据词，证据词来自输入。如果要把候选送模型，只送脱敏后的“粗语义 + 句法标记”，不送原话。
- 如只采集“主人私聊”，宿主须在调用前过滤群聊和其他人。情绪模块不判断会话归属；符合规则的对方话语也能产生 `write` 候选。
- 状态由宿主管理。落盘时用原子写入；读到损坏的状态，先暂停使用，别按空记录重建。

## 6. 回滚

宿主可以给每个新能力配独立开关，例如标记文件。接线时明确开关的作用范围：

- 如果只在注入和工具注册处检查标记，删标记就只停这两处，后台的巩固、封存、清理仍由定时任务控制；
- 要停掉全部后台写入：禁用整个插件，或取消宿主的定时任务；
- 重启后是否还注册工具，由宿主的注册逻辑决定；停用开关与删除历史数据是两项操作。

停用是否立即生效，取决于宿主：注入层若每轮读取开关，删标记后下一轮即停；工具是否消失取决于宿主何时重新注册。确认方法：停用后观察下一轮上下文是否仍有该段、工具列表是否还在、定时任务是否还产生注入记录。只看“没有新注入”不足以证明后台已停，要等一个定时周期再看后台任务是否仍在写入。

## 7. 不要做什么

- 别把“评价词”直接写成情绪（好听 ≠ 她开心）；
- 别用完成率、截止日、优先级去管理她的计划；
- 别让回看写成“你没做到”；
- 别让提醒变成催办。

## 8. 局限

- 情绪采集用中文词表和句式。把上面的输入直接换成 `The room feels stuffy.` 和 `I feel down.`，实测是 `write: null`、`moment: false`，两边的证据数组都为空。想接模型做候选，先读 [情绪采集的开发记录](reports/emotion-intake-zh.md) 里的失败记录再决定。那次模型候选的实测未达标，原因未查清。
- 开发记录见 [情绪候选的开发记录](reports/integrate-zh.md)（中文）。
