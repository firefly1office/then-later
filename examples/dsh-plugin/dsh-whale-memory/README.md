# DSH 适配示例：dsh-whale-memory

一个最小可用的 DSH skill 包，把 then-later 的记忆命令行交给 DSH 的 agent 调用。

## 结构

```
dsh-whale-memory/
  package.json
  skills/whale-memory/
    SKILL.md              skill 说明（frontmatter: name + description）
    scripts/
      memory-cli.mjs      CLI
      core/lib/*.js       记忆内核（纯 ESM）
```

## 安装（两种）

**A. 直接放 skill 目录（最简单）**

把 `skills/whale-memory` 整个复制到你的 DSH skills 目录，重启后应该能看到 `whale-memory` 这个 skill。

```
<你的 DSH skills 目录>/whale-memory/scripts/memory-cli.mjs
```

**B. 从宿主项目安装本地包**

```bash
# 在 DSH 加载插件的宿主项目目录运行，路径指向克隆的仓库
npm install /path/to/whale-memory/examples/dsh-plugin/dsh-whale-memory
```

Windows 上这可能会装成指回克隆仓库的链接。实际入口是：

```
<宿主项目>/node_modules/dsh-whale-memory/skills/whale-memory/scripts/memory-cli.mjs
```

## 数据目录：必须显式指定

**不要把数据放在 skill 目录、`node_modules` 或仓库克隆里。** 删克隆、重装 skill、升级依赖，都可能把记忆一起带走；这些目录又常被 `.gitignore` 忽略，`git status` 看不出来。

先定一个仓库外的目录：

```powershell
$DATA = "$env:LOCALAPPDATA\whale-memory-demo"     # 或者任何你希望长期保留的位置
```

进入上面选定的 `whale-memory/scripts` 目录，再带上 `--data "$DATA"` 运行。

```sh
node memory-cli.mjs doctor --data "$DATA"
```

也可以设环境变量。CLI 先看 `--data`，再看 `THEN_LATER_DATA_DIR` 或旧名 `WHALE_DATA_DIR`，最后才用当前工作目录下的 `data/`。新旧变量别指向不同目录。

```powershell
$env:THEN_LATER_DATA_DIR = $DATA
```

## 自检

先按安装方式选 `$CLI`：

```powershell
# A：复制 skill
$CLI = "<你的 DSH skills 目录>\whale-memory\scripts\memory-cli.mjs"
# B：宿主项目 npm 安装
$CLI = "<宿主项目>\node_modules\dsh-whale-memory\skills\whale-memory\scripts\memory-cli.mjs"
```

从步骤 A 或 B 对应的路径选一条给 `$CLI` 赋值，然后逐条执行（每条都带 `--data`）。

```powershell
node $CLI doctor --data $DATA
node $CLI write --text "试一条" --unfinished "想知道明天会不会下雨" --data $DATA
node $CLI read --limit 1 --data $DATA
```

看到 `"ok": true` 就通了。把下面的 `<id>` 换成 `read` 里 `items[0].id` 的值，试一次“想通”。

```powershell
node $CLI unfinished --id <id> --state done --data $DATA
node $CLI read --limit 1 --data $DATA   # unfinishedState.choice 应为 done
```

在新库里当天预览，也会看到今天的日期和昨天没有记录的提示。

```powershell
node $CLI waking --chat "local:owner" --peek true --data $DATA
```

`--peek true` 表示只预览、不占当天的额度；真正的次日效果要第二天才看得到。想现在就看重启后的效果，用仓库里的 [`examples/first-day/`](../../first-day/)：`run.mjs` 用两个进程模拟重启，保留目录后再运行 `choose.mjs`，就能看到模拟次日的醒来块和翻读结果。

## 确认数据没有落进仓库

```powershell
git -C "<仓库克隆>" status --ignored --short
```

留意运行命令时所在目录下的 `data/`，不只看 `scripts/data/`。如果有，先核对来源并备份，确认是否误写，再调整 `--data`。不要直接删。

## 它不会自动做的事

- 不会自己往提示词里塞记忆——SKILL.md 告诉 agent 什么时候该调 `memory` / `recall`
- 不会自己定时——醒来块和「自己的时间」要你的 DSH 定时任务来触发
- 不包含任何个人数据

## 如果 DSH 的 skill 格式不一样

`SKILL.md` 的 frontmatter 只有 `name` 和 `description` 两个字段，这是最常见的形式。
如果你的 DSH 版本要求别的字段（比如 `tools`、`entry`），只改 SKILL.md 的头部即可，脚本不用动。