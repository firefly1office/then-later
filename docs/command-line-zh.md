# 命令行查以前的对话

顺口想起用 `recall`，明确要查以前的事用 `search`（实验）。旧命令仍可用，连日记一起查用 `memory --diary true`。

```sh
then-later search --data ./data --query "那把折伞是什么颜色？"
```

`--data` 指向含有 `plugin-data/` 的目录。问题最多 500 字。

- `--who 林,乔` 只查两人都在场的记录。名字按写下时的拼法。
- `--as-of 2026-03-01` 看到本地当天结束，也可给带时区的完整时间。
- `--limit` 限 1 到 20 组，默认 10。
- `--max-chars` 限制 `text` 的长度，范围是 2000 到 64000 字。`--lang zh` 默认 16000，`--lang en` 默认 32000。

按字面查，不用向量。和默认的 `memory_search` 一样，只查没有会话键的记录。封存、撤回以及引用了不可见记录的内容都不列，翻回过去也一样。

输出一份 JSON。`text` 给原文、编号和时间，`items` 按对话分组。`status` 为 `ok` 表示找到，`none` 表示没找到，`partial` 表示字数不够，可调大 `--max-chars`。三种都退出 0。

迁到 SQLite 的目录会先核对 JSONL 原件，`storage.relation` 标明核对结果。参数错、后端不支持或库读不出时退出 1，看 `code` 和 `error`。
