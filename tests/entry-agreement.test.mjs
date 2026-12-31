// 同一份虚构经历，按 2027-01-01 的入口清单交叉读取。网络模型均以固定回答替代。
import test from 'node:test'
import assert from 'node:assert/strict'
import * as c from '../packages/core/index.js'
import { scenario, query, chatKey, transfer, twin, cancel, original } from './compat/scenario.mjs'
import { localReply } from './compat/local-model.mjs'
import { checkCLI } from './compat/cli.mjs'
import { publicView, byId, recap, chapters, drawer, reminder, recall } from './compat/agreement.mjs'

test('一份现状经 JS、MCP 两档和本机 HTTP 读取，少给可以，不能说反话', async t => {
  t.mock.method(globalThis, 'fetch', localReply)
  const f = await scenario(t)
  const { mem, data, id, closed, sealed, erased, first, second, open } = f
  const exp = c.selfExperience
  const visible = [id, closed, first, second, open]
  const allows = () => true

  await t.test('逐条视图、翻页、流式与时间线：同文保留各自编号和后记，已封存和撤回都消失', async () => {
    const streamed = []
    for await (const row of exp.iterate(mem)) streamed.push(row)
    for (const rows of [exp.loadAll(mem), streamed, (await exp.page(mem)).rows, exp.readTimeline(mem).rows]) {
      assert.deepEqual(rows.map(r => r.id).sort(), [...visible].sort())
      for (const row of rows) byId(row, f)
    }
    for (const key of visible) byId(exp.currentView(mem, key), f)
    for (const key of [sealed, erased]) assert.equal(exp.currentView(mem, key), null)
    chapters(c.chapterEvents.chapters(mem), f)
    drawer(c.imagined.listImagined(mem, { chatKey }))
    recap(c.recap.recap(mem), f)
  })

  await t.test('摘要、翻查、回顾、分层、唤醒与自动想起', async () => {
    const summary = c.selfMemory.recall(mem, twin)
    assert.equal(summary.length, 1)
    const [head] = summary
    if (head.id === second) {
      assert.equal(head.sameTextLater?.id, first)
      assert.deepEqual(head.sameTextLater.laterNotes, [transfer])
    } else assert.equal(head.id, first)
    assert.ok(c.selfMemory.renderBlock(summary).includes(transfer))
    const changes = c.changed.changedSince(mem)
    const views = {
      summary, load: c.selfMemory.loadExperiences(mem),
      block: c.selfMemory.renderBlock(c.selfMemory.recall(mem, original)),
      search: c.searchMemory(mem, query, { allows }),
      detail: c.recallDetail(mem, query), explanation: c.explainRecall(mem, query),
      candidates: c.recallWithCandidates(mem, query), context: exp.recallForContext(mem, query),
      changed: c.changed.renderChanged(changes), book: c.book.renderBook(mem),
      events: c.memoryLayers.visibleEvents(mem), recap: c.recap.renderRecap(c.recap.recap(mem))
    }
    for (const [label, value] of Object.entries(views)) publicView(value, label)
    assert.ok(views.block.includes(cancel))
    assert.ok(views.search.text.includes(cancel))
    assert.ok(JSON.stringify(views.book).includes('海风新章'))
    for (const layer of ['all', ...c.memoryLayers.layers]) {
      publicView(c.memoryLayers.readLayers(mem, { layer }), layer)
    }
    for (const ranker of ['literal','hybrid','related','verified']) {
      const hits = exp.recall(mem, query, { ranker })
      publicView(hits, ranker)
      publicView(c.renderHitsForContext(hits, { query, budgetChars: 600 }), ranker)
      if (ranker !== 'verified') publicView(c.injection.surface(mem, { chatKey, text: query, ranker }), ranker)
    }
    reminder(c.waking.buildWakingBlock(data, chatKey, { strict: true }), 'waking')
    const active = c.activeMemory.createActiveMemory(mem, { chatKey, allows, port: 43219 })
    reminder(await active({ turn: 1, trigger: 'wake' }), 'active')
    publicView(await active({ turn: 2, trigger: 'message', text: query }), 'message')
  })

  for (const label of ['full','compact','http']) await t.test(label, async () => {
    const call = f[label]
    for (const key of [...visible, sealed, erased]) {
      const { items } = await call('read', { id: key })
      if (!visible.includes(key)) assert.deepEqual(items, [])
      else {
        assert.equal(items[0].id, key)
        byId(items[0], f)
      }
    }
    const list = publicView(await call('read'), label)
    for (const row of list.items) byId(row, f)
    publicView(await call('detail', { query }), label)
    for (const ranker of ['literal','hybrid','related','verified']) {
      recall(await call('recall', { query, ranker }), f, label + ranker)
    }
    recall(await call('recall', { query: '青槐灯会' }), f, label + ' 取消')
    recall(await call('recall', { query: '灯会的比赛' }), f, label + ' 结案')
    if (label === 'compact') return
    recap(await call('recap'), f)
    chapters((await call('chapters')).chapters, f)
    reminder(await call('waking', { peek: true }), label + ' waking')
    reminder(await call('attention', { turn: 1, trigger: 'wake' }), label + ' attention')
    publicView(await call('attention', { turn: 2, trigger: 'message', text: query }), label)
    publicView(await call('book'), label)
    publicView(await call('unsaid', { action: 'list' }), label)
    for (const name of ['search','recall_local','recall_dual']) {
      const result = publicView(await call(name, { query }), label + name)
      if (name === 'search') assert.ok(result.text.includes(cancel))
    }
    if (label === 'full') drawer(await call('imagined', { action: 'list' }))
    else assert.equal((await call('imagined')).result.code, 'IMAGINED_OFF')
  })
  await t.test('核心 CLI、独立示例和命令行适配器', () => checkCLI(f))
})
