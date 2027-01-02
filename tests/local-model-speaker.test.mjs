// 经历的正文可能是对方说的。别的口都写着「对方说的」，本机模型这路两头都得说清：
// 给模型看的要写明（提示词里说「日记的我就是问句里的你」，不写明就当成她自己的事了），交回来的也要标 speaker。
import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'
import { createActiveMemory } from '../packages/core/lib/active-memory.js'
import { recallDual } from '../packages/core/lib/dual-recall.js'
import { recallLocal } from '../packages/core/lib/local-recall.js'
import { addExperience } from '../packages/core/lib/self-experience.js'
import { tmpDir } from './_safety.mjs'

const TEXT = '我把铜铃放在窗台上了', THOUGHT = '铜铃响起来像下雨', SAID = '对方说的：'
const NOTE = '标着“对方说的”的那句是对方的话，里面的“我”是对方，不是问句里的“你”。'

// 假的本机模型：照请求的格式答，选第一条；opts 能改引文和选哪一段
async function model(t, { quote = '铜铃放在窗台上', passage = 1, pick = '1' } = {}) {
  const requests = []
  const server = http.createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw)
    requests.push(body.messages.map((m) => m.content).join('\n'))
    const answers = {
      evidence: { quote, verdict: '支持' }, comparison: { actual: '铜铃放在窗台', unsupported: '', verdict: '一致' },
      premise: { slot: '地方', claim: '铜铃放在?', actual: '放在窗台', verdict: '成立', passage },
      event_lookup: { answer: '窗台', event: 1 }, event_witness: { written: '在窗台', comparison: '相符', verdict: '支持', passage },
      reflection_source: { answer: '像下雨', passage: 1 }
    }
    const schema = body.response_format?.json_schema.name
    const content = schema ? JSON.stringify(answers[schema]) : body.grammar?.includes('AB') ? 'B' : pick
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content }, logprobs: { content: [{ logprob: 0 }] } }] }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  return { port: server.address().port, requests }
}

const AT = { at: '2026-11-18T10:00:00.000Z' }
function library(speaker, more = {}) {
  const dir = tmpDir('model-speaker-')
  const { id } = addExperience(dir, { text: TEXT, thought: THOUGHT, state: { ...AT, ...(speaker ? { speaker } : {}) }, ...more })
  return { dir, id }
}
const embed = async (texts) => texts.map(() => [1, 0])
const ASK = '铃铛搁在哪里了', PLAIN = '铜铃放在哪里'
const ways = {
  grounded: (dir, port) => recallLocal(dir, ASK, { port, review: 'grounded', context: '铜铃' }),
  contrast: (dir, port) => recallLocal(dir, ASK, { port, review: 'contrast', context: '铜铃' }),
  premise: (dir, port) => recallLocal(dir, '谁把铜铃搁着', { port, review: 'premise' }),
  event: (dir, port) => recallLocal(dir, PLAIN, { port, review: 'event' }),
  '第二机会': (dir, port) => recallLocal(dir, '叮当作响的小饰物搁哪儿', { port, review: 'premise', deep: true }),
  dual: (dir, port) => recallDual(dir, PLAIN, { port, embed, deep: false }),
  'dual 先走经历那路': (dir, port) => recallDual(dir, PLAIN, { port, embed })
}

for (const [name, ask] of Object.entries(ways)) test('对方说的那句，给模型看的写明，交回来的标上：' + name, async (t) => {
  const theirs = library('user'), hers = library(), assistant = library('assistant')
  const a = await model(t), b = await model(t), c = await model(t)
  const got = await ask(theirs.dir, a.port), plain = await ask(hers.dir, b.port)
  assert.equal(plain.items[0]?.passages[0].source, 'then.text', JSON.stringify(plain))
  assert.equal('speaker' in plain.items[0], false)
  assert.equal(got.items[0].speaker, 'user')
  assert.equal(got.items[0].passages[0].text.includes('对方'), false)
  const same = ({ id, speaker, passages, ...rest }) => ({ ...rest, passages: passages.map(({ at, ...p }) => p) }) // 两份库不是同一毫秒写的
  assert.deepEqual(same(got.items[0]), same(plain.items[0]))
  // 每次给模型看到那句，前头都写着；别的一个字不差，没标的跟从前一样
  const seen = a.requests.filter((x) => x.includes(TEXT.slice(0, 8)))
  assert.ok(seen.length)
  for (const x of seen) {
    assert.ok(x.startsWith(NOTE), x.slice(0, 80))
    assert.equal(x.split(TEXT.slice(0, 8)).length, x.split(SAID + TEXT.slice(0, 8)).length, x)
  }
  const strip = (x) => x.replace(NOTE, '').replaceAll(SAID, '')
  assert.deepEqual(a.requests.map(strip), b.requests)
  assert.ok(!b.requests.join('').includes('对方说的：'))
  // 自己说的（assistant）不是对方说的
  assert.equal('speaker' in (await ask(assistant.dir, c.port)).items[0], false)
  assert.deepEqual(c.requests, b.requests)
})

test('照规则直接对上的（verified），也标 speaker', async (t) => {
  const theirs = library('user'), hers = library(), { port } = await model(t)
  const ask = (dir) => recallLocal(dir, PLAIN, { port, review: 'grounded' })
  const [got] = (await ask(theirs.dir)).items, [plain] = (await ask(hers.dir)).items
  assert.deepEqual([got.method, got.speaker], ['verified', 'user'])
  assert.deepEqual([plain.method, 'speaker' in plain], ['verified', false])
  // 对上的是她自己的想法，不标
  const [thought] = (await recallLocal(theirs.dir, '铜铃响起来像什么', { port, review: 'grounded' })).items
  assert.deepEqual([thought.passages[0].source, 'speaker' in thought], ['then.thought', false])
})

test('模型把「对方说的：」也抄进引文：照样对得上原文，交回来的引文里没有这几个字', async (t) => {
  const { dir } = library('user'), { port } = await model(t, { quote: SAID + TEXT })
  const out = await ways.grounded(dir, port)
  assert.deepEqual(out.items[0]?.passages, [{ source: 'then.text', text: TEXT }])
  // 只抄了这几个字，等于没引
  const empty = await model(t, { quote: SAID })
  assert.deepEqual((await ways.grounded(dir, empty.port)).items, [])
})

test('递的是她自己的想法，不标成对方说的', async (t) => {
  const { dir } = library('user')
  const { port } = await model(t, { passage: 2 })
  for (const ask of [ways.premise, ways.event]) {
    const [item] = (await ask(dir, port)).items
    assert.equal(item.passages[0].source, 'then.thought')
    assert.equal('speaker' in item, false)
  }
  const then = await model(t)
  const [item] = (await recallDual(dir, '铜铃放在窗台时觉得像什么', { port: then.port, embed, layer: 'then' })).items
  assert.deepEqual([item.passages[0].text, 'speaker' in item], [THOUGHT, false])
  // 背景里那句是对方说的，也要写明
  assert.ok(then.requests.every((x) => x.includes(SAID + TEXT)), then.requests.join('\n'))
})

test('当前回合想起的（memory_attention）：原话是对方说的就写明，想法和待办照旧', async (t) => {
  const on = async (speaker, options = {}, answers = {}, more) => {
    const { dir } = library(speaker, more), { port } = await model(t, answers)
    return createActiveMemory(dir, { chatKey: 'local:owner', allows: () => true, port, embed, ...options })
  }
  const ask = { turn: 1, trigger: 'message', text: PLAIN }
  const zh = await (await on('user'))(ask)
  assert.ok(zh.block.startsWith('相关经历的原文，对方说的：' + TEXT), zh.block)
  assert.equal(zh.speaker, 'user')
  const en = await (await on('user', { lang: 'en' }))(ask)
  assert.ok(en.block.startsWith('Original text of a related experience. The user said: ' + TEXT), en.block)
  const own = await (await on())(ask)
  assert.ok(own.block.startsWith('相关经历的原文：' + TEXT), own.block)
  assert.equal('speaker' in own, false)
  const thought = await (await on('user', {}, { passage: 2 }))(ask)
  assert.ok(thought.block.startsWith('我记录过的想法或感受：' + THOUGHT), thought.block)
  assert.equal('speaker' in thought, false)
  const todo = await (await on('user', {}, {}, { unfinished: '给铜铃换根绳子' }))({ turn: 1, trigger: 'wake' })
  assert.ok(todo.block.startsWith('我先前记下的未完事项：给铜铃换根绳子'), todo.block)
  assert.equal('speaker' in todo, false)
})
