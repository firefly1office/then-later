# 可重建的旁路索引

[English](README.en.md)

适合一个常驻进程反复查同一份 JSONL。Node 20 起可用，无需装包或 SQLite。从仓库根目录跑演示，退出时会清掉临时库。

```sh
node examples/side-index/host.mjs
```

接到宿主时，给每个库一个独立、私有的缓存目录，放在记忆目录外。复用同一个实例。

```js
import { openIndex } from './examples/side-index/side-index.mjs'

const host = openIndex('./memory', './memory-cache', {
  onFallback: () => console.warn('索引不可用，查询将全扫')
})
host.add({ text: '灯塔下有只白猫', thought: 'A quiet evening' })
console.log(host.search('还记得灯塔吗？', 5))
console.log(host.search('猫'))
console.log(host.search('evening'))
```

## 哪些时候会读全库

- 首次 `sync()` 或查询会用核心 `loadAll` 读入当前可见原文。即使磁盘索引可用，这一步也要做。内存随库增长。
- `add` 先写原文，再同步。其他写入照用核心 API。每次查询前后核对经历、后记、封存、撤回等文件的身份、大小和时间戳。有变化就重新读库、整份重建。适合多读少写，同步会阻塞当前线程。
- **撤回或封存后可立即调用 `host.sync()`**。否则下次查询会自动同步。下次成功同步时，旧表会被替换，半成品也会清掉。停用的缓存要自行删除。磁盘表只存摘要、词的数字散列和可见行位置，仍可能被猜词，按私密数据保护。
- 写表先加锁，写完 `.partial` 并刷盘后改名。删掉 `postings.bin`、写到一半或校验失败，都能从原文恢复。显式同步失败会抛错。自动同步失败会通知 `onFallback`，已写入的原文不用重写。查询会改走核心全扫，核心也读不了就报错。

## 为什么能对照

索引把中文单字、相邻两字和英文整词对应的行取并集，按原顺序交给核心。不提前截断，不返回候选数。核心默认视图处理身份、撤回、封存和引用，`dropMarked` 再过滤候选，`literalRank` 负责匹配和排序。

只做当前默认视图的只读字面召回。只问一个字的（“猫”“猫呢”“还记得猫吗”）先取出那个字，再用 `minOverlap: 0`，仍要通过核心覆盖率门槛。“好吧”“走吧”这类应声、“酒吧”这类词照原话找。单字没有双字得分时按时间排。口语能跳过部分垫话，不保证同义改写也能命中。示例用到仓库内部函数，升级时请重跑测试，分词规则改变时删旧表或升版本号。

## 合成短句实测

Windows，Node 24.21.0。表中查询耗时为中位数 / 最慢一次，单位毫秒，不含打开时间。

| 条数 | 首建 | 磁盘 | 全扫 | 查索引 | 查索引峰值 RSS |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 100,000 | 1.43 秒 | 5.42 MiB | 429.25 / 618.77 | 14.55 / 32.58 | 494 MiB |
| 300,000 | 4.78 秒 | 16.25 MiB | 1,305.59 / 1,810.65 | 47.14 / 175.25 | 1,427 MiB |

同一门槛下，两库各 200 句的前五条和顺序全部相同，各有 8 句都没命中。与核心默认门槛比，各有 160 句相同。其余 40 句都是单字，核心默认返回空。已有索引时，打开两库分别用了 0.90 秒和 4.98 秒。

## 重放测量

```sh
node examples/side-index/bench.mjs generate 100000
node examples/side-index/bench.mjs build DIR
node examples/side-index/bench.mjs scan DIR
node examples/side-index/bench.mjs index DIR
node examples/side-index/bench.mjs recall DIR 0 5
node examples/side-index/bench.mjs plain DIR
node examples/side-index/bench.mjs report DIR
```

把 `DIR` 换成第一步打印的系统临时目录。另跑一轮 `generate 300000`，用新目录。三十万条实测时在 `node` 后加了 `--max-old-space-size=1664`。每条命令单独跑。`scan`、`index` 和 `plain` 每段约 38 秒后在当前句结束时停，重复原命令直到序号 199。也可在目录后加起始序号和句数。重放完自行删除这两个临时目录。

两组都用 200 句，按顺序逐句比较前五个 ID，含空结果。`scan` 在已读入的全部可见行上调用同一核心排序。`index` 计入版本检查和候选查询。两组都另计打开耗时。`recall` 另抽前五句，每次连读库一起计时。`plain` 另比核心默认门槛，只重跑宿主改了问法或门槛的题。峰值是各段进程的最大 RSS。
