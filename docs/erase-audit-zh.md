# 擦除与审计

[English](en/erase-audit.md) · 中文（本页）

一条经历能不能真的从库里拿掉？拿掉之后还剩下什么可核的痕迹？

做法是「整条撤回 + 墓碑」：正文物理删除，墓碑记下 id、时间、原因、请求人、哈希和归属。契约里对应的条款见 [`contract-v1-zh.md`](contract-v1-zh.md) 第一节与第六节。

## 什么时候用

- 她（或你）明确要求「把这条忘掉」，你需要真的删，而不是封存。
- 你想让宿主在读、召回、撤回时留下可查的痕迹，但不想把正文再抄一份。

封存只是「别再主动提起」，数据还在；撤回是删除，不可恢复。库不会定时撤回经历，什么时候调、理由是真是假，由宿主决定。

## 能做什么

| 能力 | 入口 | 说明 |
| --- | --- | --- |
| 单条物理删除 | `eraseExperience(dir, { id, reason, actor })` | 只认当前 id；经历正文和这条经历自己的事件一起删，`seal` 事件保留；拿不准就整次拒绝 |
| 墓碑 | 同一次调用自动追加，先于删除 | `tombstones.jsonl`，记下 id、时间、原因、请求人、哈希和 `basis`（归属记录），不含正文 |
| 审计 | `audit.*` | `audit.jsonl` 只追加；记时间、请求人、动作、id 和备注，新行还带链字段；没有删除接口 |
| 导出 | `exportMemory(dir, {...})` | 只读；封存内容默认导出并标 `sealed: true` |

擦除完成后，`loadAll`、`recall`、`page` 和导出都不再返回那条经历。`doctor` 仍会报告撤回情况。

## 擦除 `eraseExperience`

下文的 `dir` 是记忆目录，`archive` 是 `then-later/archive` 模块。下例假设 `exp_xxx` 有一条后记和一次想起，注释只列部分返回字段。

```js
import { eraseExperience } from 'then-later/erase'

eraseExperience(dir, {
  id: 'exp_xxx',          // 必须是这条经历的当前 id；不能只凭旧 id 撤回
  reason: '她本人要求撤回',  // 必填：写进墓碑（不写进审计）
  actor: 'self'            // 必填：谁要求的（self / owner / host……）
})
// → { ok: true, id, alreadyGone: false, at, hash, tombstone: true, removed: { records: 1, later: 1, recall: 1, ... } }
```

撤回是不可逆的删除，所以规则是保守的：**预检时拿不准归属就拒绝，不改数据**，交给人来处理。库不替她判断「这个旧 id 上的事件到底是谁的」。

### 什么时候会拒绝

预检查出下面这些问题时，整次拒绝，抛带 `code` 的错误，不改记录、事件、墓碑或审计，也不新建记忆目录。进入删除阶段后的错误见「失败时会怎样」。

| 情况 | `code` |
| --- | --- |
| `id` 不是合法经历键（空、含空白、逗号或竖线、不是字符串） | `INVALID_EXPERIENCE_KEY` |
| `reason` 或 `actor` 缺失或全是空白，或 `reason` 超过 500 个 UTF-16 代码单元（去空白前计） | `INVALID_INPUT` |
| 给的是经历文件里某条记录的旧 id，不是任何记录的当前 id | `ERASE_NEEDS_CURRENT_ID` |
| 编号属于想象抽屉，包括已经放下的条目 | `ERASE_IMAGINED_ENTRY` |
| 编号属于没说出口的抽屉，说出口了的、丢掉的也算 | `ERASE_UNSAID_ENTRY` |
| 这条经历有弱旧 id：除死旧 id 外，旧 id 出现在多行（含重复行）或墓碑键里 | `ERASE_SHARED_ALIAS` |
| 经历文件有坏行（解析不了，或不合格） | `ERASE_RECORDS_CORRUPT` |
| 墓碑文件有坏行 | `ERASE_TOMBSTONES_CORRUPT` |
| 五类事件文件（后记、想起、没弄完、联想、事实）里有坏行：解析不了，或者解析得了但这个模块自己判不合格 | `ERASE_EVENTS_CORRUPT` |
| 以前撤回过、记录又回来了，但现在的记录和墓碑核不上（见下面「重撤」） | `ERASE_RETIRED_UNVERIFIED` |
| 这条只在 `memory.sqlite` 里，内容不合格或 id 和主键对不上；没有对应撤回墓碑时，带旧 id 或碰到墓碑键也拒绝 | `ERASE_STORE_RECORD_UNCERTAIN` |
| 库里事件的索引和内容指向的经历对不上，又牵涉到这条经历 | `ERASE_STORE_INDEX_CONFLICT` |
| 库里记录的主键和内容 id 对不上且涉及本次撤回，或者这条经历的旧 id 被库里另一条记录当主键用着 | `ERASE_STORE_RECORD_CONFLICT` |
| `memory.sqlite` 打不开、缺表、查不了或当前 Node 无法使用 `node:sqlite` | `STORAGE_UNREADABLE`、`STORAGE_INCOMPLETE`、`ERASE_STORE_UNREADABLE`、`SQLITE_UNAVAILABLE` 等 |
| 检测到恢复备份（导入）中断，记忆目录不在或被另建 | `ERASE_IMPORT_INTERRUPTED` |

归属报错不列别的经历的 id。**当前 id 优先**：一个旧 id 如果恰好是另一条经历的当前 id，按它撤回会删掉另一条。

两个抽屉里的条目都不能用这里撤回，拒绝时什么都不动。想象抽屉的用 `letGoImagined` 放下，没说出口的用 `discardUnsaid` 丢掉：之后默认不再列出，原文仍留在 `imagined-events.jsonl` 和 `unsaid-events.jsonl`。只有编号不是任何经历、也没有墓碑时才检查抽屉；哪个抽屉读不出来，仍回「没有这条」，但 `warning` 会说明没法确认编号是不是那个抽屉里的。

遇到 `ERASE_NEEDS_CURRENT_ID`，先用 `then-later read --data <数据根>` 核实当前 id 再撤回（要列封存记录加 `--sealed true`）。遇到 `ERASE_SHARED_ALIAS`，说明这条经历的旧 id 上的事件说不清归谁，库不替她判断，需要人工处理（比如先核对、迁移成带当前 id 的数据再撤回）。

遇到 `ERASE_IMPORT_INTERRUPTED` 或写入时报 `WRITE_IMPORT_INTERRUPTED`，先停写。如果提示目标目录和日志对不上，核实是宿主另建的目录后，将它另存并移开。然后把那次导入重跑一遍（它会先接上断掉的那次），或者调 `archive.recoverImport(dir)` 尝试恢复。先核对返回的 `action` 和目录内容，确认恢复完成后再撤。旁边的 `<目录名>.pre-import-*`、`<目录名>.import-stage-*` 和 `<目录名>.import-journal.json` 在那之前都别删。

### 动手之前先停掉谁

撤回和后记、想起两个迁移工具都要整份重写文件。它们拿着整库写锁，共用这把锁的写者会等待，也可能超时报 `LOCK_TIMEOUT`；**不拿这把锁的写者挡不住**：旧版本的库、你自己往 JSONL 里追加的脚本。撤回在替换前发现文件大小变了，会停下报 `CONCURRENT_WRITE`。同样大小的改动可能漏过。核对完到换上新文件之间还有一瞬间，那时写进去的一行可能会丢，回执仍是成功。所以**先停掉旧版本和自己写的脚本，再撤回、再迁移**。

断在半路的（断电、进程被杀），先别急着重跑：

1. 停掉所有在写的程序。
2. 把整个记忆目录连 `*.tmp-*` 拷到数据根和备份目录以外的隔离目录。备份命令会跳过能认出的临时文件。另存的临时文件只留在隔离副本里，别拷回去，也别整份追加。
3. 在现用目录用**同一个 id** 重撤。被拒绝就停下，按下面「失败时会怎样」处理。重撤成功后，逐行核对隔离副本里的临时文件。只在临时文件里看到一行，不能说明它漏写了。
   - 先查现用的 `tombstones.jsonl`，也查隔离副本里的墓碑。经历的当前 id、旧 id 或事件涉及的任一端碰到墓碑，都不补。比如撤甲中断后又撤了乙，临时文件里仍有乙，也不能补乙。
   - 再对照现用的经历文件、各类事件文件和 `memory.sqlite`（如有）。已迁走的（比如行内后记已搬到事件文件）、现用里已经有的、不完整或解析不了的都不补。一模一样的行要数份数：同一毫秒想起两次，就是两行一样的；临时文件里两行、现用的只有一行，可能就是少了一次。墓碑读不全、归属或先后顺序分不清，也不补。
4. 用写入记录或可信备份逐条确认，**只补确实漏写的完整行**，按原顺序补到对应文件。没有证据就留在隔离副本里。回执还点名现用目录里的临时文件时，核清后用同一个 id 再撤一次。
5. 跑 `then-later doctor <记忆目录>`，体检通过才恢复写入。

### 删什么，留什么

删：

- `self-experience.jsonl` 里这条经历的全部物理行（同一 id 的重复行一起删，总行数记在 `removed.records`，多出的行数记在 `removed.duplicates`）；
- 这条经历自己的键上的事件：当前 id，加上它**独占的强旧 id**（见[契约 §3.2 的旧 id 三类](contract-v1-zh.md)）。包括 `later-events.jsonl`、`recall-events.jsonl`、`unfinished-events.jsonl`、`link-events.jsonl`（两头都看）里的行，和 `fact-events.jsonl` 里 `expId` 指向它的事实键；
- [夜间整理](nightly-consolidate-zh.md)写下的、涉及这条经历的建议（`consolidate-events.jsonl` 里 `ids` 含它的行）：里面抄着它的原话。一条归并建议牵涉几条经历的，整条删，别的经历不受影响。删了几条记在 `removed.consolidate`。这个文件是算出来的，里面的坏行不拦撤回：说不清抄了谁，一起删，行数记在 `removed.consolidateBad`。计数为零的字段不带；
- `meaning-vectors.v1.jsonl` 里它的那几行（0.48 起，[按意思找](../README.md#查过去的对话)要用的向量），删了几行记在 `removed.vectors`。这个文件也是算出来的，坏行一样一起删，记在 `removed.vectorsBad`。0.47 和更早的版本不认识它：用它们撤回的，这几行要等新版本下次补算，或者用同一个 id 再撤一次才清；
- 目录里有 `memory.sqlite` 时，在同一个事务里删 `records` 和 `events` 里对应的行（章节的索引存的是章节 id，不碰）。库里的记录只按当前 id 删，强旧 id 只用来删挂在上面的事件。

不动：

- `seal-events.jsonl`：封存是「别再主动提起」的状态记录，不是正文；删了反而让「曾经封存过」断掉。
- `chapter-events.jsonl`：章节按日子命名一段时间，不指向某一条经历。
- 别的经历的正文，一个字节都不动。撤回和补撤回都按原字节保留 JSONL 行，即使行里有无效的 UTF-8 字节。导入合并审计、清理过期向量时也会保留其他行里的坏字节。包括它们 `then.refs` 里引用了被撤回这条：那是她当时写下的原文，不替她删改；读的时候那段引用显示成「找不到了」，只留 id。
- 不属于任何一条经历的「孤儿」事件：撤回不顺手清理它们。
- 迁移中断留下的 `.memory.sqlite.migrating-*` 临时库和日志也可能有原文。回执会在 `leftoverCopies` 里列出认得的副本，停写并确认迁移已停止、数据齐全后再手动清理。
- 库不再读、里面却有完整正文的旧副本：重签前的库副本（`.memory.sqlite.resign-backup-*`）和迁移回滚挪开的旧文件（`*.rolled-back-*`）。目录里有符合工具命名规则的这类文件时，回执多带一个 `leftoverCopies`，列出文件名；没有就不带。它们可能还有用，库不替你删，**确认用不着以后手动删掉，这次撤回才算干净**。
- 旧内容的别的名字（硬链接）：有的快照工具不拷文件，只给它多起一个名字。撤回换掉的是记忆目录里的这一个名字，那一份没动，里面还有正文。回执的 `hardLinked` 列出检测到额外硬链接的已替换 JSONL 文件；库不去找那一份在哪，也不删。

### 重复调用与异常情形

- **幂等。** 正常删完后用同一个当前 id 再调，返回值含 `{ ok: true, alreadyGone: true, tombstone: true }`，不写第二块墓碑。主文件里没有了不等于删完了：它按墓碑记的当前 id 和未被别的经历占用的旧 id 把事件文件、夜间整理的建议、按意思找的向量和 `memory.sqlite` 再查一遍，剩下的删掉，一共几行记在 `cleaned`，各是哪些看 `removed`；补删了建议和向量以外的东西，审计多一条 `action: 'erase'`、`note: 'erase-resumed'` 的记录。库里那一行身份正确但哈希和墓碑对不上时不删，报 `ERASE_RETIRED_UNVERIFIED`。id 抄错（本来就没有这条）也是 `alreadyGone: true`，但 `tombstone: false`，宿主能分清「已撤回」和「根本没有」。未检测到导入中断且目录不存在时同样回 `alreadyGone: true, tombstone: false`，不建目录。
- **重撤**：以前撤回过、记录又被带回来（比如手工恢复了备份，或者上次删行失败），这条经历是 retired，默认看不见。按当前 id 再撤一次，只有同时满足下面几条才真的删，返回 `resurrected: true`，不写第二块墓碑，审计记 `action: 'erase'`、`note: 'erase-resurrected'`：
  - 每一条提到这个 id 的墓碑，说的都是这条经历自己（新墓碑的 `basis.cur` 就是它）；
  - 它现在在文件里第一行的哈希，等于墓碑记的 `hash`；
  - 它没有弱旧 id。

  删除范围是它**现在**的当前 id 和强旧 id，不按旧墓碑扩大。其余情况一律拒绝（`ERASE_RETIRED_UNVERIFIED` 或 `ERASE_SHARED_ALIAS`）。注意：有强旧 id 的经历撤回到一半失败后，那个旧 id 已经写进墓碑，对它来说就成了弱旧 id，重撤会被拒绝，需要人工处理。
- **共用旧 id**：有弱旧 id 的经历不撤（`ERASE_SHARED_ALIAS`）。弱旧 id 上的事件在默认读取里本来就不出现（说不准是谁的），撤回不会让它们露出来，也不会删掉它们。

### 失败时会怎样

- **先写墓碑，再删行。** 墓碑写下的那一刻，这条经历就是 retired，默认读取看不见它；库先同步墓碑，再动事件和经历文件。
- **先预检**（上面的拒绝表，包括库里的归属冲突）。通过预检后仍可能遇到写锁或磁盘错误。
- **原子替换。** 要删行的 JSONL 文件逐个「读全量、过滤、写 `.tmp-*`、`rename()`」，不会出现写了一半的经历文件。换名前被杀掉可能留下含正文的临时文件。下次撤回或重撤走到清理阶段时，会直接清理能认出的建议、向量临时文件，对能认出的经历和相关事件临时文件先核对：里面每一行都在现用文件里（一模一样的行，份数也不能更少）、或者是撤回过的，才清掉它。有对不上的行、读不出来、被别的程序占着时不清，回执的 `leftoverCopies` 会点名。列目录失败时撤回仍算成功，`uncheckedDirectory` 写明哪个目录没核清，`warning` 提醒你等目录可读后用同一个 id 再撤一次。这时即使没有 `leftoverCopies` 也可能还有副本。占用解除后用同一个 id 再撤一次。仍被点名的按上面「动手之前先停掉谁」逐行核对，不能照差异补回。
- **删行失败**：库尝试把改过的文件按原样放回去。若报 `ERASE_ROLLBACK_FAILED`，停写并逐个核对文件。**墓碑保留**，这条经历仍是 retired、默认看不见。撤回报失败；满足「重撤」条件时再撤一次就能删完。
- **进程在「墓碑写完、删行之前」被杀掉**（断电、`SIGKILL`）：重启以后同上，这条经历是 retired、默认看不见，其他经历不受影响。能不能再撤一次删完，在数据没有其它变化时，看它有没有强旧 id：
  - **没有强旧 id** 的经历：按当前 id 再撤一次就能删完。
  - **有强旧 id** 且经历行还在的：强旧 id 已经写进墓碑，对它来说成了弱旧 id，按保守规则再撤会被拒绝（当前 id 回 `ERASE_SHARED_ALIAS`，旧 id 回 `ERASE_NEEDS_CURRENT_ID`），一个字节不改，需要人工处理。在这之前它一直是看不见的，不会因为崩溃重新露出来。
- **墓碑写失败**抛 `ERASE_TOMBSTONE_FAILED`，什么都没删。**删完之后审计追加失败**抛 `ERASE_AUDIT_FAILED`（带 `erased: true`）：删除已经完成，不会回滚。核对 `audit.jsonl`，排除故障后用同一 ID 重撤，会补上缺的那一笔，已有的不重复记。早先就有的坏行不拦，由体检报。
- **锁。** 擦除依次拿目录写锁（先拿目录外的兄弟锁 `.<目录名>.write.lock`，再拿目录里的 `.write.lock`；记录、后记、封存、想起、事实的写者共用，导入共用外锁）和 `erase.lock`（同一目录的撤回串行化）。追加墓碑和审计时还会拿各自的文件锁。目录暂时不在（导入正在换目录）时撤回会等导入释放外锁，也可能等到超时；导入断在半路、没人在换了，就拒绝（`ERASE_IMPORT_INTERRUPTED`），不说「没有这条」；连上级目录都没有时直接回 `alreadyGone`，不建目录。它不去拿各事件文件自己的 `.lock`，避免互等。同机同目录里共用这把写锁的操作要么串行，要么明确失败。

### SQLite

- 删除和 `sources` 更新在同一个事务里，要么都成，要么都不成。
- 擦除前库和 JSONL 对得上，事务里会把 `sources` 刷成当前 JSONL 的文件版本键和字节数，库继续可读；本来就过期，则照删，但把各源文件的 `size` 写成 `-1`、`version` 写成 `stale`，库保持过期（读路径 fail closed）。
- 库里的归属冲突先在写墓碑之前查一遍，删除事务里再查一遍。两次之间库被别人改了、事务里那次拦下来时，墓碑已经写下、保留。
- 删完行会把整个库重写一遍（`VACUUM`，设置 `temp_store = MEMORY`，再尝试截断 WAL），清理已删除行的旧字节。别的行引用的原话仍可能搜到。只在删除时开 `secure_delete` 不够：平时写入会拆页、挪行，原地留下的旧拷贝不属于任何一行，删行时清不到。[0.46.0 的发布记录](../CHANGELOG.md#0460---2026-12-25)中，一万条、10 MB 的库撤回一条多花不到 0.1 秒，实际耗时随环境而变。
- 重写或截断 WAL 可能做不成：别的连接正占着读，或者磁盘满了。这时行已经删了，接口读不到，文件里可能还有旧字节；回执带 `storeResidue: true`。停掉别的读者，用同一个 id 重撤可重试清理。

## 墓碑 `tombstones.jsonl`

一行一个 JSON。下例用固定时间，哈希随原始行变化：

```json
{ "v": 1, "id": "exp_xxx", "ids": ["exp_xxx", "exp_legacy_202001011000"], "at": "2026-11-26T10:00:00.000Z", "reason": "她本人要求撤回", "actor": "self", "hash": "57b9bd56ad892351e24689bc118ef5a0916aa1ab203a9b8108a87424ab3bb4d6", "basis": { "cur": "exp_xxx", "curHeldBy": [], "own": ["exp_legacy_202001011000"], "shared": [] } }
```

- `hash`：删除前这条经历第一行原样字节的 SHA-256（64 位小写十六进制，不含行尾换行，Windows 的 `\r` 也不算）。仅在 SQLite 里的记录取 `records` 表的 `json` 列。拿一份备份就能对：那一行的哈希必须和墓碑对上。
- `ids`：这条经历用过的 id：当前 id 和它的强旧 id。
- `basis`（新墓碑才有，`v` 仍是 1，旧版本读取会忽略它）：撤回那一刻的归属记录。
  - `cur`：撤回那条的当前 id；
  - `curHeldBy`：撤回那一刻，原始旧 id 恰好等于 `cur` 的其他经历的当前 id（这个旧 id 对它们本来就是死的，撤回后仍然是）；
  - `own`：撤回那条的强旧 id；
  - `shared`：弱旧 id。因为有弱旧 id 的经历撤不了，新写的墓碑里它总是空的。
- 旧墓碑（没有 `basis`，可能带 `ambiguousIds`）照样能读。读的时候宁可多算：旧墓碑的 `id` 和 `ids` 都当作撤回过的经历。
- 旧 id 撞上当前 id，或被 `curHeldBy` 记为死旧 id 的，仍算死旧 id。其余旧 id 碰到墓碑键时算弱旧 id；墓碑键上的事件，只要这个键现在不属于某条看得见的经历，默认读取里就不出现。
- 墓碑行要求所有键都是合法经历键、`basis` 形状完整；坏墓碑行让默认读取抛 `TOMBSTONES_CORRUPT`。
- 墓碑不含正文，**不能用来恢复**。宿主别把正文写进原因、请求人或 id。
- 只追加。库内没有删除或清空墓碑的 API。
- `doctor` 会核对：封存事件指向的 id 在墓碑里也算存在；已撤回的 id 不许又出现在经历文件里；墓碑或审计有坏行时「坏行」项变红。

## 审计 `audit.jsonl`

写审计要给非空 `actor`。下例 `id` 是要读的经历键；`audit.read` 的四个过滤条件都可省，`since` 含起点、`until` 不含终点（ISO 时间或 `Date`）。

```js
import * as audit from 'then-later/audit'

audit.noteRead(dir, { actor: 'self', ids: ['exp_a'] })                   // 读
audit.noteRecall(dir, { actor: 'self', query: '灯塔', ids: ['exp_a'] })  // 召回：只留查询的 sha256
audit.readRecord(dir, id, { actor: 'self' })                             // 读一条并留痕（找不到也留）
audit.recall(dir, '灯塔', { actor: 'self', limit: 3 })                   // 召回并留痕
audit.read(dir, { since, until, action, actor })                         // 只读查询
```

- 行形状：`{ at, actor, action, ids, note }`，新行另有 `prev`、`hash`。`action` 至少有三类：`read`、`recall`、`erase`。
- **不记正文**：不记原话、后记、摘要。召回默认写 `note: "qsha256:<hex>"`（查询的 sha256）和命中 id，非空 `note` 会替换查询哈希；擦除时 `reason` 也不进审计（它可能有人写的话），首次撤回写 `note: "tombstone"`，重撤和补删见上文。
- **库只校验形状**：写入时 `note` 限 500 个 Unicode 码点。「ids、actor、note 里不含正文」要由宿主保证，库挡不住一个故意把原话塞进来的宿主。
- **库内 API 删不掉**：只导出追加和只读查询，没有删除、清空或改写。擦除只追加审计，不删旧行。
- **读路径不会自动写审计。** `loadAll`、`recall` 默认不写。给 `recall` 或 `audit.recall` 传 `mark: true` 会另记想起事件，可能保留查询原文。要留痕，请在你的边界上调 `noteRead`、`noteRecall`、`readRecord` 或 `audit.recall`。`eraseExperience` 自己会写 `erase` 那一条。
- 审计文件有坏行时，`audit.read` 抛 `AUDIT_CORRUPT`，`doctor` 的「坏行」项也会变红。

### 核验审计链

新行的 `prev` 指向上一条上链行的 `hash`，首行从 64 个零开始。你可以运行 `then-later doctor <记忆目录>`，在「坏行」项查看断链位置（跳过空行）。格式错误可能只报条数，`audit.read` 也只查格式，不验链。旧行照常读取，校验只检查其格式。

没有封印的行，链核不了。第一条上链行之后如果又出现这种行，可能是旧版本混写进来的，也可能是有人后插的伪造行，比如冒充某人写一条 `erase`。链分不出这两种情况，所以不判失败：`verifyChain` 的 `unchainedAfterChain` 会报出行数，`doctor` 也会在「坏行」项里写出来。所有写者升级后，已有的无封印行仍会计数。

把另一个库的备份导进一个已有审计的目录时，`importArchive` 会把备份的审计放在前面、现有的行中备份里没有的接在后面。两条独立的链相接时，现有那条链从起点重新开始。每一段各自都能核，所以这不算断：`verifyChain` 的 `restarts` 报出另起了几段，`doctor` 也会写出来。旧备份的审计是现有审计的完整前缀时，不会另起一段。

如果还要检查文件末尾，可以在创建快照时把 `audit.chainHead(dir)` 的结果单独保存到可信位置。核对同一快照时，调用 `audit.verifyChain(dir, { expectHead })`，把留存值作为 `expectHead` 传入。返回的 `ok` 表示是否通过，`reason` 说明失败原因。正常追加也会改变链尾，所以请用对应快照的留存值核对。

## 导出 `exportMemory`

返回 JSONL 字符串，每条末尾带换行，无记录时返回空字符串。`backend` 默认 `'file'`，也可用 `'sqlite'`。`includeSealed` 只收布尔值。

```js
import { exportMemory } from 'then-later/export-memory'

exportMemory(dir)                                           // 整份：封存内容也在，标 sealed: true
exportMemory(dir, { includeSealed: false })                 // 完全排除封存内容
exportMemory(dir, { from: '2026-11-01', to: '2026-11-30' }) // 按本地日截，含端点
exportMemory(dir, { personId: 'p_2' })                      // 只导这个人的
```

- 按同一后端和封存范围读 `loadAll`，再过滤。封存状态记成 `true`（不导出封存理由）。撤回过的一律不导，删到一半、行还在盘上的也一样。
- `personId`：v1 记录本身没有 person 字段，过滤时依次取 `then.state.personId`、`then.state.person`、顶层 `personId` 中第一个能读出人名或编号的字段，写成一列的，里头有这个人就算。都没有就匹配不上。给一列人，只导他们都在场的。不传、`null`、`''` 是整份；空白的字、空的一列、一列里夹着空白的，都会报 `INVALID_INPUT`，不会当成整份、也不会少认一个人多导出去。
- 只读：不写任何数据文件，不建目录，不追加审计或墓碑。
- 整份导出会把全部记录读进内存。条数很多时，可用 `self-experience.iterate` 异步逐条写。默认不含封存，整份读取需 `includeSealed: true` 和非空 `reason`，并自行过滤 `retired`、处理封存标记和日期、人员条件，见 [规模与观测](scale-zh.md)。

## 磁盘上会多出什么

| 文件 | 什么时候出现 | 谁写 |
| --- | --- | --- |
| `tombstones.jsonl` | 第一次写下墓碑时（之后删行可能失败） | `eraseExperience` |
| `audit.jsonl` | 第一次追加审计时（含首次成功撤回） | `audit` / `eraseExperience` |
| `erase.lock` | 撤回进行中（结束自动删） | `eraseExperience` |

两个 JSONL 都会随备份包走（`archive.exportArchive` 会跳过库认得的锁、临时文件和向量等）。

## 局限

- **不加密。** 数据是明文（JSONL、SQLite 都是）。磁盘加密和文件系统权限由宿主负责。
- **不保证多写者。** 契约不承诺并发写。同机同目录里共用 `.write.lock` 的写入和擦除会串行，但跨机、共享盘不在承诺里。
- **备份和快照里的副本不追溯。** 擦除只动当前数据目录。之前打过的备份包、系统快照、别的机器上的副本里，那一行还在，要抹掉得自己处理。`then-later import --data <数据根> --from <备份包目录> --force true` 覆盖已有数据时留在 `plugin-data/` 下的 `biomimetic-memory.pre-import-*` 目录也是这类副本（含明文正文）：擦除不碰它；`then-later purge --data <数据根>` 会把它列进清单（加 `--yes true` 会连记忆目录和列出的迁移备份一起删）；只想清它就手动删目录。详见 [删除](limits.md#删除)。
- **用库自己的恢复，已撤回的经历不会复活，前提是有墓碑。** `archive.importArchive` 导入时把目标目录现有的墓碑和审计并进新目录，核对封存日志，然后只剔掉**能证明**是撤回过的经历，证明不了就整次拒绝导入，不猜：
  - 一条经历算「撤回过、要剔掉」，要同时满足：它的当前 id 就是某条墓碑记的那条（新墓碑看 `basis.cur`，旧墓碑看 `id` 或 `ids`）；它在备份里第一行的哈希等于墓碑的 `hash`；碰到它（它的当前 id 或任何旧 id）的每一条墓碑都满足这两条。
  - 剔掉的是它的全部物理行，和它在备份里的当前 id、强旧 id 上的事件（后记、想起、结案、联想、事实键）；整理建议和向量按墓碑键和待删事件键清理，坏行也剔掉；`memory.sqlite` 里的对应记录和事件也剔掉，剔完从库里复读确认。封存事件和撤回时一样保留。
  - 下面这些情况拒绝安装新目录，归属不清时报条数、不列 id：备份里别的经历的当前 id 或旧 id 出现在墓碑的键里、又证明不了（`IMPORT_TOMBSTONE_UNCERTAIN`）；合并墓碑、或者剔完之后，有经历或事件会从看不见变成看得见、或者事件换了主人（`IMPORT_WOULD_UNSEAL`）；要剔行时事实文件有坏行（`IMPORT_FACTS_CORRUPT`）；墓碑有坏行；库里主键和内容 id 对不上又牵涉到撤回；库里有要核对的但拿不到 `node:sqlite` 或库读不了；目标目录与备份的封存日志互不为前缀（`IMPORT_SEAL_LOG_DIVERGED`）。
  - 返回值里 `skippedTombstoned`、`skippedOrphanEvents` 分别是 JSONL 里剔掉的经历行数、事件行数（含整理建议和向量），`purged` 按文件列出，库里剔掉的在 `purged.sqliteRecords`、`purged.sqliteEvents`。
  - 没有墓碑的地方（比如拿撤回前的备份导进新电脑上的空目录）保护不了；迁移工具留下的回执、`*.rolled-back-*` 和重签前的库副本（`.memory.sqlite.resign-backup-*`）原样拷过去，不剔。别的工具手工覆盖目录则记录会回来，只有还保留对应墓碑时它们才是 retired、默认看不见，满足重撤条件时再撤一次可以真的删掉（`resurrected: true`）。详见[数据目录里的文件](storage-files-zh.md#撤回和恢复备份)。
- **记忆目录里的旧副本要手动删。** `.memory.sqlite.resign-backup-*`（重签前的整份库）和 `*.rolled-back-*`（迁移回滚挪开的旧文件）撤回管不到，回执的 `leftoverCopies` 和体检的提醒会点名。0.43.0 到 0.45.1 的仓库工具重签成功也会留下副本。现在 `then-later resign-storage <记忆目录> --write` 重签成功后会尝试删除，删除失败也会保留并提示。0.46.0 和更早的后记迁移留下的 `later-events-migration-receipt.json` 里也有迁移过的后记原文，它不在 `leftoverCopies` 里：迁移早就做完的，自己删掉就行。现在写的回执只有 id、指纹和条数。
- **别处可能还留着相关的话。** 擦除只按这条经历自己的 id 删，扫不到别人的文本：`seal-events.jsonl` 里那条封存的 `note`（最多 200 个 UTF-16 代码单元的自由文本，可能提到原话）、别的记录的 `recall-events.jsonl` 里的 `query`（查询片段）、别的记录的后记里转述的话。宿主如果在同一目录用 `fact-store` 存事实卡，`fact-cards.jsonl` 里的 `quote`（最多 80 个 UTF-16 代码单元的原话）也不会被擦除碰到：事实卡只记会话来源，不记来自哪条经历，库对不上号。记录不可变，也不替别人改。
- **引用会悬空。** 别的记录 `then.refs` 里指向被撤回那条的 id 会留着，读的时候显示「找不到了」。
- **封存事件保留。** `seal-events.jsonl` 里那条 id 还在，还记时间、日子、动作和备注。库不抄正文，备注可能含原话。
- **整目录导入会整体替换。** `archive.importArchive(fromDir, dir, { force: true })` 按导入包替换整个记忆目录；墓碑和审计会合并，封存日志必须一份是另一份的前缀，保留较长一份。原目录有数据时会留在 `*.pre-import-*`，可以人工救回。「库内 API 删不掉墓碑和审计」说的是本模块没有删除接口，不是说任何库内操作都动不了它们。
- **整库删除**是 CLI 的 `purge`（连目录一起），不在这个 API 里。
- **规模。** 擦除要整读一遍经历文件和要重写的事件文件，条数很大时会慢。

这里只有上面这些能力，能不能满足你所在地区的合规要求，请自行判断。

开发过程中的验证记录和复审结论见 [报告](reports/erase-audit-zh.md)。
