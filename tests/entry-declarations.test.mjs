import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const packages = fileURLToPath(new URL('../packages/', import.meta.url))
const read = file => fs.readFileSync(file, 'utf8')
const declaration = file => file.replace(/\.(m|c)?js$/, '.d.$1ts')

// 先取具体子路径，再取更具体的通配符。一个公开路径只核一次。
function entries() {
  const all = new Map()
  for (const folder of fs.readdirSync(packages)) {
    const dir = path.join(packages, folder)
    const manifest = path.join(dir, 'package.json')
    if (!fs.existsSync(manifest)) continue
    const pkg = JSON.parse(read(manifest))
    if (!pkg.exports) continue
    const keys = Object.keys(pkg.exports).sort((a, b) =>
      Number(a.includes('*')) - Number(b.includes('*')) || b.length - a.length)
    for (const key of keys) {
      const target = pkg.exports[key]
      const main = typeof target === 'string' ? target : target.default
      const add = star => {
        const id = pkg.name + key.slice(1).replace('*', star)
        if (all.has(id)) return
        const file = path.join(dir, main.replace('*', star))
        if (!/\.[cm]?js$/.test(file)) return
        const types = target.types ? path.join(dir, target.types.replace('*', star)) : declaration(file)
        all.set(id, { id, dir, folder, file, types, target, pkg })
      }
      if (!key.includes('*')) {
        add('')
        continue
      }
      const [prefix, suffix] = main.split('*')
      const root = path.join(dir, prefix.endsWith('/') ? prefix : path.dirname(prefix))
      for (const name of fs.readdirSync(root, { recursive: true })) {
        const rel = './' + path.relative(dir, path.join(root, name)).split(path.sep).join('/')
        if (rel.startsWith(prefix) && rel.endsWith(suffix)) add(rel.slice(prefix.length, rel.length - suffix.length))
      }
    }
  }
  return all
}

const all = entries()
const [major, minor] = process.versions.node.split('.').map(Number)
const hasDesk = major > 22 || (major === 22 && minor >= 13)

// 识别本仓库的 ESM 声明写法。只数值，跳过注释、接口和纯类型转发。
// 旧包不安装，按本地清单展开 export *。脚本、窗口和子进程不能为查名字而启动。
function staticNames(file, types) {
  const source = read(file).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')
  const names = new Set()
  for (const [, name] of source.matchAll(/\bexport\s+(?:declare\s+)?(?:async\s+)?(?:function\s*\*?|class|const|let|var|enum|namespace)\s*([\w$]+)/g)) names.add(name)
  for (const [, name] of source.matchAll(/\bexport\s*\*\s*as\s+([\w$]+)/g)) names.add(name)
  const forwarded = specifier => {
    const target = all.get(specifier)
    if (target) return staticNames(types ? target.types : target.file, types)
    assert.ok(specifier.startsWith('.'), file + ' 转发目标不存在 ' + specifier)
    const next = path.resolve(path.dirname(file), specifier)
    return staticNames(types ? declaration(next) : next, types)
  }
  for (const [, list, from] of source.matchAll(/\bexport\s*\{([^}]*)\}(?:\s*from\s*['"]([^'"]+)['"])?/g)) {
    const available = from && types ? forwarded(from) : null
    for (const part of list.split(',')) {
      const item = part.trim()
      if (!item || /^type\s/.test(item)) continue
      const [name, alias = name] = item.split(/\s+as\s+/)
      if (available) assert.ok(available.includes(name), file + ' 的转发来源缺少 ' + name)
      names.add(alias)
    }
  }
  for (const [, specifier] of source.matchAll(/\bexport\s*\*\s*from\s*['"]([^'"]+)['"]/g)) {
    for (const name of forwarded(specifier)) names.add(name)
  }
  if (file.endsWith('.cjs')) {
    for (const [, name] of source.matchAll(/\bexports\.([\w$]+)\s*=/g)) names.add(name)
  }
  names.delete('default')
  return [...names].sort()
}

async function runtimeNames({ id, folder, file }) {
  if (folder === 'whale-memory-core' ||
      (folder === 'desk' && (!hasDesk || /\/(?:electron|local-entry|backend\/test)\/|-child\.mjs$/.test(id)))) {
    return staticNames(file, false)
  }
  return Object.keys(await import(pathToFileURL(file).href)).filter(n => n !== 'default').sort()
}

test('所有公开入口的命名值导出和声明双向一致', async t => {
  let checked = 0
  for (const entry of all.values()) {
    const { id, dir, file, types, target, pkg } = entry
    assert.ok(fs.existsSync(file), id + ' 运行文件不存在 ' + file)
    const actual = await runtimeNames(entry)
    if (!actual.length && !fs.existsSync(types)) continue
    if (typeof target === 'object') {
      assert.equal(Object.keys(target)[0], 'types', id + ' 的 types 要排在所有运行条件之前')
    }
    assert.ok(fs.existsSync(types), id + ' 缺声明 ' + types)
    assert.match(types, /\.d\.[cm]?ts$/, id)
    const rel = path.relative(dir, types).split(path.sep).join('/')
    if (pkg.files) assert.ok(pkg.files.some(p => rel === p || rel.startsWith(p.replace(/\/$/, '') + '/')), id + ' 未打包 ' + rel)
    assert.deepEqual(staticNames(types, true), actual, id + ' 的声明与运行时导出不同')
    checked++
  }
  assert.ok(checked > 0)
  t.diagnostic('核对了 ' + checked + ' 个入口')
})
