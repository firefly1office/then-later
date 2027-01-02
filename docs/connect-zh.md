# 接到你的客户端

你可以让客户端用 **stdio** 自动启动记忆服务。如果客户端只能填写服务地址，你可以自己启动 **Streamable HTTP** 服务。两种方式都需要 Node.js 20 或更高版本。

只需日常记忆工具时，你可以在启动参数里加 `--profile compact`。精简档提供查询细节、召回、翻读、写入和补记。配合 `--readonly true` 时只提供前三项。要用 `remindOn` 或 `remindWhen` 设提醒，请省略档位或指定 `--profile full` 使用完整工具集。

完整档中的 `memory_seal` 需要 `id` 和布尔值 `sealed`，支持 `dryRun: true`。你可以先预览封存或解封；`sealed` 是目标状态，`noop` 表示按当前状态执行是否会省略追加。命令行可用 `then-later seal --data <数据根目录> --id <id> --dry-run true`，解封时把 `seal` 换成 `unseal`。`--data` 填服务启动日志里写的那个目录，不填的话命令行可能去看另一个库，找不到这个编号。正式执行会再次核对当前状态。

stdio 支持 MCP 2024-11-05、2025-03-26 和 2025-06-18。Streamable HTTP 支持后两版，只接收 POST，不提供旧版 HTTP+SSE。
只有 2025-03-26 接受批量请求。stdio 以握手版本为准，HTTP 省略 `MCP-Protocol-Version` 时按 2025-03-26 处理。通知没有回复。
HTTP 握手后会给一个 `Mcp-Session-Id`。请带回来，醒来、提醒、回合和连续失败次数按它分开记。服务重启过，或者一天没用，原来的会话号照样能用，只是这几样从头算。不带会话号也能调用，没带的共用一份。

## 用 stdio 连接

在客户端新增一个 MCP 服务器，按下面的表填写，再保存并连接。

| 表单项 | 填什么 |
| --- | --- |
| 名称 | `then-later` |
| 连接类型 | `Stdio` |
| 启动命令 | `npx` |
| 启动参数 | 第一行填 `-y`，第二行填 `then-later-mcp` |
| 工作目录、环境变量 | 初次使用可以留空 |

客户端如果提供 JSON 配置，你可以把下面的条目加到 `mcpServers`。在终端运行同一个服务的命令是 `npx -y then-later-mcp`。

`then-later-mcp` 就是 `then-later` 里的 MCP 服务，两个包版本号相同。这个库以前叫 whale-memory，那时写好的配置照样能用，不用改，见[改名说明](renamed-zh.md)。

```json
{
  "mcpServers": {
    "then-later": {
      "command": "npx",
      "args": ["-y", "then-later-mcp"]
    }
  }
}
```

这段 JSON 写进哪个文件，看你用的客户端（2026 年 12 月按各家自己的说明核对）。文件里已经有别的服务时，只把 `then-later` 那一项加进去，别整个覆盖。

| 客户端 | 写进哪个文件 | 要留意的 |
| --- | --- | --- |
| Claude Desktop | 设置 → Developer → Edit Config 会打开它。Windows：`%APPDATA%\Claude\claude_desktop_config.json`；macOS：`~/Library/Application Support/Claude/claude_desktop_config.json` | 存好以后完全退出，再打开 |
| Cursor | 所有项目都用：`~/.cursor/mcp.json`；只给一个项目用：项目里的 `.cursor/mcp.json` | 它的说明把 `type` 列为必填。连不上时，在 `"command"` 上面加一行 `"type": "stdio",` |
| VS Code（Copilot） | 所有项目都用：`~/.copilot/mcp-config.json`；只给一个项目用：项目根目录的 `.mcp.json` | 加上 `"type": "stdio",` 和 `"tools": ["*"],` 两行。旧的 `.vscode/mcp.json` 最外层用的是 `servers`，这段 JSON 不能直接贴进去 |

`~` 是你的用户文件夹，Windows 上是 `%USERPROFILE%`。

Windows 客户端如果启动不了 `npx`，可以把启动命令改为 `cmd`，参数依次填 `/c`、`npx`、`-y`、`then-later-mcp`，每行一个。连接后打开客户端的工具列表，找到 `memory_read` 就可以试着翻读记忆了。

工具参数按工具表里写的类型核对。字段名拼错或类型不符通常会报错，错误不一定列出可用字段。MCP 也接受字符串形式的 `feeling` 和 `refs`。MCP 的 `memory_read` 把 `null` 和 `{"limit":null}` 都当没给。本机 HTTP 的同名接口两种都回 400。MCP 的 `memory_search` 传 `{"query":"甲","limit":null}` 仍报 `SEARCH_ARG_INVALID`。

同一工具用相同参数连续失败时，从第三次起，回执中的 `repeatFailures` 会给出连续失败次数。你可以按错误信息调整参数，或停止重试。

### 已经下载了源码压缩包

解压后，你可以在同一张 Stdio 表单里把启动命令填为 `node`，启动参数只填一行，把 `packages/core/bin/mcp.mjs` 的**完整路径**贴进去。例如，你把源码解压到了 `D:\apps\then-later`，就填：

```text
D:\apps\then-later\packages\core\bin\mcp.mjs
```

在 JSON 字符串里，每个反斜杠写成 `\\`。使用完整路径时可以把工作目录留空。

## 记忆存在哪里

**数据别放在程序文件夹里。** 你可以单独备份数据目录，升级时直接替换程序文件夹。

| 系统 | 新用户的默认数据目录 |
| --- | --- |
| Windows | `%USERPROFILE%\.then-later\data` |
| macOS / Linux | `~/.then-later/data` |

服务会自动创建目录，并把实际使用的完整路径写到启动日志（stderr）。如果服务的工作目录下已经有 `data/plugin-data/`，它会继续使用那里的 `data`，旧记忆仍然能读到。否则先看主目录下的 `~/.then-later/data` 和 `~/.whale-memory/data`，优先用有记忆的那个。两边都有时用新目录，不合并。

你可以在启动参数末尾追加 `--data`，下一行填数据根目录的完整路径，例如 `D:\ThenLaterData`。数据根目录就是包含 `plugin-data` 的那一层。也可以在客户端的环境变量中设置 `THEN_LATER_DATA_DIR`。优先用 `--data`。不传它时，`THEN_LATER_DATA_DIR` 和旧名 `WHALE_DATA_DIR` 指向不同目录会报错。想搬走已有记忆时，先停止服务，把整个数据根目录复制到新位置，再改配置并重新连接。

### 升级和退回

退回 0.51.0 或更早的版本前，先看看有没有写了 `remindOn` 的事。旧版不认这个日期，没到那天也可能提起来。

退回 0.52.0，数据不会丢：0.53.0 写下的线索（`recallCues`）和备注都留在文件里，升回来照样用。只是退回去那阵子，线索不起作用，结掉一件事时写的「取消了」有几处又只说约好。接了算向量的服务的，0.52.0 补算时会把线索、备注和 200 句闲话的向量清掉，升回来要重算一次；设了前缀的，原文的向量也作废，退回去和升回来各要整份重算一遍。

直接调库、又把返回值存下来的宿主，升级后请重新查一次。`selfMemory.recall` 和 `loadExperiences` 旧字段都在，有后记时会多出 `laterNotes`、`sameTextLater`，所以按字段读，别拿整份 JSON 比是否相等。取消、封存、撤回，或者换了听的人以后，也要重新查：`sameTextLater` 说的是另一条记录，只按主编号清旧缓存会漏掉它。

## 用 HTTP 地址连接

> Python 的 `ThenLaterHTTP` 请连接[本机 JSON 服务](../adapters/http/README.md)，默认地址为 `http://127.0.0.1:7411`。接到下面的 `/mcp` 地址会收到 404。

在客户端所在的电脑打开终端，运行下面的命令，连接期间保持终端开启。

```sh
npx -y then-later-mcp --http 7777
```

在客户端选择 **Streamable HTTP**（有些表单写作 **HTTP**）。地址填 `http://127.0.0.1:7777/mcp`。添加一个名为 `Authorization` 的请求头，值填启动日志中 `Bearer` 开头的整段内容，保留中间的空格。你可以用 `--http 127.0.0.1:7777` 显式指定本机回环地址。

没另指定令牌时，首次启动会在数据目录的上一级生成 `mcp-token`，以后启动会复用它。使用默认目录时，Windows 上的文件是 `%USERPROFILE%\.then-later\mcp-token`，macOS / Linux 上是 `~/.then-later/mcp-token`。你也可以用 `--token-file <文件路径>` 指定令牌文件，或者设置 `THEN_LATER_MCP_TOKEN`。令牌只能用可见 ASCII 字符，不能带空格。服务先用指定文件，再用环境变量，最后才使用默认文件。

只有客户端不能设置请求头时，才选用 `http://127.0.0.1:7777/mcp?token=<令牌>`。将占位符替换成 URL 编码后的令牌。带令牌的地址可能出现在历史记录和日志里，请把它当作密码保管。

## 用本机模型核对召回

你可以启动 llama.cpp 的 `llama-server`，让角色通过 `memory_recall_local` 查找相关原文。如果一个端口挂了多个模型，可以使用 llama-swap 或 `llama-server` 自带的路由模式。路由要把 chat 请求中的 `grammar`、`logprobs` 和 JSON 结构输出设置原样转给 `llama-server`。

| 环境变量 | 你可以填什么 |
| --- | --- |
| `THEN_LATER_LOCAL_RECALL_PORT` | 本机模型或路由监听的端口。设置后完整档会出现 `memory_recall_local` |
| `THEN_LATER_LOCAL_RECALL_MODEL` | 路由配置里的模型名称或别名。每次 chat 请求都会带上这个名称；单模型入口可以留空 |
| `THEN_LATER_LOCAL_RECALL_TOKEN` | 本机模型入口需要的 Bearer 令牌，只填令牌本身 |

用 stdio 时，在客户端的环境变量表单里填写这些值并重启连接。用 HTTP 时，在启动记忆服务的终端里设置后再启动。模型令牌只发往指定的推理端口，`THEN_LATER_MCP_TOKEN` 用来连接记忆服务。

## 让 memory_search 也按意思找

本机开着 Ollama、llama-server 这类能算向量的服务时，可以再设两个环境变量（0.48 起，旧名 `WHALE_EMBED_PORT` 和 `WHALE_EMBED_MODEL` 也生效），填的地方跟上面一样：

| 环境变量 | 你可以填什么 |
| --- | --- |
| `THEN_LATER_EMBED_PORT` | 服务监听的端口，Ollama 默认是 `11434` |
| `THEN_LATER_EMBED_MODEL` | 模型的名字，比如 `bge-m3` |

启用后，`memory_search` 也会用这两个设置，即使以前只给 `memory_recall_dual` 配过。问句、各会话需要补算的可检索原文、后来补的想法、写了的线索、结掉或先放下一件事时写的备注，都会发往本机服务，另有 200 句固定的闲话，定门槛用。封存记录和助手发言不补算。开启环境代理时，把 `127.0.0.1` 加入 `NO_PROXY`。

查询前优先补本次可见的最多 27 段，通常等约 2 秒，剩下的在后台补。参与排名的段落都有向量就可以用，不必等全库算完。`--readonly true` 不补算，但仍会发问句、用已有向量。文件 `meaning-vectors.v1.jsonl` 不含原文。按 1024 维估算，一万条无后记的短记录约占 15 MB。详见 [MCP 说明](../adapters/mcp/README.md#也按意思找)。

e5 一类模型再设 `THEN_LATER_EMBED_QUERY_PREFIX=query: ` 和 `THEN_LATER_EMBED_TEXT_PREFIX=passage: `，不设会差很多。几个程序接同一个目录的，模型名和前缀都要设成一样，不然会来回重算。一个词都没对上的，够像才交，最前面写明是按意思找的。
