# 情绪采集：把"她懂"和"她感到"分开

[English](en/emotion-intake.md) · 中文（本页）

`whale-emotion-intake` 用中文词表逐句判断是谁的感受，把评价和感受分开。`scoreTurn` 是纯函数，只给候选。跨回合和每天的配额要由宿主检查和记录。模块不碰存储、不碰模型、不联网。

## 什么时候用

角色说"好听""房间有点闷""有点冲"时，这些是**评价**，评价的对象是房间、声音、菜，不一定是她感到的。"我觉得心里闷""我有点难过"这类第一人称体验才是更强的信号。如果不分开，夸两句心情就飘，说两句难听就沉：情绪通胀。

如果你的角色有情绪或心境状态，并且想用对话来推动它，可以用它判断"这一句能不能推动情绪"。它只给候选，是否采纳由你决定。

## 安装与试跑

需要 Node.js 20 或更高版本。示例用中文，脚本没有英文输出开关。

```sh
npm i whale-emotion-intake
node node_modules/whale-emotion-intake/example.mjs
```

在仓库里：`node packages/emotion-intake/example.mjs`。

## 最小例子

```js
import { scoreTurn, allowWrite, recordWrite } from 'whale-emotion-intake'

const r = scoreTurn({
  otherText: '我有点难过',
  selfText: '我也有点闷',
  prevAskedSelf: false
})

r.selfEvidence   // ['闷']：她的表达证据
r.otherEvidence  // ['难过']：对方的表达证据
r.write          // { dim: 'v', value: -0.15, source: 'self_felt', a: 1 }
r.moment         // true，够得上“值得记住的一刻”的候选
r.sources        // ['other_evidence', 'self_felt']

// 配额：state 由你持有，recordWrite 必须传 now
let state = { intakeLog: [] }
const now = Date.now()
if (r.write && allowWrite(state, { turnIndex: 1, now })) {
  state = recordWrite(state, { turnIndex: 1, now, write: r.write }) ?? state
}
```

`otherText` 是对方的话，`selfText` 是角色的话，默认都为空串。`prevAskedSelf` 表示上轮是否在问角色的感受，默认 `false`。本轮没有 `self_felt` 候选时，`contagion`（`{ confidence, push }`）在置信度 >= 0.4 且 |push| >= 0.12 时才算来源，按方向给 ±0.10。`tone` 默认 `true`，见下文。

## 规则

| 分句 | 处理 |
| --- | --- |
| 她用第一人称 + 体感/情绪词 | 排除对物的评价等情况后，给强候选。分句里正负感受并存时只留证据 |
| 她省略主语，且 `prevAskedSelf: true` | 还要有程度词和感受词，没有识别出的对象或他人，正负不混杂，才给弱候选 |
| 识别出的第二、三人称或假设 | 感受词可作证据，通常不算她的自感。「你让我很开心」这类直接引出感受的「让我」可以算 |
| 转述 | 感受词记入 `transferEvidence` |
| 识别出的疑问或否定 | 不记普通证据。对方命中直接偏好短语时，否定仍可算偏好，疑问不算 |
| 评价 | 她说「这首歌好听」留下评价证据，对方只说这句话时不留证据 |

权重与配额：

- 对方命中直接偏好短语（如「我喜欢你」「我不喜欢你」）：±0.10，识别出的否定也按极性算。「我喜欢茶」不命中直接偏好；
- 他的一般情绪词：0，只进证据，但可以作为 moment 的强证据源；
- 她的强、弱自感候选都是 ±0.15；
- `scoreTurn` 每回合最多给一个 `write`，取绝对值最大的候选，变化量不超过 0.15；
- 跨回合配额由 `allowWrite` 判断：两次写入的回合号至少相差 2（第 1 回合写入后最早第 3 回合再写），前 3 回合已写 2 次则跳过，按上海时间每天最多 6 次；
- `moment` 要有至少 2 个不同来源，其中至少 1 个强来源（`self_felt` / `other_direct` / `other_evidence`），或凑齐 `self_weak` + `contagion`。采纳前调用 `momentDue(state, { turnIndex, sources, now })`，采纳后用相同参数调 `recordMoment`。两次回合号至少相差 2，同一组来源当天只触发一次，按上海时间每天最多 3 次（`MOMENT_DAY_CAP`）。

语气只做抑制：夸张标点、笑声、省略号会把已放行的值乘以 0.5 到 1.0 的系数（双方取较小值），**绝不单独产生情绪**。例如 `好听！！！` 不产生情绪，`我有点闷！！！` 比 `我有点闷` 的力度小。

## 返回值与状态函数

`write` 与 `moment` 都只是**候选**。`source: 'self_felt'` 表示"候选来自她第一人称的自感句"，不是模型真的感觉到了什么。

| 字段 | 类型 | 空值 |
| --- | --- | --- |
| `otherEvidence` / `selfEvidence` | `string[]` | 该侧没有通过上述规则的证据时 `[]` |
| `transferEvidence` | `string[]` | 没有转述/引用时 `[]` |
| `write` | `{ dim: 'v', value, source, a }`，`a` 为 0 或 1 | 没有候选时 `null` |
| `sources` | `string[]` | 没有来源时 `[]` |
| `moment` | `boolean` | 不够时 `false` |
| `cues` | 语气调整前的候选数组 | `[]` |
| `otherFeatures` / `selfFeatures` | 双方各自的 `featureFlags` 结果 | 空文本也返回特征对象 |

证据和 `write` 相互独立：对方说「房间有点闷」会得到 `write: null`，但 `otherEvidence: ['闷']`。证据不会直接改情绪，但可以作为 moment 的来源，所以 `write` 为空时不要丢弃证据。

状态函数：

- `allowWrite(state, { turnIndex, now })`：只读，不修改 `state`。`turnIndex` 默认 0，请传递增的回合号。`recordWrite` 和 `recordMoment` 本身不检查配额。
- `recordWrite(state, { turnIndex, now, write })`：不修改入参，返回新 state（`intakeLog` 保留最近 100 条）。`state` 要传对象（可用 `{}`，不能为 `null`），还要传 `now`（毫秒时间戳、`Date` 或 ISO 时间串），以及 `dim` 为 `'v'` 或 `'a'`、`value` 为有限数、`source` 为非空白字符串的候选。缺失或不合格返回 `null`，不占配额。
- `momentDue` 只读。`recordMoment` / `mergeMomentWindow` **会原地更新**你传入的 `state`，请自备状态容器。
- 另有 `classifyClause`、`featureFlags`、`categoryOf`、`wordsInText`、`askedSelf`、`toneFactor` 等纯函数可单独使用。

## 局限与注意

「我懂这种委屈」「我理解你这几天一直都特别难过」可能误记成自己的感受。「看你难过我也很难过」反而会漏。遇到转述或共情，先核对谁在说、谁在感受，再决定是否采纳。

`askedSelf` 只看人称和附近的词。「我知道你很开心」也会返回 `true`，下一句「有点累」就可能被当成回答。宿主确认上一句确实在问她时，再传 `prevAskedSelf: true`。

写入前用 `allowWrite`，记录时刻前用 `momentDue`。记录函数不复查配额，重复调用会重复记。

- **时区。** `allowWrite` / `recordWrite` / `momentDue` / `recordMoment` 按 Asia/Shanghai 划分当天。只有 `recordWrite` 必须传 `now`，其余三个省略时读系统时钟。建议同一轮传同一个时间戳。
- **只有词表和规则**，不做句法分析。英文按整句判断，复杂句、中英混着说、一段里好几句话都可能漏；方言、反讽、新词会漏；评价对象词表有限，新名词可能被当成她的体感。
- **已知会误判的几类：**
  - 条件句只按分句判断：「如果下雨，我会很难过」的后半句会被当作她当前的自感；
  - 对方说「喜欢你的话」这类句子里，条件的「的话」会被当成名词「你的话」，条件句漏判；
  - 她说「和你在一起我很开心」、对方说「我告诉她我喜欢你」这类带听者/同伴人称的句子，当前不会产生候选；
  - 「让我」只看是否直接支配感受词，复杂句式可能漏判；
  - 否定、反讽可能漏。
- 把它当"候选"，不是"判定器"；保留采纳或拒绝的余地。
- **不推荐用模型再给一层候选标签。**项目试过的去标识化方案（不把原词发给模型）未达到端到端质量门槛，详见 [报告](reports/emotion-intake-zh.md)。
- 版本 0.1.x，接口不保证稳定，变化会写进 CHANGELOG。

设计过程与评测数字见 [报告](reports/emotion-intake-zh.md)。
