# then-later-learning

**搜到两条差不多的旧事，先给哪一条？它看对方后来真的选了哪条，慢慢学。**

[English](README.en.md)

这是[记忆库](https://github.com/firefly1office/then-later/blob/main/README.md)旁边的一个实验包，单独安装、单独许可。装了记忆库不会带上它。

> **先说清楚三件事**
>
> - 它只调先后。不改记忆，不生成文字，不训练模型。
> - 换到真实使用里能不能找得更准，还没有证据。所以默认只旁观，先后一点不动。
> - 它要知道后来真的落在了哪条上：对方没看你给的东西，**自己**接着做了哪件、选了哪个，或者引用了哪句。只有聊天正文，没有这些结果，它就学不到。

## 看一眼

仓库里直接跑，不用装东西：

```sh
node packages/learning/examples/quickstart.mjs
```

```text
纸灯：搜索把「纸灯的底面收好了」排在前面，对方自己接着做了「纸灯的侧面还空着」
木刻：搜索把「木刻的底面收好了」排在前面，对方自己接着做了「木刻的侧面还空着」
布旗：搜索把「布旗的底面收好了」排在前面，对方自己接着做了「布旗的侧面还空着」
陶杯：这回「陶杯的侧面还空着」到了前面，凭的是上面 3 次
撤回第二次以后：又是「陶杯的底面收好了」在前。只剩两次，不够算数
```

不想敲命令，就下载仓库，双击 `packages/learning/examples/playground.html`，自己选几次看它怎么变。

## 接进去

0.1.1 上架 npm 后可用 `npm install then-later then-later-learning@0.1.1`。用 GitHub 发行包时运行下面这条。

```sh
npm install then-later https://github.com/firefly1office/then-later/releases/download/learning-v0.1.1/then-later-learning-0.1.1.tgz
```

Node.js 20 就能用；存成 SQLite 文件要 22.13 或更新。它自己没有第三方依赖，不联网，不调用模型。

```js
import { searchMemory, selfExperience } from 'then-later'
import { createLearner } from 'then-later-learning'
import { folderStamp } from 'then-later-learning/node'

const dir = './data' // 你的记忆目录
selfExperience.addExperience(dir, { text: '纸灯的底面收好了' })
const side = selfExperience.addExperience(dir, { text: '纸灯的侧面还空着', unfinished: '补上那一笔' })

const learner = createLearner({
  owner: { account: 'my-bot', chatKey: 'app:demo', person: 'user-1' },
  read: () => selfExperience.loadAll(dir),
  stamp: () => folderStamp(dir) // 只比顶层文件名、大小和修改时间。可能漏掉变化时省去 stamp
})

// 一、搜到几条，先递给它，再放进角色的提示词
const question = '接着做纸灯'
const found = searchMemory(dir, question, { allows: () => true, limit: 5 }).items // 有别的对话时，allows 要写清哪些能看
  .sort((a, b) => a.rank - b.rank)
  .map((x) => ({ id: x.records[0].id, score: x.score, text: x.records[0].fields.map((f) => f.text).join('\n') }))
const asked = learner.ask({ question, goal: 'resume', items: found })
// 只用返回的条目。没核对可见性时先不递。
if (asked.id || asked.reason === 'not-visible') console.log(asked.items.map((x) => x.text))

// 二、后来对方自己接着做了哪一件，报给它
// 这里假设对方接着做的是侧面那条。实际接入时报对方真选中的编号。
const seen = asked.id && learner.result({ forId: asked.id, target: side.id })

// 三、报错了就撤回来，还可以重报（引用的只能撤）
if (seen?.id) learner.takeBack(seen.id)
```

`not-visible` 时，`asked.items` 只留重读时还看得见、没被忘掉的条目，可能一条也不剩。`changed` 为 `false` 只表示没调顺序，别换回 `found`。

至少要有两条候选，所有候选都得可见、编号互不重复。第一条和至少一条其他候选得能跟问句对上，才会记下这一问。`asked.id` 为 `null` 时不用报结果。

`owner` 说的是这本账归谁：`account` 是收消息的账号，`chatKey` 是哪一段对话，`person` 是对方的编号。一个账号演几个角色时再加 `role`。换一样就是另一本账，各学各的。这些编号都用字符串。一个目录开好几本账时，`read` 共用一份 `loadAll` 的结果，省内存。

账默认只在内存里，一重开就没了。要隔一阵再看、要换 `mode`，先[存成文件](#存了什么)。

先让它旁观着，隔一阵看 `learner.report().goals`：`tried` 是它会换掉第一条、后来也知道结果的次数，`gain` 是其中换对了的，`harm` 是本来对、换错了的。每种问法按提问顺序看最近六十问报过结果的。撤回也占名额，只有仍可见且有结果的才计分。看着合适，再加上 `mode: 'recommend'`。

| `goal` | 问的是 | 结果怎么来 |
|---|---|---|
| `resume` | 接着做哪一件 | 对方自己接着做了，用 `result()` 报 |
| `select`（默认） | 要哪一个 | 对方自己选了，用 `result()` 报 |
| `quote` | 下一次会引用哪句 | 把收到的消息都递给 `quoted()`，它自己认 |

**给对方看过的，要说一声。** 角色把某一条说出来了，或者你把它摆在了界面上，就在报结果前调 `learner.showed({ forId: asked.id })`。已报过的要用收据撤回。看过再选的，说不清是自己想选还是被你带的，这一问就不算数。

`quote` 需要用 `messageId` 查到每条经历来自哪条消息。同一条消息对应多条候选时，这次引用不算。建好 `quotes` 后，每条消息都用同一个实例。下面用经历编号代替消息号，时钟固定在第 1000 毫秒。

```js
import { createLearner } from 'then-later-learning'
const read = () => ['m1', 'm2'].map((id) => ({ id, at: '2026-01-01', then: { text: '纸灯' } }))
// messageId 换成你自己的对照表。now 只是为了例子写死的，平时不用传
const quotes = createLearner({ owner: { account: '1', chatKey: '2', person: '3' }, read, messageId: (e) => e.id, now: () => 1000 })
quotes.ask({ question: '纸灯', goal: 'quote', items: read() })
// 下一条消息来了，先递给 quoted()，再拿它去 ask()
quotes.quoted({ account: '1', chatKey: '2', senderId: '3', mid: 'm3', replyMid: 'm2', ts: 1001, self: false })
```

`account`、`chatKey`、`senderId` 要分别对应 `owner` 的 `account`、`chatKey`、`person`。`mid` 是这条消息的编号，`replyMid` 是它引用的那条，两个编号要非零且不同，`ts` 用整数毫秒，须晚于提问时间，`self` 要明说不是角色自己发的。每来一句话都可以问一次，**先递 `quoted()`，再 `ask()`**，倒过来就认不出了：引用只算答最近记下的那一问，默认等十分钟。没记下的那次不顶掉前一问。引用了不等于觉得对：引用一条来纠正它，在这里长得一样。

## 它守着什么

- **先问，再报结果。** 一问只收一次，默认等一天。普通结果用收到时的本机时间，时钟倒退也可能收下。后来同类已有六十问报过结果，再补报会返回 `too-late`。按时报过又撤回的，只要还在账里就能重报，引用除外。早知道结果才来问，它看不出来，要你自己守着。
- **学到的要比搜索自己排得好，才动。** 照学到的去重排最近这些次，至少得多对三次。最多看最近二十次有效结果。习惯变了以后，多久能跟上没有保证。
- **只学三样**：是不是还没弄完、写得早还是晚、有没有带原话。两样总是一起出现、分不清是哪样起作用时，都不学。先检查所有编号和可见性，最多比前五十条。这里有缺分、负分或非有限分，就统一改用字面分。零分、时间读不出或没碰上关键词的条目不参与比较。
- **同一句问话、同一条旧事，只算最近一次。**
- **问明白了的，不去动它。** 问「纸灯的底面」，就不会拿木刻的底面顶上来：问句里第一条碰上的词，别的那条也得都碰上，分数还要达到第一条的一半，才可能提到前面。英文的 the、is、did、what 这类词不算；a 也不算，所以问 plan A，还是可能换成 plan B。正文和想法拼起来只看前 4096 个字（UTF-16 码元），另看未完事项和引文，再往后的词它看不到。
- **原件没了，学到的跟着停。** `read()` 只应返回当前可见的经历。重读时，经历不见了，或写入时间、正文、想法、未完事项、引文正文变了，靠它学到的就停用。仅追加后记、只改完成状态（`unfinishedState`）不会停用。原记录恢复可见且账还在，就能再用。标着 `duplicateOf` 的副本略过；没标、又有两条经历用着同一个编号的，只把这个编号当作看不见，别的照常。
- **出错不挡路。** `ask()` 不抛错，读不到、算不了，就把你递进来的原样交回，`code` 里写着为什么。别的几个在账读不了、存不了时会抛，要自己接住。

## 拿编出来的人试过

```sh
node packages/learning/eval/simulate.mjs
```

```text
第一条放对的，比搜索自己排的多几个百分点

真有偏好的人
  有过几次结果　     3     5     8    12    20    40
  平均　　　　　  +1.2  +5.4 +11.0 +15.2 +19.0 +19.2
  最差的一种　　  -0.3  -0.6  -0.6  -1.0  -0.5  -0.5
没有偏好的人
  有过几次结果　     3     5     8    12    20    40
  平均　　　　　   0.0  -0.2  -0.2  -0.3  -0.3  -0.4
  最差的一种　　  -0.4  -0.8  -1.0  -1.2  -1.2  -1.0
原来偏没弄完的，第 30 次以后改成偏收好的
  有过几次结果　    30    35    40    45    50
  平均　　　　　 -19.9 -12.3  -1.1  +7.8 +17.7
  最差的一种　　 -42.2 -31.3  -6.2  -1.1  -0.1
同样的偏好，越来越听搜索排的先后（有过 20 次结果以后）
  本来就对的％　    34    41    49    59    69    77
  平均　　　　　 +20.6 +15.7 +10.5  +4.6  +1.8  +0.4
```

这组模拟里，有偏好的一组平均有提升，个别组合会变差。没有偏好的人，它有时会碰巧学歪，平均少对不到一个点。模拟里换了偏好后，十次时平均还少对 1.1 个百分点，十五次时多对 7.8 个百分点。前两组各有几种人，第三组只模拟一种转变，都配了五种搜索。「最差的一种」取各组最低值。

**搜索的头一条本来就多半对的时候，它帮不上多少。** 前三组里，搜索的第一条本来只有三四成是对的，所以显得好处大。最后一组里搜索没换，换的是那个人有多听它排的先后：头一条对到七成时，只多对两个点。真换一个更准的搜索会怎样，没试过。旧事写得长、各说各的，好处也会小下去。

编出来的人不是真人。真用起来怎样，还不知道。

## 存了什么

默认放在内存里，关掉就没有。要留到下次：

```js
import { createLearner } from 'then-later-learning'
import { sqliteStore } from 'then-later-learning/node'

const store = sqliteStore('./learning.db')
const learner = createLearner({ owner: { account: '1', chatKey: '2', person: '3' }, read: () => [], store }) // 这里用空列表，接入时换成可见经历
console.log(learner.report().goals)
store.close()
```

**恢复旧账本**时，另存和覆盖都会回到备份当天，不合并后来的改动。后来撤回的结果可能重新计数，忘掉的条目也可能回来。用这份账前，再用原收据调 `takeBack()`，要忘掉的再调 `forget()`。

文件里有经历的编号、写于什么时候的先后、归一化分数、匹配到的关键词位置（最多四十个）、是不是把第一条碰上的都碰上了、三样特征、选了哪条和时间。问句、账号、消息号和每条经历的内容只留指纹，没有原文。请跟记忆库一样保管。多个进程可共用一个文件。SQLite 的 `busy_timeout` 设为 5000 毫秒，一次调用可能更久。锁冲突导致读写失败时，`ask()` 原样交回，其他读写会抛错。每种问法按提问顺序最多留六十问报过结果的（含撤回）、一百问未报还在等的（含超时）。另留最多二十问其他记录。反复重报会累积收据，忘掉经历会留下指纹，文件仍可能变大。

`learner.forget(id)` 传提问编号只删那一问，同一句仍可再问。传经历编号会删掉比较过它的提问，保留编号指纹，不再学这条经历。两种操作都会清掉其他问题里直接依赖这些结果的推荐和依据，保留它们各自的选择。删除只对当前账本生效。太旧、已经清掉的结果除外：它当初影响过哪一问，已经查不到了。记忆库里的原件它不碰。反过来，记忆库里擦掉一条，这边只是停用；要把这边的痕迹也删掉，再调一次 `forget()`。它只管自己这一本账，开了几本就要叫几次。

## 别拿它做什么

它记的是「这一问落在哪条上」，不是「这个人喜欢什么」。别拿它推断心情、给人画像、决定该怎么劝一个人。学到的东西只对它自己那本账有效。

## 从哪来

主意来自十三轮离线试验，代码是照着重写的。每一轮做了什么、哪些没成，写在[那份记录](https://github.com/firefly1office/then-later/blob/main/docs/reports/learning-zh.md)里。想先看这件事为什么难，读[音乐会没有开，乐谱却改了](https://github.com/firefly1office/then-later/blob/main/docs/continuity-zh.md)。

每个返回值是什么意思，写在[类型声明](index.d.ts)里。

## 许可

本包采用 [AGPL-3.0-only](LICENSE)，跟仓库里 MIT 授权的记忆核心分开，源码在 [`packages/learning`](https://github.com/firefly1office/then-later/tree/main/packages/learning)。自己用、在公司里部署都可以。把它或改过的版本发给别人，要按许可证给出源码；改过以后架成网络服务，也要让用的人拿得到源码。

0.1.x 的接口可能还会改，改了什么写在[变更记录](CHANGELOG.md)里。
