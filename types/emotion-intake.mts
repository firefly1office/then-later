import {
  scoreTurn, classifyClause, allowWrite, recordWrite, momentDue, recordMoment,
  mergeMomentWindow, type IntakeState, type Source
} from '../packages/emotion-intake/index.js'

const state: IntakeState = {}
const result = scoreTurn({ selfText: '我很开心', contagion: { confidence: 0.5, push: 0.2 } })
const sources: Source[] = result.sources
const next = recordWrite(state, { now: 1, write: result.write })
if (next && allowWrite(next)) next.intakeLog[0].turn.toFixed()
// 时间收 Date 和 ISO 文字，回合号收数字文字，记下来的一律是数字
recordWrite(state, { now: new Date(), turnIndex: '8', write: result.write })
allowWrite(state, { now: '2026-12-30T08:00:00Z', turnIndex: null })
// @ts-expect-error 时间不收别的东西
recordWrite(state, { now: {}, write: result.write })
const window = mergeMomentWindow(state, { sources })
if (momentDue(state, window)) recordMoment(state, window)
classifyClause('', { speaker: 'self' }).reason?.trim()
// @ts-expect-error 未必有可写候选
result.write.value.toFixed()
// @ts-expect-error 记录写入时要显式提供时间
recordWrite(state, { write: result.write })
// @ts-expect-error 说话者只分两类
classifyClause('风', { speaker: 'system' })
// @ts-expect-error 原地更新，不返回新状态
const updated: IntakeState = recordMoment(state)
