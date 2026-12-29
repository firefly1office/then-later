import { resolveLang } from '../env.js'

// 先取走语言选项，避免把 en 或 zh 当作目录。其余参数交还各命令原来的解析器。
export function languageArgs(argv) {
  const args = []
  let selected
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg !== '--lang' && !arg.startsWith('--lang=')) {
      args.push(arg)
      continue
    }
    const value = arg === '--lang' ? argv[++i] : arg.slice(7)
    if (!['en', 'zh'].includes(value) || (selected && selected !== value)) {
      throw new Error(resolveLang(selected) === 'en' ? 'Choose one language with --lang en or --lang zh.' : '--lang 只能选 en 或 zh，留一个。')
    }
    selected = value
  }
  return { args, lang: resolveLang(selected) }
}
