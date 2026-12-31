# 跨版本复测

普通测试套件中的 `tests/entry-agreement.test.mjs` 不依赖历史提交，可以单独用 `node --test tests/entry-agreement.test.mjs` 运行。它对同一目录先写后读。改意、结案、封存、撤回、想象、章节改名和两笔同文共用一份场景。模型判断与向量用固定回答，HTTP 走请求处理器，真实回环请求由下方跨版测试另跑。

| 比对对象 | 从哪里查 |
| --- | --- |
| 经历编号、归属、后记和终态 | JS 全量、流式、分页、时间线、当前视图、MCP 两档、本机服务和 CLI |
| 当前是否还要做 | 未完状态、回顾、醒来、自动想起 |
| 封存、撤回、想象混入经历 | 上述读取口以及搜索、分层、细节、书、摘要、改意和召回 |
| 章节和同文 | 当前章名与历史别名分开，两个编号的后记分开 |

少展示一段原文、只列历史名称或仅给出处，不等于与另一条当前判断冲突。精简档、私聊抽屉、HTTP 禁用的功能各按其权限核对。审计、备份、刻意要求包含封存的导出、历史时点和外部模型生成的回答不属于同一可见视图。

## 另跑两个版本

从仓库根用 PowerShell 7 运行。基线用 0.51.0 对应源码 `75723f79103caddf9032ce3194d98f14f58f5416`。两版包内版本号可能相同，安装后还要对照入口文件。仅使用本机 Git、Node 和 npm，不下载包，不接现有数据目录。历史提交不在浅克隆中时，请先准备一份已有的基线导出。

```powershell
$base = Join-Path ([IO.Path]::GetTempPath()) ('tl-base-' + [guid]::NewGuid().ToString('N'))
git archive --format=zip "--output=$base.zip" 75723f79103caddf9032ce3194d98f14f58f5416 packages/core packages/mcp schemas docs
if ($LASTEXITCODE) { throw 'base export failed' }
[IO.Compression.ZipFile]::ExtractToDirectory("$base.zip",$base)
$env:COMPAT_BASE = $base
$node = (Get-Command node).Source
$npm = Join-Path (Split-Path $node) 'node_modules/npm/bin/npm-cli.js'
foreach ($case in 'mixed-write','http','cache','downgrade') {
  & $node "tests/compat/$case.mjs"
  if ($LASTEXITCODE) { throw $case }
}
pwsh -NoProfile -File tests/compat/install.ps1 -Node $node -NpmCli $npm
```

分别换成 Node 20、22、24 和对应的 npm-cli.js 绝对路径。装包脚本在临时目录复制源码，运行 prepack，离线安装本地压缩包，核实 CLI 写入、按编号读和 JS 补记。脚本打印并保留临时工作目录供失败时核对。传 `-WithPackages` 还会把本次五个小包分别搭配两版核心，要求 Node ≥22.13。没有为小包添加依赖。

| 当前小包 | 0.51.0 源码 | 下一版源码 68276e43 | 核对内容 |
| --- | --- | --- | --- |
| whale-desk 0.2.2 | 可用 | 可用 | 书桌工作区创建、读取，未测 Electron |
| whale-drafts 0.1.1 | 可用 | 可用 | 初稿、读回、拒绝旧版本覆盖 |
| whale-emotion-lab 0.1.0 | 仅同树源码 | 仅同树源码 | 固定判断写入和投影。私有实验模块直接引用相邻的 `../core/lib/file-lock.js`，单装压缩包不能加载 |
| whale-emotion-intake 0.1.2 | 可用 | 可用 | 给出候选、记入采集日志 |
| then-later-learning 0.1.1 | 可用 | 可用 | 从核心取候选，封存后重查剔除 |

矩阵限 Node 24 的上述路径。书桌、稿本、情绪采集是并用测试，不能据此推断它们会自动同步。情绪实验模块的独立安装失败会明确打印 UNSUPPORTED。跨版并发测试用同一 Node 进程里两个独立工作线程同时写同一目录，读回后轮流封存。HTTP 测试只在本机随机端口短时监听，交替使用两版服务读取、改意和封存。
