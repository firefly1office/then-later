# 搜到一条，再看它依据什么

[English](en/search-evidence.md) · 中文（本页）

实验功能，默认关闭，参数和返回以后可能改，要用请锁定版本。先看一遍它做什么，不用模型，也不用联网：

```sh
node examples/search-evidence/demo.mjs
```

例子里先后有三条虚构通知：排练在杏桥集合，后来改到桐苑，最后撤销、暂未另定。程序分别站在三个时间点上问「在哪集合」，答案依次是杏桥、桐苑、暂未另定。

**只想让前后几句一起出来，不用开这个。** 同一来源、同一会话键下，给每句的 `then.state.episode` 写同一个会话名（去掉首尾空白后 1–200 字）。助手的话只作上下文，不单独算命中。入选的会话能带回多少上下文，还要看字数预算。

## 带出它引用的原文

有的记录只写「按原单第二条办理」，单看这一条不知道说的是什么。只要它存的时候用 `refs` 写明了引用哪条，就可以让搜索把被引用的原文和后记一起交回来。

下面三段分别运行。每次先在空的示例目录里准备两条记录，`allows` 只在这个独占库里放行全部。

```js
import { selfExperience as memory, searchMemory, evidencePolicy } from 'then-later'
const dir = './rehearsal'
const allows = () => true
const first = memory.addExperience(dir, { text: '第六次排练的集合地是杏桥。' })
const second = memory.addExperience(dir, { text: '松柏演出周六第六次排练的集合地改到桐苑。', refs: [first.id] })
```

```js
const result = searchMemory(dir, '松柏演出', {
  allows, limit: 2, maxChars: 2000, basisChars: 2000
})
```

`basisChars` 是另外给的字数，128 到 8000，不占 `maxChars`。`allows` 照旧由宿主决定哪些记录能看。

用 MCP 的话，启动时加 `--search-extensions true`，`memory_search` 才会多出 `basisChars` 这个参数，它和 `maxChars` 加起来不超过 64000。`compact` 档和本机 HTTP 服务没有这个参数。

只看主文里交出的记录有哪些直接引用。有引用才会多一个 `basis`，不会沿 `after` 附带的记录再找。

| 字段 | 意思 |
|---|---|
| `delivery: 'complete'` | 直接引用的原文都放下了 |
| `delivery: 'partial'` | 没放全，这时`basis` 不给原文，搜索主文仍在，免得只看到半句。`reason` 写原因：`budget` 字数不够，可以调大 `basisChars`；`anchor` 搜到的那条自己就没放全，或者是助手说的话；`unavailable` 被引用的那条现在看不到。被引用的那条后来又添过后记的，还会带 `newer: true` |
| `edges` | 谁引用了谁：`from` 引用 `to`。`newerNotes` 是引用写下以后，被引用的那条又添了几条后记 |
| `sources` | 被引用的原文。已经在正文里的只写 `inText: true`，不重复给 |

只顺着写明的引用走一步，不会因为两条内容像就连起来，也不会接着找引用的引用。**交齐了不等于这件事已经确认**，原文和后记都只是资料。

## 这件事现在算哪个

同一件事改过几次，搜索可能找到多个版本，但它不替你判断哪次算数。如果你的程序知道哪条是确认、哪条取代了哪条，可以把这些标出来，让库按时间算出现在的值。

```js
const slot = { scope: 'club', subject: '第六次排练', slot: '集合地' }
const events = [
  { ...slot, id: 'A', kind: 'confirm', source: first.id, at: first.at, value: '杏桥' },
  { ...slot, id: 'B', kind: 'confirm', source: second.id, at: second.at,
    value: '桐苑', supersedes: ['A'] }
]
const result = searchMemory(dir, '第六次排练的集合地', {
  allows, limit: 1, maxChars: 2000, asOf: second.at,
  current: { ...slot, coverage: 'complete', events, maxChars: 4000 }
})
result.current // { status: 'known', value: '桐苑', evidence: [...], sources: [...] }
```

`status` 有三种：`known` 有唯一的值；`conflict` 确认了不同的值，或同一个值同时被确认和否定，来源都列出来；`unknown` 定不下来，`reason` 写原因。

**标注要由你的程序负责，别拿模型的输出直接当标注。** 库会核对标的值在原文里有没有，核不出你标得对不对。把一句提议标成了确认，算出来的就是错的。漏了更正、或者有的记录这次看不到，`coverage` 就写 `'partial'`，库会回 `unknown`，不会硬给一个值。

标注怎么写：

- `kind` 四种：`confirm` 确认；`deny` 否定某个值；`proposal` 只是提议；`withdraw` 撤销，用 `target` 指明撤哪条，不填 `value`、`supersedes` 或 `validUntil`。撤销和取代只能指向不晚于本条的确认或否定。
- `supersedes` 写明取代了哪几条。被取代的不会自己恢复，新的后来过期、被撤销也一样；要恢复，就再写一条确认。
- `source` 是记录的 id。除撤销外，`value` 要能在标注时已写下的可检索原文里逐字找到，仅在引文出处里出现不算。
- 必须给 `asOf` 带时区的完整时间。`current` 必填 `scope`、`subject`、`slot`、`coverage`、`events` 和独立的 `maxChars`（128–8000）。判定依据里至少一条来源要完整出现在搜索主文中，只有助手的话或 `after` 里的记录不算。否则回 `unknown`。
- `at` 是什么时候知道的，可以另写 `validFrom`、`validUntil` 表示从什么时候起算、从什么时候起失效。时间都要带时区。
- 指向不存在的标注，或者几条互相取代绕成一圈，整项回 `unknown`。
- 记录带会话键时，`current` 里也写上同一个 `chatKey`；不写就只认没有会话键的记录。看不见的来源会被跳过，库不会自动把 `coverage` 改成 `partial`。

想问过去或以后某个时间点，在 `current` 里加 `validAt`（默认等于 `asOf`）。不想搜，只想算，直接用 `evidencePolicy.resolveSlot(events, { ...slot, coverage, knownAt, validAt })`，它不读文件，也不检查权限。

**只适合一个时间只有一个答案的事**，比如集合地点、负责人、日期。别拿它判断感受、偏好和每个人各自的看法。这一项只有库函数有，MCP 里没有。

## 同一句话记了好几遍

一件旧事被想起一次就写一条，写多了，搜出来前几条全是它，后来的更正反而排不上。写的时候用 `refs` 记了是从哪条想到的，就可以让 `limit` 数出处，不数条数。

```js
const result = searchMemory(dir, '周六的排练在哪', { allows, limit: 3, limitByOrigin: true })
```

- 只引用了一条的，跟那一条算同一个出处，一路跟到头，中间隔着助手说的话也算。引用两条以上的、标了 `episode` 的整段对话，各自算一个；引用对话里某一句的，按那一句算，不跟整段对话算在一起。
- 同一出处的几条 `rank` 一样，合起来占一个名次，空出来的名次让给别的出处。
- **字数够时，原来排得上的照旧都在；不保证交出全部复述。** 库分不出哪条是复述、哪条是更正，所以不替你挑掉。每个出处另带上搜得到的里头时间最晚的一条。交回的组可能比 `limit` 多，`rank` 不会超过 `limit`。
- 字数不够时，按名次一组一组地放：先放每个出处最对得上的和时间最晚的，别的重复最后放，放不下的就跳过。所以原来放得下的，这时可能放不下，`rank` 也可能跳号。
- 每组后面附的那几条，会照新的名次重新挑，可能跟不开时不一样。

帮不上的：复述时没写 `refs` 的，库不会猜；更正自己也引用了原话的，跟原话算一个出处，它是里头最对得上的或者时间最晚的，才会因此带出来；你的程序拿 `refs` 把一段会话一条接一条串起来的，整段会算成一个出处，开了没有好处。**它只改谁排得上，不判断哪条算数**，要算现在是哪个，用上面的 `current`。这一项只有库函数有，MCP 里没有。

## 还要知道的

- 不写这几个选项时，返回跟以前一样。
- 写了 `basisChars` 或 `current`，读库会更严：文件里有坏字节、后记有坏行或时间不全，就报错，不会当成材料齐全。读的时候库正好在变，会重读一次，还在变就报 `SEARCH_STORE_BUSY`。
- 迁移目录的 `memory_search` 也支持这些选项。核对 JSONL 原件后按字面搜，结果的 `vectors.reason` 为 `sqlite`。
