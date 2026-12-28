# then-later-learning

**搜到两条差不多的旧事，先给哪一条？它看对方后来真的选了哪条，慢慢学。**

[English](README.en.md)

这是[记忆库](../../README.md)旁边的一个实验包，单独安装、单独许可。装了记忆库不会带上它。

> **先说清楚三件事**
>
> - 它只调先后。不改记忆，不生成文字，不训练模型。
> - 换到真实使用里能不能找得更准，还没有证据。所以默认只旁观，先后一点不动。
> - 它要知道后来真的落在了哪条上：对方没看你给的东西，**自己**接着做了哪件、选了哪个，或者引用了哪句。只有聊天的话，它会一直什么都学不到。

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

```sh
npm install then-later https://github.com/firefly1office/then-later/releases/download/learning-v0.1.0/then-later-learning-0.1.0.tgz
```

Node.js 20 就能用；存成 SQLite 文件要 22.13 或更新。它自己没有第三方依赖，不联网，不调用模型。

```js
import { searchMemory, selfExperience } from 'then-later'
import { createLearner } from 'then-later-learning'
import { folderStamp } from 'then-later-learning/node'

const dir = './data' // 你的记忆目录
selfExperience.addExperience(dir, { text: '纸灯的底面收好了' })
selfExperience.addExperience(dir, { text: '纸灯的侧面还空着', unfinished: '补上那一笔' })

const learner = createLearner({
  owner: { account: 'my-bot', chatKey: 'app:violet', person: 'violet' },
  read: () => selfExperience.loadAll(dir),
  stamp: () => folderStamp(dir) // 记忆没动过就不重读
})

// 一、搜到几条，先递给它，再放进角色的提示词
const question = '接着做纸灯'
const found = searchMemory(dir, question, { allows: () => true, limit: 5 }).items // 有别的对话时，allows 要写清哪些能看
  .sort((a, b) => a.rank - b.rank)
  .map((x) => ({ id: x.records[0].id, score: x.score, text: x.records[0].fields.map((f) => f.text).join('\n') }))
const asked = learner.ask({ question, goal: 'resume', items: found })
console.log(asked.changed, asked.reason, asked.items.map((x) => x.text)) // 照这个先后放进提示词

// 二、后来对方自己接着做了哪一件，报给它
const seen = learner.result({ forId: asked.id, target: found[0].id })

// 三、报错了就撤回来，还可以重报（引用的只能撤）
if (seen.id) learner.takeBack(seen.id)
```

`owner` 说的是这本账归谁：`account` 是收消息的账号，`chatKey` 是哪一段对话，`person` 是对方的编号。一个账号演几个角色时再加 `role`。换一样就是另一本账，各学各的。这些编号都用字符串。一个目录开好几本账时，`read` 共用一份 `loadAll` 的结果，省内存。

账默认只在内存里，一重开就没了。要隔一阵再看、要换 `mode`，先[存成文件](#存了什么)。

先让它旁观着，隔一阵看 `learner.report().goals`：`tried` 是它会换掉第一条、后来也知道结果的次数，`gain` 是其中换对了的，`harm` 是本来对、换错了的。每种问法只数最近六十次有结果的。看着合适，再加上 `mode: 'recommend'`。

| `goal` | 问的是 | 结果怎么来 |
|---|---|---|
| `resume` | 接着做哪一件 | 对方自己接着做了，用 `result()` 报 |
| `select`（默认） | 要哪一个 | 对方自己选了，用 `result()` 报 |
| `quote` | 下一次会引用哪句 | 把收到的消息都递给 `quoted()`，它自己认 |

**给对方看过的，要说一声。** 角色把某一条说出来了，或者你把它摆在了界面上，就调 `learner.showed({ forId: asked.id })`。看过再选的，说不清是自己想选还是被你带的，这一问就不算数。

`quote` 要多接一样，得告诉它每条经历来自哪条消息：

```js
createLearner({ owner, read, stamp, messageId: (e) => messageOf(e.id) }) // messageOf 是你自己的对照表
learner.quoted({ account, chatKey, senderId, mid, replyMid, ts, self: false })
```

`mid` 是这条消息的编号，`replyMid` 是它引用的那条，`ts` 用毫秒，`self` 要明说不是角色自己发的。每来一句话都可以问一次，**先递 `quoted()`，再 `ask()`**，倒过来就认不出了：引用只算答最近那一问，默认等十分钟。引用了不等于觉得对：引用一条来纠正它，在这里长得一样。

## 它守着什么

- **先问，再报结果。** 一问只收一次，默认等一天。早知道结果才来问，它看不出来，要你自己守着。
- **学到的要比搜索自己排得好，才动。** 照学到的去重排最近这些次，至少得多对三次。只看最近二十次，人改了习惯，它过十来次会跟上。
- **只学三样**：是不是还没弄完、写得早还是晚、有没有带原话。两样总是一起出现、分不清是哪样起作用时，都不学。一次最多比前五十条；有一条没给分数，就全用它自己算的字面分。
- **同一句问话、同一条旧事，只算最近一次。**
- **问明白了的，不去动它。** 问「纸灯的底面」，就不会拿木刻的底面顶上来：问句里第一条碰上的词，别的那条也得都碰上，分数还要过第一条的一半，才可能提到前面。英文的 the、is、did、what 这类词不算；a 也不算，所以问 plan A，还是可能换成 plan B。
- **原件没了，学到的跟着停。** 一条旧事封存、擦掉或改动了，靠它学到的也跟着停；解封就恢复。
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
同样的偏好，搜索越来越准（有过 20 次结果以后）
  本来就对的％　    34    41    49    59    69    77
  平均　　　　　 +20.6 +15.7 +10.5  +4.6  +1.8  +0.4
```

真有偏好的人（比如总爱接着做没弄完的），它学得到。没有偏好的人，它有时会碰巧学歪，平均少对不到一个点。改了习惯的头几次最糟，要十来次才转过来。前三组都是好几种人配上五种搜索的脾气，「最差的一种」是里头最糟的那一种。

**搜索越准，它越帮不上。** 前三组里，搜索的第一条本来只有三四成是对的，所以显得好处大。最后一组能看出来：本来就对七成时，只多对两个点。旧事写得长、各说各的，好处也会小下去。

编出来的人不是真人。真用起来怎样，还不知道。

## 存了什么

默认放在内存里，关掉就没有。要留到下次：

```js
import { sqliteStore } from 'then-later-learning/node'

const store = sqliteStore('./learning.db') // 用完调 store.close()
const learner = createLearner({ owner, read, stamp, store })
```

文件里有经历的编号、写于什么时候的先后、搜索分数、碰上了问句里第几个词、是不是把第一条碰上的都碰上了、三样特征、选了哪条和时间。问句、账号、消息号和每条经历的内容只留指纹，没有原文。请跟记忆库一样保管。几个进程可以同时用一个文件；一个在写，别的就等一等，每次最多五秒。还等不到，`ask()` 原样交回，别的几个会抛。太旧的会自己清掉，文件不会越写越大：有结果的每种问法留六十问，还在等的留一百问。

`learner.forget(id)` 会忘掉一条经历或一问，连着靠它得来的一起删掉，以后也不再拿它学，收不回来。太旧、已经清掉的结果除外：它当初影响过哪一问，已经查不到了。记忆库里的原件它不碰。反过来，记忆库里擦掉一条，这边只是停用；要把这边的痕迹也删掉，再调一次 `forget()`。它只管自己这一本账，开了几本就要叫几次；忘掉以后，还留着那个编号的指纹，好认出它、不再学。

## 别拿它做什么

它记的是「这一问落在哪条上」，不是「这个人喜欢什么」。别拿它推断心情、给人画像、决定该怎么劝一个人。学到的东西只对它自己那本账有效。

## 从哪来

主意来自十三轮离线试验，代码是照着重写的。每一轮做了什么、哪些没成，写在[那份记录](../../docs/reports/learning-zh.md)里。想先看这件事为什么难，读[音乐会没有开，乐谱却改了](../../docs/continuity-zh.md)。

每个返回值是什么意思，写在[类型声明](index.d.ts)里。

## 许可

本包采用 [AGPL-3.0-only](LICENSE)，跟仓库里 MIT 授权的记忆核心分开，源码在 [`packages/learning`](https://github.com/firefly1office/then-later/tree/main/packages/learning)。自己用、在公司里部署都可以。把它或改过的版本发给别人，要按许可证给出源码；改过以后架成网络服务，也要让用的人拿得到源码。

0.1.x 的接口可能还会改，改了什么写在[变更记录](CHANGELOG.md)里。
