import {
  selfExperience as memory, chapterEvents, linkEvents, unfinishedEvents, sealEvents, memoryLayers,
  recallDetail, explainRecall, recallWithCandidates, hybridRecall,
  type ReadDetailResult, type ReadRecallExplanation, type ReadRecallCandidates
} from 'then-later'
import * as laterEvents from 'then-later/later-events'
import * as recallEvents from 'then-later/recall-events'

const dir = 'sample'
const reader: memory.ExperienceReader = memory
const thin: memory.ReadExperience = {
  id: 'a', then: { text: '灯塔' }, weight: 'normal', kind: null, later: [{ thought: '风' }]
}
const made = memory.addExperience(dir, thin.then)
made.day.slice(5)
const row = reader.loadAll(dir)[0]
row.day?.slice(5)
if (row.sealed && row.sealed !== true) {
  row.sealed.note?.trim()
  // @ts-expect-error 行内标记可能没有说明
  row.sealed.note.trim()
}
row.later.map(note => note.at?.slice(0, 10))
// @ts-expect-error 旧经历没有日期保证
row.day.slice(5)
// @ts-expect-error 行内后记也可能漏写时间
row.later[0].at.slice(0, 10)
// @ts-expect-error 读出来的记录不能当新写回执
const fresh: memory.WrittenExperience = reader.readTimeline(dir).rows[0]
// @ts-expect-error 点名命中也可能缺类别
reader.currentView(dir, 'a')?.kind.trim()
// @ts-expect-error 分页不会补时间
;(await reader.page(dir)).rows[0].at.toString()
for await (const old of reader.iterate(dir)) old.kind?.trim()
reader.recallForContext(dir, '灯塔')[0].raw.day?.trim()

const later: laterEvents.LaterEventReader = laterEvents
const recalls: recallEvents.RecallEventReader = recallEvents
const seals: sealEvents.SealEventReader = sealEvents
const unfinished: unfinishedEvents.UnfinishedEventReader = unfinishedEvents
const links: linkEvents.LinkEventReader = linkEvents
const chapters: chapterEvents.ChapterEventReader = chapterEvents
laterEvents.buildRow({ id: 'a', thought: '风' }).reason.trim()
recallEvents.append(dir, { id: 'a' }).query.trim()
recalls.countRows([{ id: 'a' }]).get('a')?.lastAt.trim()
seals.sealedFrom(seals.readAll(dir)).get('a')?.note.trim()
// @ts-expect-error 分组也不会补原因
later.groupRows(later.list(dir)).get('a')?.[0].reason.trim()
// @ts-expect-error 查询可缺
recalls.readAll(dir).rows[0].query.trim()
// @ts-expect-error 选择可缺日期
unfinished.latestRows([{ id: 'a', choice: 'done', day: null }]).get('a')?.day.trim()
// @ts-expect-error 封存可缺时间
seals.lastActionsByExp(dir).get('a')?.at.trim()
// @ts-expect-error 关联可缺日期
links.linksRows(links.readAll(dir).rows).get('a')?.[0].day.trim()
// @ts-expect-error 章节可缺开始时间
chapters.chapters(dir)[0].openedAt.trim()

const detail: ReadDetailResult = recallDetail(dir, '灯塔')
const trace: ReadRecallExplanation = explainRecall(dir, '灯塔')
const result: ReadRecallCandidates = recallWithCandidates(dir, '灯塔')
const layers: memoryLayers.LayerReader = memoryLayers
// @ts-expect-error 证据没有时间保证
detail.candidates[0].evidence[0].at.trim()
// @ts-expect-error 近失日期可缺
trace.trace.nearMisses[0].day.trim()
// @ts-expect-error 候选日期可缺
result.candidates[0].day.trim()
// @ts-expect-error 投影不会补时间
layers.readLayers(dir)[0].fields[0].at.trim()

const rows = [{ id: 'a' as const, then: thin.then, extra: 1 }]
const [hit] = hybridRecall.hybridRank<typeof rows[number]>({
  rows, query: '灯塔', onAudit: audit => {
    const ids: 'a'[] = audit.acceptedIds
    ids.map(id => id.trim())
  },
  onSemantic: scores => { const id: 'a' = scores[0].id }
})
hit.extra.toFixed()
hit.hybridScore.toFixed()
// @ts-expect-error 排序没有生成 later
hit.later.length
// @ts-expect-error 受约束的行必须有字符串 id
hybridRecall.hybridRank<{ id: number; then: { text: string } }>({ rows: [], query: '灯塔' })
