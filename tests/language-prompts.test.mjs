import test from 'node:test'
import assert from 'node:assert/strict'
import { describeSource } from '../packages/core/lib/action-source.js'
import { sessionCard } from '../packages/core/lib/session-card.js'
import { cueHintLine, CUE_HINT_LINE } from '../packages/core/lib/cue-table.js'
import { resolveLang } from '../packages/core/lib/env.js'

const card = { enabled: true, name: 'Lamp', memoryDir: 'memory', today: '2026-01-02', extra: 'Rest' }
const zh = '（下面这件是按几个词对上的，不一定是对方说的那件；拿不准就先问一句。）'
const en = '(The item below was matched by a few words and may not be what the user means; ask a clarifying question if unsure.)'

test('线索提示说明只对上一点，不替记忆主人说话', () => {
  assert.equal(CUE_HINT_LINE, zh)
  assert.equal(cueHintLine({ lang: 'en' }), en)
  assert.doesNotMatch([zh, en].join('\n'), /我|\b(?:I|my|me)\b/i)
})

test('直接调库不传语言就是中文，不跟环境走；命令行按显式、新旧变量、系统的顺序选', t => {
  assert.equal(CUE_HINT_LINE, zh)
  const saved = process.env
  process.env = { ...saved }
  t.after(() => { process.env = saved })
  process.env.LC_ALL = 'zh_CN.UTF-8'
  delete process.env.THEN_LATER_LANG
  delete process.env.WHALE_LANG
  assert.equal(resolveLang(), 'zh')
  process.env.WHALE_LANG = 'en'
  assert.equal(resolveLang(), 'en')
  process.env.THEN_LATER_LANG = 'zh'
  assert.equal(resolveLang(), 'zh')
  assert.equal(resolveLang('en'), 'en')
  const sources = lang => ['asked', 'self', 'unknown', 'unknown', 'bad'].map((s, i) => describeSource(s, { lang, system: i === 3 }))
  const original = ['用户要求', '自己发起（这一轮没有外部输入）', '判不出来源', '系统触发（定时/空闲/提醒），不计入自己发起', '未知来源值']
  assert.deepEqual(sources(), original)
  const chinese = '你是Lamp。\n记忆在 memory：读得到才算数。\n读不到别编——没找到就说这次没找到，别补。\n今天：2026-01-02。\nRest。'
  assert.equal(sessionCard(card), chinese)
  assert.equal(cueHintLine({ lang: 'en' }), en)
  // 这些字会进角色的提示词。换一台英文系统的机器，不能悄悄换了语言。
  process.env.THEN_LATER_LANG = 'en'
  assert.equal(sessionCard(card), chinese)
  assert.equal(cueHintLine(), zh)
  assert.deepEqual(sources(), original)
  const english = { ...card, lang: 'en' }
  assert.doesNotMatch([...sources('en'), sessionCard(english), cueHintLine({ lang: 'en' })].join(''), /\p{Script=Han}/u)
  assert.match(sources('en')[3], /system/)
  assert.match(sessionCard(english), /You are Lamp\.\nMemory: memory/)
  const full = sessionCard({ ...english, name: '鲸'.repeat(24), extra: 'x'.repeat(40), memoryDir: '🐋'.repeat(100) + '/mem' })
  assert.ok(full.length <= 220 && full.isWellFormed())
  assert.match(full, /鲸.*\nMemory: ….*\/mem\n.*Never make it up\./)
})
