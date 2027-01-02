# 分层记忆与双通道回想

[English](en/layered-recall.md) · 中文（本页）

角色写下一件事时的想法，和很久以后回头看时的想法，往往不一样。分层记忆让两者分开保存、分开检索：你可以问「当时她怎么想」，也可以问「后来她又怎么看」。双通道回想可以用词面和向量两路找原文，再交给本机模型核对来源。

这些功能按需启用。入口是：

- CLI：`memory-layers`、`recall-dual`
- MCP（完整档，`--owner true`，设置 `THEN_LATER_LOCAL_RECALL_PORT`）：`memory_recall_dual`、`memory_attention`
- 库：`import { memoryLayers, dualRecall, activeMemory } from 'then-later'`

`recall-dual` 需要一个本机模型服务来核对来源，怎么起见[用本机模型核对召回](local-recall-zh.md)。

## 记忆分几层

| 层 | 内容 | 何时可见 |
| --- | --- | --- |
| 工作记忆 `working` | 自己写下的未完事项 | 未处理或重新打开。办完、搁置会退出这一层 |
| 经历 `episodic` | 当时写的经过、场景、引文和出处 | 按经历的时间和权限读取 |
| 反思 `reflective` | 当时的想法和感受，以及后来追加的想法和感受 | 每个字段保留自己的来源路径和记录时间 |
| 当时的想法和感受 `then` | 写下经历时的 `then.thought` 与 `then.feeling[i]` | 同该经历的时间、权限和封存状态 |
| 后来的想法和感受 `later` | 后记中的 `later[i].thought` 与 `later[i].feeling[j]`，还有办完、搁置时写的备注 `unfinishedState.note`，前几笔写过的在 `unfinishedState.earlier[i].note` | 后记已经写下且整条来源链可见；又拾起来的，以前的备注不再给 |

例如，阿秋一月写下「当时喜欢灰色」，次月又写「现在喜欢靛蓝」。检索结果可以分别指向 `then.thought` 与 `later[0].thought`。按一月的时间切片查询，只能看见当时已经写下的部分。

这些视图在读取时从同一条经历生成，不需要迁移数据。

### 封存和权限

封存使用已有的 `seal` / `unseal`。进入双通道前，先判定记录可见性，再沿 `then.refs` 检查被引用的经历。任一来源被封存、被撤回或超出当前权限，依赖它的记录也退出本次视图。没有明确记录的来源关系，系统不会去猜。模型调用返回后，会再核对一次来源字段和当前可见性。

## 怎么用

先在端口 8081 启动本机复核模型，再用空的 `./demo` 目录试。把 `EVENT_ID` 换成 `write` 返回的 `id`。`working` 只检索未完事项，问句里带上「底座」更容易找到。

```sh
then-later write --data ./demo --text "我在展馆收了那盏灯。" --unfinished "量一下底座"
then-later memory-layers --data ./demo --layer working
then-later recall-dual --data ./demo --port 8081 --query "展馆那盏灯的底座还要做什么？" --layer working
then-later seal --data ./demo --id EVENT_ID
```

- `recall-dual` 用 `--port` 或环境变量指定本机复核模型端口（1 到 65535）。`--query` 和可选的 `--context` 各限 500 个 UTF-16 代码单元。要带令牌、指定模型名，设置 `THEN_LATER_LOCAL_RECALL_PORT`、`THEN_LATER_LOCAL_RECALL_MODEL`、`THEN_LATER_LOCAL_RECALL_TOKEN`，见[用本机模型核对召回](local-recall-zh.md)。
- `--layer` 取 `all`、`working`、`episodic`、`reflective`、`then`、`later`。不给就是 `all`。
- `recall-dual` 想用预训练的向量模型，用 `--embed-port` 与 `--embed-model` 成对配置，或设置 `THEN_LATER_EMBED_PORT` 与 `THEN_LATER_EMBED_MODEL`。向量服务要兼容 `/v1/embeddings`。e5 一类模型还要设 `--embed-query-prefix` 和 `--embed-text-prefix`（或 `THEN_LATER_EMBED_QUERY_PREFIX`、`THEN_LATER_EMBED_TEXT_PREFIX`），不设会差很多。请求目标是 `127.0.0.1`，拒绝重定向、残缺批次和维度变化。若启用了 Node 环境代理，把 `127.0.0.1` 加进 `NO_PROXY`。双通道每批最多八段，语料很大时重算向量会慢。0.48 起，设了 `THEN_LATER_EMBED_PORT` 和 `THEN_LATER_EMBED_MODEL`，[`memory_search` 也会按意思找](../adapters/mcp/README.md#也按意思找)，补算时会把各会话未封存的原文、后来补的想法、写了的线索（`recallCues`）、结掉或先放下一件事时写的备注和 200 句固定的闲话发给向量服务，结果缓存在记忆目录的 `meaning-vectors.v1.jsonl`。只读模式不补算、不写缓存。

`memory-layers` 返回 `ok` 和 `items`，默认取最后 8 条（可用 `--limit` 调整），每条有 `id`、`sourceIds` 和 `fields`。`recall-dual` 返回 `status`（`related` 或 `unmatched`）和 `items`。命中时有 `route`（`event` 或 `fusion`），唯一一条结果带 `id`、`layer` 和 `passages`（`source`、逐字引文 `text`、记录时间 `at`），引文是对方说的那句时多一个 `speaker: 'user'`。查空时 `items` 为空，没有 `route`。

## 它怎么判断问的是哪一层

自动判断用的是中文规则。英文问题要限定时点，请明确指定层。「刚贴上时，我觉得方便吗？」会去找当时的想法字段；「后来我有什么新看法？」会去找后记。明确询问地点、人物、做法的句子通常仍按事件检索，例如「当时我觉得方便的那张表贴在哪里？」。需要直接指定时点时，用 `--layer then` 或 `--layer later`。

问题限定了想法的时点时，同一事件的正文和场景各取最多 160 个字符，帮助理解「它」「这样」等指代。选事件和选引文分两步：即使这个事件没有那个时点的想法，也可以被选中，此时直接返回空。可引用的编号只分配给所问时点的想法和感受，模型生成的解释不会写进记忆。

## 两路检索怎么合

一般事件查询先用 `premise` 档核对事件，规则命中也可直接返回。仍查空时，模型还可从最多 60 条经历的正文开头（各最多 20 个 UTF-16 代码单元）里再选一次。只有能在最新可见字段里逐字定位的引文才会返回。找不到时，再进入下面的融合检索。限定到具体层或由私聊消息触发主动记忆时，直接走融合检索。

1. 把可见的原文字段切成有重叠的片段。词面通道按 BM25 检索，用项目已有的中文分词和同义词变体。
2. 向量通道独立检索片段。默认用本次可见语料的词共现统计生成向量，按余弦相似度排序；也可以换成上面说的外部向量服务。默认方案依赖语料里可观察的上下文，罕见词、很小的库和全新措辞可能没有向量信号。
3. 两边分别按事件去重，最多各取 20 个事件，用倒数排名融合。最多五个候选交给本机模型选一个，再核对问题里已有的前提和能支持判断的原文。返回一条来源可定位的引文，或者空。

## 主动记忆

新的私聊消息或唤醒事件，可以让角色「想起」相关的经历、反思或未完事项。它和上面共用同一套候选与核对逻辑：

- 唤醒事件轮流选仍然开放的工作事项，不调用模型。
- 同一会话实例每个回合最多递一条，同一事件 24 小时内只递一次。
- 新回合抵达后，较早回合迟到的结果自动丢弃。
- 重建宿主实例会重置这个展示预算。
- 只在私聊里触发。

宿主按回合顺序逐次等待同一个函数处理入站消息和唤醒事件。每个主人会话创建一个实例，必填的 `allows` 应同步返回布尔值，复用宿主的身份与人格可见性判断。`memoryDir` 指向 `./demo/plugin-data/biomimetic-memory`，其余变量由宿主提供。英文提示用 `lang: 'en'`，默认中文。返回的 `block` 只供这一回合的上下文使用：

```js
import { activeMemory } from 'then-later'

const onEvent = activeMemory.createActiveMemory(memoryDir, {
  chatKey: ownerChatKey,
  allows: row => hostCanRead(ownerChatKey, row),
  port: localJudgePort
})
const hint = await onEvent({ turn: turnNumber, trigger: 'message', text: incomingText })
if (hint.block) contextBlocks.push(hint.block)
```

`turn` 要用递增的非负安全整数；`trigger` 是 `'wake'` 或 `'message'`；可选 `context` 传上一轮话题。`hint.block` 为空表示这一轮保持安静，`hint.reason` 说明原因。递的原话是对方说的，`hint.block` 里写着「对方说的」，另有 `hint.speaker: 'user'`。

用 MCP 时，主人服务器绑定一个独立数据目录，设置 `THEN_LATER_LOCAL_RECALL_PORT` 并以 `--owner true` 启动。宿主在唤醒或入站时调用 `memory_attention`，传入 `trigger` 和递增的 `turn`，消息内容放在 `text`，返回内容怎么投递由宿主决定。宿主需要把这两个事件接好，主动记忆才会自动运行。

先设置 `THEN_LATER_LOCAL_RECALL_PORT`。如果按上面的示例封存了唯一的未完事项，先用 `then-later unseal --data ./demo --id EVENT_ID` 解封。再从仓库根目录运行参考宿主（提示固定为中文）：`node examples/reference-host/host.mjs --active --data ./demo`。启动时触发唤醒，之后每条普通输入触发一个消息回合，已提醒过的事项在 24 小时内不会重复出现。输入 `/quit` 退出。

## 局限与注意

- 查空只说明这次没找到，不要据此编造。
- 默认向量不是预训练语义向量；换说法跨度很大的问题，可能需要接外部向量服务。
- 召回到的引文来自可见字段，不代表问题里的所有细节都被证实；回答具体细节前，对着引文核对。
- 有候选时，查询、上轮话题和候选片段会发给本机复核模型。接上向量服务时，它还会收到查询、上轮话题和所查层的可见检索片段（包括用于理解指代的背景），见[用本机模型核对召回](local-recall-zh.md)里的「隐私」。

## 复跑评测

从仓库根目录运行：

```sh
export THEN_LATER_LOCAL_RECALL_PORT=8081
node tools/eval-dual-recall.mjs v3
```

末尾的题集名可以换成 `v4`、`smoke`、`layers` 或 `temporal`。脚本会核对题集摘要，逐题输出期望事件和实得事件（复核服务连续两次返回 HTTP 5xx 时记错误）；`THEN_LATER_EVAL_WORKERS`（1 到 4，默认 1）控制并发，应不超过你的服务的推理槽数。验收数字、逐题对照和设计来源见[开发记录](reports/layered-recall-zh.md)。

## 排查漏召回与控制上下文字数

你可以用 `then-later recall --data ./demo --query "海上灯塔" --explain true` 查看命中和轨迹。`visible` 是参与比较的可见记录数。字面检索会区分没有词重合、重合但未过门槛、通过后被条数限制截掉。混合检索和 `verified` 的命中来自各自的排序器，落选条目上的词和覆盖率来自单独的字面对照。轨迹只读，CLI 和库可用。

在 MCP 的 `memory_recall` 或库的 `injection.surface`（传私聊 `chatKey` 和消息 `text`）里传 `excerptChars`（至少 80 的整数），可以只摘录长原文里的相关片段。词只落在后记里时，长原文会显示开头。节选保留时间、当时的想法和原本会显示的后记，末行提示可按 id 翻全文。默认展示完整原文。

自己拼上下文时，可以从 `then-later` 导入 `renderHitsForContext`，传入命中和 `{ query, budgetChars, excerptChars, lang }`。`budgetChars` 必填，取非负安全整数。预算按 JavaScript 字符串长度计，包括标题和分隔符。超出时先缩短节选，整条仍放不下时，可以在 `omitted` 找到它的 id。把最近几轮消息传给 `injection.surface` 的 `history`。首条命中的正文去掉首尾空白后长度至少为 8，且完整出现在同一条纯文本消息里时，本轮返回空 `block` 和 `reason: 'in-history'`。

## 查找待核对的记录

当问题可能记错了前提，或问到了未记下的细节，你可以在 `memory_recall` 中传 `candidates: true`。正常命中在 `items`，待查记录在 `candidates`。每个候选附字面重合词、证据窗口和 `status: 'unconfirmed'` 标记。先用 `memory_read` 按 id 查原文，再判断它有没有写到所问的事。问到从未发生的事也可能找到用词相似的记录，所以候选默认关闭，自动递回只用正常命中。

库调用可以用 `explainRecall(dir, query, opts)` 或 `recallWithCandidates(dir, query, opts)`。两者都支持 `asOf`，不接受 `includeSealed: true`，保留普通召回的命中和顺序，只读，不记想起。

## 事实卡的来源

你可以在 `factStore.saveFacts` 的每张卡上设置 `provenance`，缺 `kind` 或 `value` 的卡会被跳过。从强到弱依次为 `user-confirmed`（本人确认）、`tool-observation`（工具观察）、`self-report`（本人自述）、`reported`（转述）、`bot-inference`（推测）、`roleplay`（扮演）。省略时按自述处理。同一事实重复出现会保留较强来源。`relevantFacts` 默认隐藏扮演和推测；传 `includeInferred: true` 可让推测参与筛选。姓名等类别靠中文问法触发，英文问句可能查不到。`renderFactsLine` 会标注推测和转述。

## 按日翻经历

你可以给 CLI `read` 传 `--from 2024-02-01 --to 2024-02-29`，或给 MCP `memory_read`、库函数 `selfExperience.readTimeline` 传 `from` 和 `to`。两端按记录的 `day` 计入，也可以只给一端。范围可与 `id`、`asOf`（CLI 为 `--as-of`）一起使用；`limit` 在筛选后生效。默认不返回封存计数。库的全量视图（`includeSealed: true` 和非空字符串 `reason`）在不指定 `id` 时返回 `sealedHidden`，按整个快照统计，不受日期范围和 `limit` 影响，不计回看时点之后才封存的记录。

## 限制群发言跨房间流转

宿主可以给 `conversationPrivacy.createAudience` 设置 `groupToPrivate: 'owner-only'`。要传非空 `ownerId`，否则连同一房间也不放行。群消息要离开本群时，用可信的作者信息向 `permits(source, dest, { ownerStatement: true })` 标明是主人本人的话。缺少作者信息时留在本群；同房间的槽位限制和私聊不进群的规则继续生效。默认策略为 `'all'`。

## 分词缓存

混合检索会在进程内复用相同文本的分词结果。你可以用 `THEN_LATER_TOKEN_CACHE_MAX` 调整最多保留的文本条数，默认 `20000`，设为 `0` 即关闭。改写文本或追加后记后，新内容会重新分词。退出进程即释放缓存。
