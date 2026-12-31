#!/usr/bin/env node
// then-later：统一入口，装了包就能用，不用克隆仓库。
//
//   then-later <记忆命令> [参数]           write / recall / read / revise / seal / …：原样交给记忆 CLI（bin/memory-cli.mjs）
//   then-later doctor <记忆目录> [--json]   对一个记忆目录做八项体检（lib/ops/doctor.js），必须给目录
//   then-later selftest [--data <数据根>]   能力自检 = 记忆 CLI 自己的 doctor（临时目录里写读、导出导入）
//   then-later backup / restore-check …    备份与恢复演练（lib/ops/backup.js、lib/ops/restore-check.js）
//   then-later resign-storage <记忆目录>    复制、恢复过的 memory.sqlite 无损重签（lib/ops/resign-storage.js），加 --write 才写
//   then-later mcp …                       MCP stdio 服务，同 then-later-mcp
//   then-later serve …                     只转发给 bin/serve.mjs 的 main(argv)（另行提供；没有就退出码 2）
//   then-later demo                        一分钟演示，同 then-later-demo
//   then-later cli <参数…>                  原样交给记忆 CLI，什么都不判断
//
// 「两个 doctor」不含糊的规则：
//   - then-later 自己的子命令（见 COMMANDS）只认第一个参数；写在后面（比如 --data x doctor）直接退出码 2，不去猜；
//   - doctor 永远是「对某个记忆目录体检」，而且必须写出目录；记忆 CLI 的能力自检在这里叫 selftest（或 cli doctor）。
// 其余参数和输出不经过这里加工：记忆命令的 stdout / stderr / 退出码与 node adapters/cli/memory-cli.mjs 完全一样。
// 自己的用法错误（没给子命令、不认识的子命令、子命令位置不对、doctor 没给目录、serve 不在）退出码 2，说明写 stderr。
import { cliLang, unknownCommand } from '../lib/cli-language.js'
import { positionalArgs } from '../lib/entry-input.js'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const VERSION = (() => { try { return JSON.parse(fs.readFileSync(path.join(HERE, '..', 'package.json'), 'utf8')).version } catch { return '0.0.0' } })()

/** 记忆 CLI 的命令（doctor 除外：它在这里叫 selftest）。和 bin/memory-cli.mjs 的分支对齐，测试会核对。 */
export const MEMORY_COMMANDS = Object.freeze([
  'write', 'detail', 'recall', 'search', 'recall-dual', 'recall-local', 'memory-layers', 'read', 'changed', 'revise', 'unfinished', 'seal', 'unseal', 'recap', 'link',
  'chapter', 'book', 'unsaid', 'imagined', 'waking', 'memory', 'prompt', 'settings', 'export', 'import', 'purge'
])

const HELP = `then-later ${VERSION}：给 AI 角色用的自传体记忆（then / later，只追加）

用法：then-later <子命令> [参数]
顺口想起用 recall，明确要查以前的事用 search。

记忆（原样交给记忆 CLI，输出 JSON；--data <数据根> 是下面有 plugin-data/ 的那一层，
不给就看 THEN_LATER_DATA_DIR 或旧名 WHALE_DATA_DIR，指向不同目录时报错，都没设用 ./data）：
  write  detail  recall  search  recall-dual  recall-local  memory-layers  read  changed  revise
  unfinished  seal  unseal  recap  link
  chapter  book  unsaid  imagined  waking  memory  prompt  settings  export  import  purge
  例：then-later write --data ./data --text "读完灯塔那一章"
      then-later recall --data ./data --query 灯塔
      then-later search --query "那把折伞是什么颜色？"
  then-later cli --help 看每个命令的参数；不认识的开关会报错，不会悄悄忽略。

体检与运维：
  doctor <记忆目录> [--json]       对一个记忆目录做八项体检（也可填数据根，不改数据）；记忆目录 = <数据根>/plugin-data/biomimetic-memory
  selftest [--data <数据根>]       能力自检：临时目录里写入→读回、导出→导入、抽屉不外露……（即记忆 CLI 的 doctor）
  backup --data <数据根> --out <备份目录> [--keep 7]
  restore-check --from <备份包目录> [--data <原数据根>]
  resign-storage <记忆目录> [--write]   用 sqlite 后端的，搬家、恢复备份后读库报 STORAGE_STALE 时用：逐行核对，加 --write 才重签

服务：
  mcp [--data <数据根>] [--http [主机:]端口] [--owner true] [--readonly true] [--profile compact|full]   MCP 服务（--help 看参数）
  serve …                                              本机 HTTP 服务：只听回环、必须带令牌（同 then-later-serve；--help 看参数）

其它：
  demo [--lang zh|en]   一分钟演示：写一条、改主意、翻回以前（只用临时目录，跑完就删）
  cli <参数…>       原样交给记忆 CLI，不做任何判断（then-later cli doctor 与 selftest 相同）
  --version, -v     打印版本
  --help, -h        打印这一页，可加 --lang zh|en 选择语言

两个 doctor：then-later doctor 只做「对某个记忆目录体检」，必须写出记忆目录或数据根；
记忆 CLI 自带的能力自检在这里叫 selftest。then-later 自己的子命令必须写在第一个。`

const HELP_EN = `then-later ${VERSION} — Append-only autobiographical memory for AI characters

Usage: then-later <command> [options]
Use recall for what comes to mind in conversation and search to look up past events.

Memory commands (JSON):
  ${MEMORY_COMMANDS.join(' ')}
  --data <data-root> points to the directory containing plugin-data/.
  Defaults to THEN_LATER_DATA_DIR or WHALE_DATA_DIR, then ./data. Conflicting paths cause an error. Unknown options are rejected.
  then-later write --data ./data --text "I finished the lighthouse chapter"
  then-later recall --data ./data --query lighthouse
  then-later search --query "What color was the folding umbrella?"
  then-later cli --help lists all memory options.

Checks and maintenance:
  doctor <memory-dir> [--json]   Eight read-only checks. Also accepts a data root.
  selftest [--data <data-root>]  Test writes, reads, export, import and privacy in a temporary directory.
  backup --data <data-root> --out <backup-dir> [--keep 7]
  restore-check --from <export-dir> [--data <original-data-root>]
  resign-storage <memory-dir> [--write]   Compare a copied SQLite store after STORAGE_STALE.
  The memory directory is <data-root>/plugin-data/biomimetic-memory.

Services:
  mcp [--data <data-root>] [--http [host:]port] [--owner true] [--readonly true] [--profile compact|full]
  serve   Local HTTP with a required token. See serve --help.

Other commands and options:
  demo [--lang zh|en]   Write, revise and look back in a temporary store.
  cli <args...>         Pass arguments directly to the memory CLI. cli doctor runs selftest.
  --version, -v         Print version.
  --help, -h            Show help. Use --lang en or --lang zh to choose a language.

Put maintenance and service commands first. doctor requires an explicit directory.`

const DOCTOR_USAGE = '用法：then-later doctor <memory-dir> [--json]\n'
  + '       then-later doctor --data=<memory-dir> [--json]\n'
  + '<memory-dir> 可以填记忆目录（通常是 <数据根>/plugin-data/biomimetic-memory）或数据根；\n'
  + '不针对某个目录的能力自检是 then-later selftest。'

const fail = (msg) => { process.stderr.write('then-later: ' + msg + '\n'); process.exitCode = 2 }

// 记忆 CLI 是「一 import 就执行」的脚本，直接读 process.argv；把参数摆成它自己被直接运行时的样子再 import。
// 一个进程只能跑一次（模块有缓存），统一入口本来就是一次一条命令。
async function runMemoryCli(args) {
  process.argv.splice(2, process.argv.length - 2, ...args)
  await import('./memory-cli.mjs')
}

// 演示也是「一 import 就执行」的脚本
async function runDemo(args) {
  process.argv.splice(2, process.argv.length - 2, ...args)
  await import('./demo.mjs')
}

async function runMcp(args) {
  const { main } = await import('./mcp.mjs')
  return main(args)
}

async function runServe(args) {
  // 只转发：HTTP 服务的实现不在这个文件里
  if (!fs.existsSync(path.join(HERE, 'serve.mjs'))) {
    return fail('serve 需要 bin/serve.mjs，这个安装里没有（' + path.join(HERE, 'serve.mjs') + '）。MCP 服务用 then-later mcp。')
  }
  const mod = await import('./serve.mjs')
  if (typeof mod.main !== 'function') return fail('bin/serve.mjs 没有导出 main(argv)')
  await mod.main(args)
}

/** then-later 自己的子命令；只认第一个参数 */
export const COMMANDS = Object.freeze({
  doctor: async (args) => {
    const { main } = await import('../lib/ops/doctor.js')
    main(args, { usage: DOCTOR_USAGE, requireDir: true })
  },
  selftest: (args) => runMemoryCli(['doctor', ...args]),
  backup: async (args) => { (await import('../lib/ops/backup.js')).main(args) },
  'restore-check': async (args) => {
    if (args.includes('--help') || args.includes('-h')) return (await import('../lib/ops/restore-check.js')).main(args)
    return (await import('../lib/ops/restore-check-cli.js')).runCli(args)
  },
  'resign-storage': async (args) => { await (await import('../lib/ops/resign-storage.js')).main(args) },
  mcp: runMcp,
  serve: runServe,
  demo: runDemo,
  cli: (args) => runMemoryCli(args)
})

/** 统一入口：argv 是去掉 node 与脚本路径之后的参数。退出码写在 process.exitCode（记忆命令出错时由记忆 CLI 自己退出）。 */
export async function main(argv) {
  const lang = cliLang(argv)
  const en = lang === 'en'
  // 帮助也允许全局语言写在命令前。执行运维动作时仍要求命令在最前。
  if (argv.includes('--help') && (argv[0] === '--lang' || argv[0]?.startsWith('--lang='))) {
    const i = argv[0] === '--lang' ? 2 : 1
    if (Object.hasOwn(COMMANDS, argv[i])) argv = [argv[i], ...argv.slice(0, i), ...argv.slice(i + 1)]
  }
  const head = argv[0]
  if (head === 'demo' && (argv.includes('--help') || argv.includes('-h'))) {
    console.log(en ? 'Usage: then-later demo [--lang en|zh] [--keep] [--no-color]\nRun a short example. --keep retains the temporary directory.'
      : '用法：then-later demo [--lang zh|en] [--keep] [--no-color]\n演示写入、改主意和回看。加 --keep 保留临时目录。')
    return
  }
  if (head === undefined || head === '--help' || head === '-h' || head === 'help') { console.log(en ? HELP_EN : HELP); return }
  if (head === '--version' || head === '-v') { console.log(VERSION); return }
  if (Object.hasOwn(COMMANDS, head)) return COMMANDS[head](argv.slice(1))

  const cmd = positionalArgs(argv)[0]
  if (cmd === 'help' || cmd === '-h') { console.log(en ? HELP_EN : HELP); return }
  if (cmd === undefined) {
    if (argv.includes('--help')) { console.log(en ? HELP_EN : HELP); return }
    if (argv.includes('--version')) { console.log(VERSION); return }
    return fail(en ? 'Missing command. See then-later --help.' : '缺少子命令（看 then-later --help）')
  }
  if (Object.hasOwn(COMMANDS, cmd)) {
    return fail(en ? 'Put the command first: then-later ' + cmd + ' ... See then-later --help.' : '子命令 ' + cmd + ' 要写在第一个：then-later ' + cmd + ' …' + (cmd === 'doctor' ? '（对记忆目录体检：then-later doctor <memory-dir>；能力自检：then-later selftest --data <数据根>）' : ''))
  }
  if (!MEMORY_COMMANDS.includes(cmd)) return fail(unknownCommand(cmd, [...MEMORY_COMMANDS, ...Object.keys(COMMANDS)], lang))
  return runMemoryCli(argv)
}

const isMain = (() => {
  try { return Boolean(process.argv[1]) && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url)) } catch { return false }
})()
if (isMain) {
  try {
    await main(process.argv.slice(2))
  } catch (e) {
    process.stderr.write('then-later: ' + String(e && e.message ? e.message : e) + '\n')
    process.exitCode = 1
  }
}
