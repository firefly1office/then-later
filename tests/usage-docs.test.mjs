import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

for (const en of [false, true]) {
  const guide = en ? 'README.en.md' : 'README.md'
  const limits = en ? 'docs/en/limits.md' : 'docs/limits.md'
  test(guide + ' 和并发说明区分同机多窗口与跨机同步，保留维护前停写的要求', () => {
    const service = en ? 'docs/en/service.md' : 'adapters/http/README.md'
    assert.doesNotMatch(read(service), /只留一个写者|Use one writer/)
    for (const file of [guide, limits]) {
      const text = read(file)
      assert.ok(en ? /windows.*same (machine|computer)/i.test(text) : /同一台.*窗口/.test(text), file)
      assert.ok(en ? /do not.*sync/i.test(text) : /不要.*网盘/.test(text), file)
      assert.doesNotMatch(text, /不要让两个宿主进程同时写|Do not let two host processes write/i)
    }
    assert.ok(read(limits).includes(en ? 'Stop the host before export, import or purge' : '导出、导入、purge 之前先停掉宿主'))
  })
}
