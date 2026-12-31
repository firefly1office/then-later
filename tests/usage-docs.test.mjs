import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { rec, sandbox, search } from './_dialogue-neighbor-helpers.mjs'

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

for (const en of [false, true]) {
  const guide = en ? 'README.en.md' : 'README.md'
  test(guide + ' 故事示例打印当时和最近的想法', () => {
    const code = read(guide).split('const entry = memory.currentView(dir, id)')[1].split('```')[0]
    const shown = []
    new Function('entry', 'console', code)({
      then: { thought: '亮着' }, later: [{ thought: '熄了' }, { thought: '又亮了' }]
    }, { log: line => shown.push(line) })
    assert.deepEqual(shown, ['亮着', '又亮了'])
  })

  test(guide + ' 用同一个 episode 查到改期和取消通知', t => {
    const lines = en
      ? ['Lighthouse tour on Monday.', 'Moved to Tuesday.', 'Cancelled.']
      : ['灯塔参观定在周一。', '改到周二。', '取消了。']
    const query = en ? 'lighthouse tour' : '灯塔参观'
    const rows = lines.map((text, i) => rec('exp_notice' + i, text, i * 600))
    const find = () => search(sandbox(t, rows), query, { lang: en ? 'en' : 'zh' }).text
    const separate = find()
    assert.ok(separate.includes(lines[0]))
    assert.ok(!separate.includes(lines[2]))
    for (const row of rows) row.then.state.episode = 'tour'
    const together = find()
    for (const line of lines) assert.ok(together.includes(line), line)
    const advice = read(guide).split('\n').find(line => line.includes('then.state.episode'))
    assert.match(advice, en ? /reschedul.*cancel/i : /改期.*取消/)
  })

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
