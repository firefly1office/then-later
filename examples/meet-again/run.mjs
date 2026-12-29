#!/usr/bin/env node
// node examples/meet-again/run.mjs [--lang en]
// 不联网，不调模型。数据写在临时目录，跑完就删。人和事都是编的。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { searchMemory } from 'then-later'
import { beforeMeeting, later, onlyWith, remember } from './meet.mjs'

const { values } = parseArgs({ options: { lang: { type: 'string', default: 'zh' } } })
const lang = values.lang === 'en' ? 'en' : 'zh'

const STORY = {
  zh: {
    names: { zhou: '小周', fang: '老方', pu: '阿朴' },
    past: [
      ['zhou', '2026-03-01T10:00:00+08:00', '小周蹲在送信的车子旁边，链子掉了，一手的黑油。你上前搭手，两个人弄了一阵，越弄越别扭。'],
      ['fang', '2026-03-01T15:00:00+08:00', '老方在往船板上钉一块木牌，钉歪了，拔下来，又钉歪了。你坐在旁边陪着。他挪了挪，离你近了些。'],
      ['pu', '2026-03-02T10:00:00+08:00', '伞摊的招牌掉在地上，墙上还留着旧告示。你扶着凳子，阿朴把招牌又挂歪了，往左挪了半寸。'],
      ['zhou', '2026-03-02T15:00:00+08:00', '小周靠着邮箱坐着，闭着眼睛。你问了一句怎么了。小周说，昨天寄出去的那封信，话说重了。']
    ],
    after: '第二天小周说：“昨天听我讲完，好多了。”',
    now: '小周在往墙上贴一张告示，贴歪了，撕下来，又贴歪了。',
    meet: '【第 4 天，又碰见小周】', found: '拿眼前这一幕去搜，按先后翻出来的是：', about: (name) => `跟${name}的　`,
    shown: '只翻跟小周的，摆给模型看的是这一段：', other: '跟老方聊的时候，拿「小周」去搜：', none: '翻不到。小周的事，没有递给老方。'
  },
  en: {
    names: { zhou: 'Zhou', fang: 'Fang', pu: 'Pu' },
    past: [
      ['zhou', '2026-03-01T10:00:00+08:00', 'Zhou crouched by the mail bike, the chain off, hands black with oil. You pitched in. The longer the two of you worked, the more awkward it got.'],
      ['fang', '2026-03-01T15:00:00+08:00', 'Fang was nailing a sign to the wall of the boat, crooked, pulled it off, and nailed it crooked again. You sat nearby. He moved a little closer.'],
      ['pu', '2026-03-02T10:00:00+08:00', 'The umbrella stall sign had come off the wall. You held the stool. Pu put it up crooked, then moved it half an inch.'],
      ['zhou', '2026-03-02T15:00:00+08:00', 'Zhou sat against the mailbox with closed eyes. You asked what was wrong. Zhou said the letter that went out yesterday was too harsh.']
    ],
    after: 'The next day Zhou said, "It helped that you heard me out."',
    now: 'Zhou is putting a notice up on the wall. It is crooked. Zhou pulls it off and puts it up crooked again.',
    meet: '[Day 4. You meet Zhou again.]', found: 'Searching with what is in view returns, in order:', about: (name) => `with ${name}: `,
    shown: 'Looking only at times with Zhou, the model is shown this:', other: 'While talking with Fang, searching for "Zhou":', none: 'Nothing. What happened with Zhou is not handed to Fang.'
  }
}[lang]

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meet-again-'))
try {
  const ids = STORY.past.map(([who, at, text]) => remember(dir, { who, at, text }))
  later(dir, ids[3], STORY.after)

  console.log(`${STORY.meet}\n${STORY.now}\n`)

  console.log(STORY.found)
  const whoIs = new Map(ids.map((id, i) => [id, STORY.past[i][0]]))
  searchMemory(dir, STORY.now, { allows: () => true, lang, limit: 3 }).items
    .forEach((item, i) => console.log(`${i + 1}. ${STORY.about(STORY.names[whoIs.get(item.records[0].id)])}${item.records[0].fields[0].text}`))

  console.log(`\n${STORY.shown}`)
  console.log(beforeMeeting(dir, 'zhou', { name: STORY.names.zhou, lang }))

  console.log(`\n${STORY.other}`)
  const leaked = searchMemory(dir, STORY.names.zhou, { allows: onlyWith('fang'), lang }).items
  console.log(leaked.length ? leaked : STORY.none)
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
