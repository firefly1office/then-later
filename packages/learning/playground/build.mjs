// 把包里的代码原样拼进一页，双击就能开，不用装东西。
// 改了 lib/ 或者这个目录里的页面，跑一遍：node packages/learning/playground/build.mjs
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { posix } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = new URL('../', import.meta.url)
const read = (file) => readFileSync(new URL(file, root), 'utf8').replaceAll('\r\n', '\n')

/** 从 entry 起，把用到的文件拼成一个函数体，返回 entry 导出的东西 */
export function bundle(entry) {
  const parts = new Map()
  const add = (file) => {
    if (parts.has(file)) return
    const names = []
    const body = read(file)
      .replace(/^import \{([^}]+)\} from '([^']+)'$/gm, (_, list, from) => {
        const next = from === 'node:crypto' ? 'playground/crypto.js' : posix.join(posix.dirname(file), from)
        add(next)
        return `const {${list}} = parts['${next}']`
      })
      .replace(/^export (const|function|async function) (\w+)/gm, (_, kind, name) => {
        names.push(name)
        return `${kind} ${name}`
      })
    if (/^(import|export)\b/m.test(body)) throw new Error('这种写法还不会拼：' + file)
    parts.set(file, `parts['${file}'] = (() => {\n${body}return { ${names.join(', ')} }\n})()`)
  }
  add(entry)
  return `'use strict'\nconst parts = {}\n${[...parts.values()].join('\n')}\nreturn parts['${entry}']\n`
}

export function build() {
  const script = `(() => {\n${bundle('playground/page.js')}})()\n`
  if (/<\/script/i.test(script)) throw new Error('脚本里有收尾标签')
  const hash = createHash('sha256').update(script).digest('base64')
  return read('playground/page.html')
    .replace('/*style*/', () => read('playground/page.css'))
    .replace('/*hash*/', () => `'sha256-${hash}'`)
    .replace('/*script*/', () => script)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  writeFileSync(new URL('examples/playground.html', root), build())
}
