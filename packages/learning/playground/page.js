// 双击就能开的那一页。学和撤用的就是包里的代码，这里只管摆出来。
import { createLearner } from '../lib/learner.js'

const NEED = 3
const TEXT = {
  zh: {
    lang: 'zh-CN', other: 'English', again: '从头再来',
    title: '两条差不多的旧事，先翻哪一条？',
    lead: '搜索分不清它们，总把「收好了」的放在前面。你自己接着做哪一条，它就从哪里学。选三次，看后面的先后变不变。',
    things: ['纸灯', '木刻', '布旗', '陶杯', '竹篮', '风筝', '木凳', '信箱'],
    done: (x) => `${x}的底面收好了`, open: (x) => `${x}的侧面还空着`, todo: '补上那一笔',
    question: (x) => `接着做${x}`,
    when: ['先写的', '后写的'], left: '还差：补上那一笔', none: '没有要接着做的',
    search: '搜索放第一', learned: '学过以后放第一', pick: '我接着做这一条',
    over: '八件都选完了', overHint: '右边的还可以撤回、封起来，或者从头再来，换一种选法。',
    why: '它凭的是什么', empty: '还什么都没有。',
    count: (n) => (n < NEED ? `算数的有 ${n} 次，够 ${NEED} 次才会动先后。` : `算数的有 ${n} 次。`),
    chose: (x) => `你接着做的是「${x}」`, taken: '撤回了，不算', hidden: '旧事封着，先不算',
    back: '撤回这次', seal: '把这条旧事封起来', unseal: '放回来',
    seen: '看出来的：', nothing: '还没看出什么',
    lean: { open: ['更常接着做收好了的', '更常接着做还没弄完的'], recent: ['更常接着做先写的', '更常接着做后写的'] },
    said: { start: '', pick: '记下了。', back: '撤回了，就当那一次没有算进去过。', seal: '封起来了，靠它学到的跟着停。', unseal: '放回来了，又算数了。' },
    moved: (x, n) => `先后变了：现在「${x}」在前，凭的是右边 ${n} 次。`,
    asSearch: '现在还是搜索给的先后。',
    same: '够三次了，先后没有动：要么你选的本来就跟搜索一样，要么几次选得不一致，看不出偏向。',
    foot: '全在这一页里算，不联网，不存东西，刷新就没了。东西都是编的。这里看得到它怎么学、怎么撤；真用起来会不会找得更准，还没有证据。',
    source: '源码和说明'
  },
  en: {
    lang: 'en', other: '中文', again: 'Start over',
    title: 'Two similar memories. Which one first?',
    lead: 'Search cannot tell them apart and always puts the finished one first. Whichever one you pick back up, it learns from that. Choose three times and see whether the order changes.',
    things: ['lantern', 'woodcut', 'banner', 'teacup', 'basket', 'kite', 'stool', 'mailbox'],
    done: (x) => `The base of the ${x} is finished`, open: (x) => `The side of the ${x} is still blank`, todo: 'one more stroke',
    question: (x) => `Pick up the ${x} again`,
    when: ['Written first', 'Written later'], left: 'left to do: one more stroke', none: 'nothing left to do',
    search: 'search puts this first', learned: 'first after learning', pick: 'I go back to this one',
    over: 'All eight are done', overHint: 'You can still take results back or seal memories, or start over and choose differently.',
    why: 'What it goes by', empty: 'Nothing yet.',
    count: (n) => (n < NEED ? `${n} of the ${NEED} results it needs before it changes any order.` : `${n} results count.`),
    chose: (x) => `You went back to "${x}"`, taken: 'taken back, does not count', hidden: 'memory sealed, does not count for now',
    back: 'Take this back', seal: 'Seal this memory', unseal: 'Unseal it',
    seen: 'What it noticed: ', nothing: 'nothing yet',
    lean: { open: ['more often the finished one', 'more often the unfinished one'], recent: ['more often the one written first', 'more often the one written later'] },
    said: { start: '', pick: 'Noted. ', back: 'Taken back, as if it had never counted. ', seal: 'Sealed. What was learned from it stops too. ', unseal: 'Unsealed. It counts again. ' },
    moved: (x, n) => `The order changed: "${x}" now comes first, because of ${n} results on the list.`,
    asSearch: 'The order is still the one search gave.',
    same: 'Three results are in and nothing moved: either you chose what search already puts first, or your choices point different ways.',
    foot: 'Everything runs inside this page. Nothing is sent or stored, and a refresh clears it. The items are made up. You can see how it learns and how it takes things back. Whether it finds better answers in real use is not shown.',
    source: 'Source and guide'
  }
}
const SOURCE = 'https://github.com/firefly1office/then-later/tree/main/packages/learning'

const at = (id) => document.getElementById(id)
const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}
const button = (id, label, act) => make('button', { id, textContent: label, onclick: () => run(id, act) })

let say = navigator.language?.startsWith('zh') === false ? TEXT.en : TEXT.zh
let learner, memories, sealed, picks, round, asked, last

function start(words = say) {
  say = words
  sealed = new Set()
  picks = []
  round = 0
  last = 'start'
  let minute = 0
  const entry = (id, text, unfinished) => ({ id, at: new Date(Date.UTC(2026, 0, 1, 0, minute++)).toISOString(), then: { text, unfinished } })
  // 一件先写收好的，下一件先写没弄完的，这样「没弄完」和「写得晚」才分得开
  memories = say.things.flatMap((x, i) => {
    const pair = [() => entry('done-' + i, say.done(x)), () => entry('open-' + i, say.open(x), say.todo)]
    return (i % 2 ? pair : pair.reverse()).map((write) => write())
  })
  learner = createLearner({
    owner: { account: 'demo-page', chatKey: 'app:page', person: 'visitor' },
    read: () => memories.filter((m) => !sealed.has(m.id)),
    mode: 'recommend'
  })
  ask()
}

function ask() {
  asked = round < say.things.length ? learner.ask({ question: say.question(say.things[round]), goal: 'resume',
    items: [{ id: 'done-' + round, score: 1 }, { id: 'open-' + round, score: 0.97 }] }) : null
}

const textOf = (id) => memories.find((m) => m.id === id).then.text

function pick(target) {
  const { id } = learner.result({ forId: asked.id, target })
  picks.push({ id, target })
  last = 'pick'
  round++
  ask()
}

function takeBack(one) {
  learner.takeBack(one.id)
  one.taken = true
  last = 'back'
  ask()
}

function toggle({ target }) {
  last = sealed.delete(target) ? 'unseal' : 'seal'
  if (last === 'seal') sealed.add(target)
  ask()
}

function drawPage(id, i, first) {
  const index = memories.findIndex((m) => m.id === id) % 2
  const tags = make('div', { className: 'tags' })
  if (id.startsWith('done')) tags.append(make('span', { className: 'tag', textContent: say.search }))
  if (first && asked.changed) tags.append(make('span', { className: 'tag warm', textContent: say.learned }))
  return make('div', { className: 'page' + (first ? ' first' : '') }, tags, make('b', { textContent: textOf(id) }),
    make('p', { className: 'small', textContent: `${say.when[index]} · ${id.startsWith('open') ? say.left : say.none}` }),
    button('pick-' + i, say.pick, () => pick(id)))
}

function drawPick(one, i, counted) {
  const off = !counted.has(one.id)
  const row = make('li', { className: off ? 'off' : '' }, make('span', { textContent: say.chose(textOf(one.target)) }))
  if (off) row.append(make('p', { className: 'small', textContent: one.taken ? say.taken : say.hidden }))
  if (one.taken) return row
  const hidden = sealed.has(one.target)
  row.append(make('div', {}, ...(hidden ? [] : [button('back-' + i, say.back, () => takeBack(one))]),
    button('seal-' + i, hidden ? say.unseal : say.seal, () => toggle(one))))
  return row
}

function draw() {
  const { asks, goals } = learner.report()
  const { weights } = goals.resume
  const counted = new Set(asks.filter((x) => x.receipt).map((x) => x.receipt))
  document.documentElement.lang = say.lang
  document.title = say.title + ' · then-later-learning'
  at('title').textContent = say.title
  at('lead').textContent = say.lead
  at('lang').textContent = say.other
  at('again').textContent = say.again

  const state = asked?.changed ? say.moved(textOf(asked.items[0].id), asked.basis.length)
    : !asked ? say.overHint : counted.size < NEED ? say.asSearch : say.same
  at('news').textContent = say.said[last] + state
  at('news').className = asked?.changed ? 'moved' : ''

  at('now').replaceChildren(make('h2', { id: 'question', tabIndex: -1, textContent: asked ? say.question(say.things[round]) : say.over }),
    ...(asked?.items ?? []).map((x, i) => drawPage(x.id, i, i === 0)))

  const steps = make('div', { className: 'steps' })
  for (let i = 0; i < NEED; i++) steps.append(make('i', { className: i < counted.size ? 'on' : '' }))
  const leans = Object.entries(say.lean).filter(([axis]) => weights[axis]).map(([axis, [low, high]]) => (weights[axis] > 0 ? high : low))
  const list = make('ul', {}, ...picks.map((one, i) => drawPick(one, i, counted)).reverse())
  at('why').replaceChildren(make('h2', { id: 'whyTitle', textContent: say.why }), steps,
    make('p', { className: 'small', textContent: say.count(counted.size) }),
    make('p', { id: 'lean', textContent: say.seen + (leans.join(say === TEXT.zh ? '，' : ', ') || say.nothing) }),
    picks.length ? list : make('p', { className: 'small', textContent: say.empty }))

  at('foot').replaceChildren(say.foot + ' ', make('a', { href: SOURCE, textContent: say.source }))
}

// 按过的按钮还在就留在那儿，不在了就回到题目上
function run(id, act) {
  act()
  draw()
  if (id) (at(id) ?? at('question')).focus()
}

at('lang').onclick = () => run('lang', () => start(say === TEXT.zh ? TEXT.en : TEXT.zh))
at('again').onclick = () => run('again', () => start())
run('', () => start())
