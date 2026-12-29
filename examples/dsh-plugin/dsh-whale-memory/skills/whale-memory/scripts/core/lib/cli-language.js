import { resolveLang } from './env.js'

// 帮助和参数解析失败时也需要语言，不能等到解析成功才取。
export function cliLang(argv) {
  const i = argv.findIndex(a => a === '--lang' || a.startsWith('--lang='))
  const value = argv[i] === '--lang' ? argv[i + 1] : argv[i]?.slice(7)
  return resolveLang(value?.startsWith('--') ? undefined : value)
}

// 库的公开错误仍供其他入口双语使用。这里只处理错误文案，不碰记录、路径字段和枚举值。
export function cliMessage(message, lang) {
  const text = String(message)
  const han = /\p{Script=Han}/u
  // 导入校验可能连着返回两句，各自有译文。
  const parts = text.split(/(?<=）) (?=[A-Z][^）]*（)/u)
  if (parts.length > 1) return parts.map(part => cliMessage(part, lang)).join(' ')
  // 中文说明本身可能含括号，从末尾找配对的左括号。
  const end = text.lastIndexOf('）')
  let start = end, depth = 1
  while (--start >= 0) {
    if (text[start] === '）') depth++
    if (text[start] === '（' && --depth === 0) break
  }
  if (start < 0) return text
  const first = text.slice(0, start)
  const second = text.slice(start + 1, end)
  if (han.test(first) && han.test(second)) {
    // 例如英文错误中引用了中文文件名。
    if (!han.test(text.slice(end + 1)) && /^(?:[A-Z]|--|[a-z]+ )/.test(first)) return (lang === 'en' ? first : second) + text.slice(end + 1)
    return text
  }
  if (!han.test(first) && !han.test(second)) return text
  return (han.test(second) === (lang === 'zh') ? second : first) + text.slice(end + 1)
}

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1])))
    }
    row = next
  }
  return row[b.length]
}

export function unknownCommand(cmd, commands, lang) {
  const word = cmd.toLowerCase()
  const common = new Map([['list', 'read'], ['search', 'recall'], ['edit', 'revise'], ['delete', 'seal']])
  const suggestion = common.get(word) ?? commands.map(name => ({ name, d: distance(word, name) }))
    .sort((a, b) => a.d - b.d)[0].name
  const explain = word === 'delete'
    ? (lang === 'en' ? ' Sealing hides the entry. It can be unsealed.' : '封存只隐藏记录，随时可解封。') : ''
  return (lang === 'en'
    ? 'Unknown command: ' + cmd + '. Did you mean then-later ' + suggestion + '? See then-later --help.'
    : '不认识的子命令：' + cmd + '。是不是想用 then-later ' + suggestion + '？看 then-later --help。') + explain
}
