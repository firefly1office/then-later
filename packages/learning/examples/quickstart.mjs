#!/usr/bin/env node
// 四件手工，各有两条差不多的旧事：一条已经收好，一条还差点什么。
// 前三次，对方都自己接着做了没弄完的那条。第四次先给哪条？ Run with `en` for English.
import { createLearner } from 'then-later-learning'

const en = process.argv.includes('en')
const say = (zh, english) => console.log(en ? english : zh)
const things = en ? ['lantern', 'woodcut', 'banner', 'teacup'] : ['纸灯', '木刻', '布旗', '陶杯']
const done = (name) => (en ? `The base of the ${name} is finished` : `${name}的底面收好了`)
const open = (name) => (en ? `The side of the ${name} is still blank` : `${name}的侧面还空着`)

// 你自己的记忆库返回什么，这里就是什么。用 then-later 的话是 selfExperience.loadAll(dir)
let minute = 0
const entry = (id, text, unfinished) => ({ id, at: new Date(Date.UTC(2026, 0, 1, 0, minute++)).toISOString(), then: { text, unfinished } })
const memories = things.flatMap((name, i) => {
  const pair = [() => entry('done-' + i, done(name)), () => entry('open-' + i, open(name), en ? 'one more stroke' : '补上那一笔')]
  return (i % 2 ? pair : pair.reverse()).map((write) => write())
})

const learner = createLearner({
  owner: { account: 'demo-bot', chatKey: 'app:demo', person: 'user-1' },
  read: () => memories,
  mode: 'recommend' // 平时先别开：默认只旁观，不动先后
})
const text = new Map(memories.map((m) => [m.id, m.then.text]))
const ask = (i) => learner.ask({
  question: en ? `Pick up the ${things[i]} again` : `接着做${things[i]}`,
  goal: 'resume',
  items: [{ id: 'done-' + i, score: 1 }, { id: 'open-' + i, score: 0.97 }] // 搜索给的先后和分数
})
const first = (asked) => text.get(asked.items[0]?.id) ?? ''

const receipts = []
for (const i of [0, 1, 2]) {
  const asked = ask(i)
  receipts.push(learner.result({ forId: asked.id, target: 'open-' + i }).id)
  say(`${things[i]}：搜索把「${first(asked)}」排在前面，对方自己接着做了「${open(things[i])}」`,
    `${things[i]}: search put "${first(asked)}" first; on their own, they went back to "${open(things[i])}"`)
}
const fourth = ask(3)
say(`${things[3]}：这回「${first(fourth)}」到了前面，凭的是上面 ${fourth.basis.length} 次`,
  `${things[3]}: now "${first(fourth)}" comes first, because of the ${fourth.basis.length} results above`)

learner.takeBack(receipts[1])
const again = ask(3)
say(`撤回第二次以后：又是「${first(again)}」在前。只剩两次，不够算数`,
  `After taking the second one back: "${first(again)}" comes first again. Two results are not enough`)
