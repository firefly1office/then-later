# 存储后端：JSONL 与 SQLite

中文 · [English](en/storage-backend.md)

记忆默认存在一组 JSONL 文件里（`file` 后端）。迁移会在同一目录下另建一份 `memory.sqlite`（`sqlite` 后端）。两边的记录格式和事件合并规则相同。

## 什么时候用

- 一般的陪伴应用：用默认的 `file` 就够了，可读、可手工修复、没有额外依赖。
- 需要在库内用事务，或通过底层 `byId` 按主键取记录时，可以考虑 `sqlite`。
- 关心速度，先用自己的数据规模和实际调用方式测一遍。[0.23.0 开发时的报告](reports/storage-backend-zh.md)把两万条记录放进一个 SQLite 事务。今天逐次调用 `addExperience` 双写时，每次都先写 JSONL，再写库，旧的批量耗时无法预测单次耗时。

默认不用 sqlite。不迁移、不传 `backend`，行为就是原来的 file。

## 两个后端

| 后端 | 文件 | 依赖 | 适合 |
| --- | --- | --- | --- |
| `file` | `self-experience.jsonl` + 六个事件 JSONL | 无 | 默认；可读、手工修复 |
| `sqlite` | `memory.sqlite` | Node 内置 `node:sqlite`（需要 Node 22.5 以上，22.13 起默认可用），不装第三方包 | 库内事务、按主键取记录 |

`memory.sqlite` 里有三张表：

| 表 | 列 | 说明 |
| --- | --- | --- |
| `records` | `id` 主键、`day`（索引）、`at`、`json` | 经历，一条一行；`json` 是 JSONL 记录重新序列化后的内容 |
| `events` | `seq` 自增主键、`kind`、`exp_id`、`at`、`json`；索引 `(kind, exp_id)` | 六类事件，`seq` 是追加顺序；`json` 是事件重新序列化后的内容，形状不变 |
| `sources` | `file` 主键、`size`、`version`、`migrated_at` | 每个源 JSONL 的完整版本键，读库时拿来判断过没过期；只有字节数的旧记录按过期处理 |

`kind` 与原文件一一对应：

| kind | 原文件 | `exp_id` 存的是 |
| --- | --- | --- |
| `later` | `later-events.jsonl` | 经历 id |
| `seal` | `seal-events.jsonl` | 经历 id |
| `recall` | `recall-events.jsonl` | 经历 id |
| `unfinished` | `unfinished-events.jsonl` | 经历 id |
| `link` | `link-events.jsonl` | `from` 那条经历的 id |
| `chapter` | `chapter-events.jsonl` | 章节 id（不是经历 id） |

`unsaid-events.jsonl`（抽屉）不在 sqlite 里。每个文件丢了会怎样、要不要备份，见[数据目录里的文件](storage-files-zh.md)。

## 迁移到 SQLite

**迁移后默认仍只写 JSONL。** 只要往经历或上面六类事件文件里追加一行，SQLite 副本就会过期，按 `sqlite` 读会报 `STORAGE_STALE`。要两边都写，请在支持双写的接口上每次指定 `{ backend: 'sqlite' }`。调用前先核对所有写入入口，有些操作只写文件。

```bash
node tools/migrate-storage.mjs <memory-dir>               # 演练：读、检查、报数，不写盘
node tools/migrate-storage.mjs <memory-dir> --write       # 建 memory.sqlite（记录 + 六类事件）
node tools/migrate-storage.mjs <memory-dir> --verify-only # 已有的库和源文件逐条对拍
```

迁移是叠加，不是替换：

1. 源文件一个字节都不改。
2. 记录与六类事件在同一个事务里写。
3. 写完重新打开库，用 `loadAll` 同一条读路径读回来，条数、顺序和每行 `JSON.stringify` 的结果都相同才算成功，不比较原文件的排版空白。
4. 任何一步失败（包括对拍不一致）都会尝试清理半成品（连同 `-wal`、`-shm`），删不掉的文件会列在报错里。库先建在临时文件 `.memory.sqlite.migrating-<随机后缀>` 上，提交、关库之后才改名成 `memory.sqlite`。改名前中断可能留下临时文件，不挡下一次迁移（下次运行会提示可以删）。改名后中断可能留下还没核对完的 `memory.sqlite`，先用 `--verify-only` 核对。
5. 目标已存在时拒绝覆盖；要重来请先停写、关连接，连同 `-wal`、`-shm` 一起移走。
6. 下面几类数据会被拒绝，并说明是哪一类，修好再来：经历或事件文件有坏行或不合格行；没有 id 的旧格式记录（0.10 之前写的）；重复 id；读的过程中源文件变了。

**回滚**：刚迁移完、还没有只写进库的数据时，关闭连接后删掉 `memory.sqlite`（及 `-wal`、`-shm`）。源文件没动，file 后端照常。

退出码：`0` 成功；`1` 失败（含对拍不一致）；`2` 用法错或前提不满足；`3` 目标已存在。

## 读：`backend` 选项

```js
import { loadAll, recall } from 'then-later/self-experience'

loadAll(dir)                          // 默认 file
loadAll(dir, { backend: 'sqlite' })   // 读 memory.sqlite
recall(dir, '海边', { backend: 'sqlite', limit: 3 })
```

两个后端走同一套合并逻辑（后记、封存与 as-of、想起次数、出处与反向引用、联想、章节），同一份数据上读出来的结果逐条相等。API 仍是同步的，宿主不用改。只 import 模块不会碰 `node:sqlite`，Node 20 照常能加载。

读 sqlite 时出问题一律**抛错**，不当成空，也不悄悄退回 file：

| 情况 | `error.code` |
| --- | --- |
| 拿不到 `node:sqlite` | `SQLITE_UNAVAILABLE` |
| 没有 `memory.sqlite`，但七个源 JSONL 文件中至少有一个非空 | `STORAGE_NOT_MIGRATED` |
| 库里表不全（只有 `records` 表的老库） | `STORAGE_INCOMPLETE` |
| 迁移之后源 JSONL 又被写过、换过，或旧 `sources` 只有字节数 | `STORAGE_STALE` |
| 库本身读不出来 | `STORAGE_UNREADABLE` |
| 封存事件有坏行（和 file 一样） | `SEAL_EVENTS_CORRUPT` |

`node:sqlite` 可用、目录里没有库且七个源文件都不存在或为空时，如实返回空数组。读路径不会顺手建库。sqlite 的新鲜度核对、读记录、读事件在同一个只读事务里完成。

默认读取 JSONL 时，若目录里有 SQLite，核对封存历史会短暂等待数据库解锁。核对期间如果库或封存日志有变化，会从头重试。若数据库仍然忙，或者库、封存日志一直在变，就抛 `STORE_BUSY`，请稍后重试。核对失败时不返回正文。

When the JSONL reader checks seal history against SQLite, it waits briefly for a busy database and retries if the database or seal log changes. A persistent lock or repeated changes to either file cause `STORE_BUSY`. Try again later. Failed checks return no text.

### 默认展示的一致读

`loadAll`、事件、事实、召回、醒来、书、分层视图等默认展示读取，在读前、读后核 `self-experience.jsonl`、`tombstones.jsonl`、`seal-events.jsonl` 的完整版本键。变化就整次重算一次，再变抛 `MEMORY_CHANGED`。经历文件同一个 ino 真正变长算追加，不算变化；同长度原地改写、换文件、变短，以及墓碑或封存日志变化，都要重算或报错。

想起事件在核验通过后才提交，重试不会重复记。`active-memory` 的轮次状态也一样；模型请求这类有副作用的计算不自动重试，发现变化就放弃本次提交。分页交出页面前会复核；`iterate` 每次 `next()` 前复核，file 和 sqlite 都一样。

版本键是 bigint stat 的 `dev:ino:size:mtimeNs:ctimeNs`，文件不存在是 `missing`。分页索引、想起计数和 sqlite 的 `sources` 共用这一套；缓存交给调用方的是复制件。

## 写：`backend` 选项

下面四个写动作也认 `backend`：

```js
addExperience(dir, { text: '海边' }, { backend: 'sqlite' })   // 同一行先写 JSONL，再写库
reviseExperience(dir, { id, thought }, { backend: 'sqlite' })
markRecalled(dir, id, { backend: 'sqlite', query: '码头' })
recall(dir, '码头', { backend: 'sqlite', mark: true })                          // sqlite 下也可以 mark
setSealed(dir, { id, sealed: true }, { backend: 'sqlite' })
```

- **JSONL 为准。** 先写 JSONL，再写库。库写失败时 JSONL 已经生效，回 `{ ok: true, storeStale: true }`（新增经历的回执是在原行上带 `storeStale: true`）；库按过期处理，重新迁移前拒绝 sqlite 读取。
- **`dualWrite: false` 已删除。** 写入口和 `recall` 一收到这个选项就抛 `DUAL_WRITE_REMOVED`，一个字节都不写。
- **库内写入是一个事务。** 记录、事件和 `sources` 刷新一起提交；这不回滚已经写成的 JSONL。
- **先对账再写。** 库没迁移、表不全、JSONL 迁移后又变过，都直接拒绝（`STORAGE_NOT_MIGRATED`、`STORAGE_INCOMPLETE`、`STORAGE_STALE`），JSONL 也不写。
- **重复封存或解封**返回 `noop: true`。只有旧的行内封存标记时，再封存会补一条事件。
- `markRecalled` 遇到不存在或已封存的经历会抛 `EXPERIENCE_NOT_FOUND`。召回和记想起之间可能发生封存，宿主要处理这个错误。返回 `false` 表示没记上。单独调用 `markRecalled` 遇到 `LOCK_TIMEOUT` 或 `STORE_BUSY` 可稍后重试。带 `mark: true` 的 `recall` 在记想起时等不到锁，仍返回召回结果，次数不增加。
- **库被别的写者锁住时**，`BEGIN IMMEDIATE` 最多尝试 3 次（含首次），每次最多等 5 秒（`busy_timeout`），仍然锁不上就报 `STORE_BUSY`。

### 迁移后继续搜索

默认读取、`searchMemory` 和完整档的 `memory_search` 都以 JSONL 原件为准。程序按编号和条数核对经历。事件分日志按主体编号和发生时刻逐笔核对，联想核对两端。同一时刻同一主体的重复事件按条数核对。早先写在经历行里的后记跟后记日志合在一起数，用工具搬过去的不算少，搬完又丢了的会报出来。原件改过字或换过顺序仍可读。已撤回的经历及一同删除的关联事件不算缺失。封存日志仍须逐行延续，不能丢掉旧编号和行内标记上的封存保护。显式 SQLite 读取仍核查新鲜度，重签仍须逐行相同。

库里多出原件没有的记录或事件时会拒读并提示缺少的条数。可能漏拷了文件，或原件被截断。先另存整个目录，找齐原件再读。确认放弃多出的行后，停写并把 `memory.sqlite` 和同目录下的 `memory.sqlite-wal`、`memory.sqlite-shm` 一起移到别处，才按剩下的文件继续。坏行或封存历史分叉仍须单独排查。

迁移目录只按字面搜索，跳过向量调用和补算。结果里 `vectors` 为 `{ used: false, reason: 'sqlite' }`，`storage.backend` 为 `file`。`storage.relation` 为 `equal` 表示逐行相同，`store-prefix` 表示原件只在末尾追加，`differs` 表示内容或顺序等有差异，仍可按原件读。文件变动后首次核对可能读取全部内容。

### 封存历史核对与修复工具

目录里有 `memory.sqlite` 时，file 后端的默认展示读取也会先核两边的封存历史。库必须和 JSONL 相同，或只是 JSONL 的一段前缀；库里多出 JSONL 没有的封存，或顺序分叉，抛 `STORAGE_SEAL_DIVERGED`。没有 `node:sqlite`、核不了时抛 `STORAGE_SEAL_UNVERIFIABLE`，不会把唯一可能留着封存证据的库当成无关文件。

```bash
node tools/check-seal-storage.mjs <memory-dir>                 # 只核对，不写
node tools/repair-seal-events.mjs <memory-dir>                 # 演练：报可补几行
node tools/repair-seal-events.mjs <memory-dir> --write         # 先备份，再补连续尾巴
then-later resign-storage <memory-dir>                       # 演练：逐行核对
then-later resign-storage <memory-dir> --write               # 先留一份库副本，再无损重签 sources；成功后尝试删掉副本
```

`resign-storage` 装了 npm 包就有（0.46.0 和更早的没有），在仓库里也可以跑 `node tools/resign-storage.mjs <记忆目录> [--write]`。它只签你在用的记忆目录，指到备份包会停下，什么都不动。另外两个脚本不在 npm 包里，从同版本的仓库根目录跑，记忆目录写绝对路径。

`check-seal-storage` 在没有 SQLite 库时也检查封存日志。目录不存在或不是目录时退出 2，坏行、分叉、库有额外封存或核对失败时退出 1。

补写只接受「JSONL 是库的完整前缀，只缺连续尾巴」。中间缺行或顺序不同会拒绝，必须重建或人工裁决，不按时间猜顺序。重签只改 `sources`：记录和六类事件必须逐行、按顺序完全一致；复制目录或恢复备份后文件身份变了，可以用它，不必重迁。副本是记忆目录里的 `.memory.sqlite.resign-backup-*`，里面有完整正文：重签成功、新库核过读得通就尝试删除。重签失败若留了副本，报错会写明文件名。删除失败时，成功回执的 `backup` 和 `note` 会给出路径和原因。0.45.1 和更早的版本不删，见[数据目录里的文件](storage-files-zh.md#记录)。

低层 `openBackend({ kind: 'sqlite', dir })` 的原始追加会在同一个事务里作废 `sources`，所以默认 sqlite 读取立刻报 `STORAGE_STALE`，直到重新迁移。

### 进程中途被杀

JSONL 追加成功后、数据库事务提交前被杀，留下的是「JSONL 多一行、库没这一行、`sources` 没刷新」。之后读库会报 `STORAGE_STALE`；关闭连接，移走 `memory.sqlite` 及其 `-wal`、`-shm` 后重新迁移即可，file 后端一直读得到那一行。

### 哪些操作会让 SQLite 副本过期

下列操作只要实际改动了七个源文件之一，按文件读能看到改动，按 SQLite 读就会报 `STORAGE_STALE`。

- 命令行、MCP、本机 HTTP 服务记经历、追加后记、封存或解封。写入成功只表明文件已更新。
- 直接向六种事件日志追加，包括 `setUnfinishedState`（结案）、`linkExperiences`（联想）和章节事件。
- `selfSettings.save` 和命令行 `settings set` 保存设置后，还会尝试把这次改动记成一条经历。若返回 `experienceNotWritten`，设置已保存，经历没写成。
- `surface().confirm()` 确认递过一条拿得准的经历时，会把想起次数记进 `recall-events.jsonl`。仅调用 `surface()` 取出内容不会记次数。

只改抽屉或提示词文件不会让库过期。需要经常走上面这些入口，可以继续用 `file`。要恢复 SQLite 读取，先核对两边的内容。若有差异，请先[保留并核对副本](storage-files-zh.md#重签被拒绝时)，确认 JSONL 完整后再重新迁移。

## 后端对象（低层 API）

如果你要直接操作后端，用 `openBackend`：

```js
import { openBackend } from 'then-later/storage/backend'
const db = await openBackend({ kind: 'sqlite', dir: memoryDir })
await db.append(record)
const rows = await db.all()
await db.close()
```

`node:sqlite` 拿不到时，`openBackend` 就报 `SQLITE_UNAVAILABLE`，不静默降级。需要降级就显式写：

```js
let db
try { db = await openBackend({ kind: 'sqlite', dir }) }
catch (error) {
  if (error.code !== 'SQLITE_UNAVAILABLE') throw error
  db = await openBackend({ kind: 'file', dir })
}
```

| 方法 | 说明 |
| --- | --- |
| `append(record)` | 追加一条。sqlite 遇到重复 id 抛错（id 永不复用） |
| `appendEvent(kind, row, { mustExist })` | 追加一条事件，原样存这一行。`mustExist` 会先确认指向的经历都在（联想两头都查，章节不查）；sqlite 里查和写在同一个事务。不做「重复封存算 noop」这类业务判断 |
| `appendWithEvents(record, events)` | 仅 sqlite：一条经历加若干 `{ kind, row }`，同一个事务，任何一条失败整组都不落盘 |
| `all()` | 全部记录，按写入顺序。坏数据整体失败，不当空 |
| `events(kind)` | 某一类事件，按追加顺序。坏行、不合格行整体失败 |
| `byId(id)` | 取一条，没有返回 `null` |
| `byDay(day)` | 按本地日取（sqlite 有索引；file 全量过滤） |
| `count()` | 条数 |
| `transaction(fn)` | 仅 sqlite：`fn` 里的写入在一个事务里，失败自动回滚；嵌套调用是一层 SAVEPOINT。file 后端没有（`capabilities.transactions === false`） |
| `close()` | 释放连接 |

不认识的 `kind` 两个后端都拒绝。

sqlite 后端的事务规则（一个后端对象只有一条连接）：

- 同一时刻只有一个事务。不在这个事务调用链里的读写会排队，等它结束。
- 事务内不要并发跑两个嵌套分组（比如 `Promise.all` 两个嵌套 `transaction`），SAVEPOINT 是栈，交错会乱。
- 事务里不能 `close()`，会直接被拒绝。

低层这套后端是异步的，上面「读」「写」两节的 `loadAll`、`addExperience` 等是同步的，两者各自独立。

## 局限

- **没有 id 的旧格式记录**不能进 sqlite，这样的目录先留在 file 后端。
- **版本键不是正文哈希。** 它含 dev / ino / size / mtimeNs / ctimeNs，能识别同长度原地改写、改回 mtime 和改名替换；不提供跨机器、跨文件系统都稳定的文件身份。
- **不承诺多写者。** sqlite 有事务，但契约里「单写者」的承诺没改。同机业务写先拿目录外的 `.<目录名>.write.lock`，再拿目录内 `.write.lock`，这是加固，不是承诺；跨机、共享盘不在内。
- **Node 版本。** 没有 `node:sqlite` 的 Node（20、22.5 以下）只能读取不含 `memory.sqlite` 的 file 目录；目录里有库时默认读取会因无法核封存历史而拒绝。22.5 到 22.12 需要加 `--experimental-sqlite`。

规模与耗时见 [规模与观测](scale-zh.md)。
