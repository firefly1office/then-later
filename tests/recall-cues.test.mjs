// 夹具里的卡片按东八区写着时刻；别的机器（CI 是 UTC）上也得比得上
process.env.TZ = 'Asia/Shanghai'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { addExperience, loadAll, recall, renderTwoPart, setSealed } from '../packages/core/lib/self-experience.js'
import { cueList, cuesOf } from '../packages/core/lib/recall-cues.js'
import { surface } from '../packages/core/lib/injection.js'
import { projectRecord } from '../packages/core/lib/search-core.js'
import { searchMemory } from '../packages/core/lib/memory-search.js'
import { buildTools, createServer, parseArgs } from '../packages/core/bin/mcp.mjs'
import { tmp, writeStore, rec } from './_memory-search-helpers.mjs'

const at = '2025-08-01T08:00:00.000Z'
const row = (id, text, recallCues) => ({ id, at, day: at.slice(0, 10), source: 'chat', kind: '其它', weight: 'normal',
  then: { text, scene: '', thought: '', feeling: [], quote: null, state: { at, ...(recallCues ? { recallCues } : {}) } }, later: [], status: 'kept' })

test('写入核线索：去空白、去重、按码点数；不用和 unfinished 一起写', (t) => {
  const dir = tmp(t)
  const row = addExperience(dir, { text: '对头孢过敏', recallCues: ['  嗓子疼，去打个针  ', '嗓子疼，去打个针', '医生开消炎药'] })
  assert.deepEqual(row.then.state.recallCues, ['嗓子疼，去打个针', '医生开消炎药'])
  assert.equal(row.then.unfinished, '')
  for (const value of [undefined, null, [], [''], ['  ', null]]) {
    const other = addExperience(dir, { text: '普通一件', recallCues: value })
    assert.equal('recallCues' in other.then.state, false)
  }
  for (const value of ['不是数组', [3], ['一'], ['x'.repeat(121)], ['有\n换行'], ['有\u0000控制'], Array(6).fill(0).map((_, i) => '第' + i + '句')]) {
    assert.throws(() => addExperience(dir, { text: '不写进去', recallCues: value }), /recallCues/)
  }
  assert.throws(() => addExperience(dir, { text: '不写进去', recallCues: ['开消炎药', '', '嗓子疼\n去打针'] }), /item 3[^]*第 3 句[^]*这次没写/)
  assert.throws(() => addExperience(dir, { text: '不写进去', recallCues: Array(6).fill(0).map((_, i) => '第' + i + '句') }), /最多 5 句[^]*这次没写/)
  const emoji = '😀'.repeat(120)
  assert.equal(addExperience(dir, { text: '码点上限', recallCues: [emoji] }).then.state.recallCues[0], emoji)
})

test('一列写成了一个字符串：编号清单、带引号的一列，用换行、竖线、分号隔开的，都拆成一句一句；数字本来就是话里的不动', () => {
  const two = ['发烧了怎么办', '要不要去打针']
  for (const given of ['1. 发烧了怎么办\n2. 要不要去打针', '1、发烧了怎么办\r\n\r\n2、要不要去打针\n', '（1）发烧了怎么办；（2）要不要去打针', '①发烧了怎么办\n②要不要去打针',
    '- 发烧了怎么办\n- 要不要去打针', '• 发烧了怎么办\n• 要不要去打针', "['发烧了怎么办', '要不要去打针']", "[ '发烧了怎么办', \"要不要去打针\", ]", '["发烧了怎么办","要不要去打针"]',
    '发烧了怎么办；要不要去打针', '发烧了怎么办;要不要去打针;', '发烧了怎么办｜要不要去打针', '|发烧了怎么办||要不要去打针|']) assert.deepEqual(cueList(given), two, given)
  assert.deepEqual(cueList(['1. 发烧了怎么办', '', '2. 要不要去打针']), ['发烧了怎么办', '', '要不要去打针'])
  assert.deepEqual(cueList("['I\\'m locked out', \"don't wait\", None]"), ["I'm locked out", "don't wait", ''])
  for (const given of ['1.5 倍速太快了', '10:30 去打针', '1、2 号线停了', '3. 楼漏水了', '-5 度要加衣服', '嗓子疼、发烧了，去打针', '[急] 去打针', "['没写完"]) assert.deepEqual(cueList(given), [given])
  for (const given of [['10. 发烧了怎么办'], ['1. 发烧了怎么办', '要不要去打针'], ['发烧了；去打针'], [3, { cue: '疼' }]]) assert.deepEqual(cueList(given), given)
  assert.deepEqual([cueList('[]'), cueList(' '), cueList(undefined), cueList(7), cueList([null, '疼得厉害'])], [[], [], undefined, 7, ['', '疼得厉害']])
  const started = performance.now()
  for (const given of ["['a'" + ' '.repeat(100000) + 'x]', '[' + "'a',".repeat(50000) + 'x]', "['" + '\\'.repeat(100000) + ']']) cueList(given)
  assert.ok(performance.now() - started < 3000)
})

test('命令行：多写的 | 不要紧，句子照样分开；用不了的说第几句，这次没写', (t) => {
  const data = tmp(t)
  const cli = fileURLToPath(new URL('../packages/core/bin/memory-cli.mjs', import.meta.url))
  const write = (cues) => spawnSync(process.execPath, [cli, 'write', '--data', data, '--lang', 'zh', '--text', '对头孢过敏', '--recall-cues', cues], { encoding: 'utf8' })
  const kept = () => loadAll(path.join(data, 'plugin-data', 'biomimetic-memory')).map(row => cuesOf(row))
  for (const cues of ['嗓子疼去打针 | 开消炎药|', '|嗓子疼去打针||开消炎药', '|', '嗓子疼去打针｜开消炎药']) assert.equal(write(cues).status, 0, cues)
  assert.deepEqual(kept(), [['嗓子疼去打针', '开消炎药'], ['嗓子疼去打针', '开消炎药'], [], ['嗓子疼去打针', '开消炎药']])
  const bad = write('嗓子疼去打针|药')
  assert.notEqual(bad.status, 0)
  assert.match(bad.stdout + bad.stderr, /第 2 句[^]*这次没写/)
  assert.equal(kept().length, 4)
})

test('MCP：线索写成一个字符串也收，JSON 列表、换行、| 隔开的分句，空的略过；用不了的说第几句、可以先不填', async (t) => {
  const data = tmp(t)
  const handle = createServer(parseArgs(['--data', data, '--owner', 'true', '--lang', 'zh', '--similar-check', 'false']))
  const write = async (recallCues) => (await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'memory_write', arguments: { text: '对头孢过敏', recallCues } } })).result.structuredContent
  const kept = () => cuesOf(loadAll(path.join(data, 'plugin-data', 'biomimetic-memory')).at(-1))
  for (const [given, want] of [['嗓子疼，去打针', ['嗓子疼，去打针']], ['嗓子疼去打针\n开消炎药\n', ['嗓子疼去打针', '开消炎药']], ['嗓子疼去打针|开消炎药', ['嗓子疼去打针', '开消炎药']],
    ['["嗓子疼去打针", "", "开消炎药"]', ['嗓子疼去打针', '开消炎药']], ['1. 嗓子疼去打针\n2. 开消炎药', ['嗓子疼去打针', '开消炎药']], ['', []], [['嗓子疼去打针', '', null], ['嗓子疼去打针']]]) {
    assert.equal((await write(given)).ok, true, JSON.stringify(given))
    assert.deepEqual(kept(), want)
  }
  for (const [given, which] of [[['嗓子疼去打针', '', '药'], /第 3 句/], [['嗓子疼去打针', 20270102], /第 2 句/], [[{ cue: '嗓子疼去打针' }], /第 1 句/],
    ['["嗓子疼去打针", 3]', /第 2 句/], [{ cue: '嗓子疼去打针' }, /一列字符串/], [7, /一列字符串/]]) {
    const bad = await write(given)
    assert.equal(bad.ok, false, JSON.stringify(given))
    assert.match(bad.error, which)
    assert.match(bad.error, /这次没写[^]*先不填/)
  }
})

test('宿主塞坏形状时不抛，只认安全的前五条', () => {
  const row = { then: { state: { recallCues: [null, 3, '  可以用的  ', '', 'x'.repeat(121), '可以用的', '第二句', '第三句', '第四句', '第五句', '第六句'] } } }
  assert.deepEqual(cuesOf(row), ['可以用的', '第二句', '第三句', '第四句', '第五句'])
  for (const row of [null, {}, { then: null }, { then: { state: { recallCues: '一句话' } } }]) assert.deepEqual(cuesOf(row), [])
})

test('投影分开放；只有线索能对上，展示、回执和搜索正文都没有线索原文', (t) => {
  const dir = tmp(t)
  const row = addExperience(dir, { text: '对头孢过敏', recallCues: ['injection throat', '暗号紫隼'] })
  const projected = projectRecord(row)
  assert.equal(projected.hasContent, true)
  assert.deepEqual(projected.cues.map(x => [x.kind, x.text]), [['recallCue', 'injection throat'], ['recallCue', '暗号紫隼']])
  assert.ok(projected.fields.every(x => x.kind !== 'recallCue'))
  const query = 'injection throat today'
  const [hit] = recall(dir, query, { ranker: 'related' })
  assert.equal(hit.id, row.id)
  assert.equal(hit.foundBy, 'cue')
  assert.equal('via' in hit, false, 'via 留给图扩展补进来的那几条')
  assert.deepEqual(hit.matchedIn, ['cue'])
  const answer = surface(dir, { chatKey: 'local:owner', text: query, ranker: 'related' })
  assert.equal(answer.id, row.id)
  assert.equal(answer.via, 'cue')
  assert.ok(answer.block.includes('对头孢过敏'))
  for (const text of [answer.block, renderTwoPart(hit), searchMemory(dir, query, { allows: () => true }).text]) {
    assert.ok(!text.includes('injection throat') && !text.includes('暗号紫隼'))
  }
  for (const profile of ['full', 'compact']) {
    const tool = buildTools({ mem: dir, data: dir, lang: 'zh', profile, similarCheck: false }).find(x => x.name === 'memory_write')
    assert.ok(tool.inputSchema.properties.recallCues)
    const receipt = tool.run({ text: '另一件', recallCues: ['绝不回显暗号'] })
    assert.equal(receipt.ok, true)
    assert.ok(!JSON.stringify(receipt).includes('绝不回显暗号'))
  }
})

test('原文一个词、线索一个词不能凑成两个证据', (t) => {
  const dir = writeStore(tmp(t), { exp: [row('mixed', 'marble', ['otter'])] })
  assert.deepEqual(recall(dir, 'marble otter cedar', { ranker: 'related' }), [])
  assert.equal(surface(dir, { chatKey: 'local:owner', text: 'marble otter cedar', ranker: 'related' }).reason, 'no-hit')
})

// 二十几件跟线索不沾边的
const others = ['陶罐', '口琴', '雨靴', '台历', '铜铃', '毛毡'].flatMap((thing, i) => [0, 1, 2, 3].map(n => row('other' + i + n, '把第' + n + '个' + thing + '搬到了阁楼，擦了好几遍。')))

test('线索整句听见了就想得起来，哪怕只对上一个词；标点、空格、大小写、全半角不同都算', (t) => {
  const dir = writeStore(tmp(t), { exp: [
    row('key', '花盆底下还有一把。', ['钥匙呢', '进不了门', 'locked out']),
    row('allergy', '对头孢过敏。', ['嗓子疼，去打个针', '发烧了怎么办']), ...others] })
  const heard = { 钥匙呢: 'key', '我的钥匙呢？？': 'key', '完了，进不了门。': 'key', 'Ｌocked  OUT!': 'key',
    '嗓子疼 去打个针': 'allergy', '发烧了怎么办…': 'allergy', '医生刚才问我要不要紧，我说嗓子疼去打个针就行': 'allergy' }
  for (const [text, id] of Object.entries(heard)) {
    assert.deepEqual(recall(dir, text, { ranker: 'related' }).map(hit => [hit.id, hit.foundBy]), [[id, 'cue']], text)
    const answer = surface(dir, { chatKey: 'local:owner', text, ranker: 'related', unsure: true })
    assert.deepEqual([answer.id, answer.via, answer.unsure], [id, 'cue', undefined], text)
  }
})

test('短线索夹在长句里、只剩虚词、英文只碰上半个词：不算整句听见', (t) => {
  const dir = writeStore(tmp(t), { exp: [row('trip', '想看一回雪山。', ['去哪儿', '那个怎么样', '钥匙']), row('art', 'She paints on Sundays.', ['art class']), ...others] })
  for (const text of ['你昨天晚上电话也不接到底去哪儿了呀', '那个怎么样', '钥匙', 'the start classes are full']) {
    assert.deepEqual(recall(dir, text, { ranker: 'related' }), [], text)
  }
})

test('头名只沾到一个词、没过关：后头整句听见的照样给，别的不跟着给；头名过了关，先后不变', (t) => {
  const dir = writeStore(tmp(t), { exp: [row('boots', '雨靴雨靴', undefined), row('key', '花盆底下还有一把。', ['钥匙呢']), row('walk', '钥匙扣是蓝色的。', undefined), ...others] })
  assert.deepEqual(recall(dir, '钥匙呢，雨靴', { ranker: 'related' }).map(hit => hit.id), ['key'])
  const more = writeStore(tmp(t), { exp: [row('walk', '昨天去西山徒步，走到半山腰下雨了。', undefined), row('key', '花盆底下还有一把。', ['钥匙呢']), ...others] })
  assert.deepEqual(recall(more, '昨天去西山徒步下雨了。钥匙呢', { ranker: 'related' }).map(hit => hit.id), ['walk', 'key'])
})

test('留的是「现在怎么办」这类套话，别人聊别的事说到它不算听见；话里有实在的词，夹在长句里也算', (t) => {
  const dir = writeStore(tmp(t), { exp: [
    row('allergy', '对头孢过敏。', ['现在怎么办', '发烧了怎么办', 'can I take this', 'he has a fever']),
    row('key', '花盆底下还有一把。', ['我该怎么办', '我不想去了', '你在干什么呢']), row('soup', '锅里留了粥。', ['饿了吗', '是不是病了']), ...others] })
  const ask = (text) => {
    const ids = recall(dir, text, { ranker: 'related' }).map(hit => hit.id)
    assert.equal(surface(dir, { chatKey: 'local:owner', text, ranker: 'related' }).id, ids[0], text)
    return ids
  }
  for (const text of ['我的论文明天就要交了一个字没写，你说我现在怎么办啊', '快递寄丢了客服也不理人，那现在怎么办呢', '现在怎么办',
    '跟室友因为洗碗的事吵了一架，我该怎么办才能跟她和好', '怎么哄她都不理我，我该怎么办',
    'Can I take this Friday off to visit my parents?', '你在干什么呢', '你说我妈昨天晚上一直咳嗽是不是病了要不要去看看']) assert.deepEqual(ask(text), [], text)
  for (const text of ['孩子昨天半夜突然发烧了怎么办才好啊', "Tom called, he has a fever and we're out of medicine"]) assert.deepEqual(ask(text), ['allergy'], text)
  assert.deepEqual(ask('算了，我不想去了'), ['key'], '天天说的字凑成的，占住那一小句才算')
  for (const text of ['饿了吗', '在吗？饿了吗', '她今天怪怪的，是不是病了']) assert.deepEqual(ask(text), ['soup'], text + '：实在的字只有一个，也是占住才算')
})

// 第 1 天约好，第 3 天取消；when 是 8 月几号，who 是跟谁
const on = (one, when, who) => { const at = `2025-08-${String(when).padStart(2, '0')}T08:00:00.000Z`; return { ...one, at, day: at.slice(0, 10), then: { ...one.then, state: { ...one.then.state, at, ...(who ? { personId: who } : {}) } } } }

test('约好的那件是线索听见了才想起来的，后来取消的那条也一起给，问句说得再长也一样', (t) => {
  const plan = on(row('plan', '跟小林约好周六一起去西山爬山', ['周六去西山吗', '还去西山吗']), 1)
  const pairs = {
    'off': ['小林扭伤了脚，周六去西山爬山取消了', ['对了，周六去西山吗？我看看要不要带水', '带水吗？还去西山吗', '周六去西山吗']],
    'short': ['周六西山去不成了', ['对了，周六去西山吗？我看看要不要带水', '带水吗？还去西山吗']]
  }
  for (const [id, [text, asks]] of Object.entries(pairs)) {
    const dir = writeStore(tmp(t), { exp: [row('water', '带水带水带水带水'), plan, on(row(id, text), 3), on(row('noodle', '上回在西山脚下吃了碗面'), 4), ...others] })
    for (const query of asks) {
      assert.deepEqual(recall(dir, query, { ranker: 'related', limit: 9 }).map(hit => hit.id), ['plan', id], query)
      const answer = surface(dir, { chatKey: 'local:owner', text: query, ranker: 'related' })
      assert.deepEqual([answer.id, answer.also], ['plan', [id]], query)
      assert.ok(answer.block.indexOf('约好周六') < answer.block.indexOf(text), query)
    }
  }
})

test('跟着给的只有后来的、同一批人的：更早的、跟别人的、只沾到一个地名的都不带', (t) => {
  const plan = on(row('plan', '跟小林约好周六一起去西山爬山', ['周六去西山吗']), 5)
  const dir = writeStore(tmp(t), { exp: [row('water', '带水带水带水带水'), plan,
    on(row('before', '周六西山下雨了'), 3), on(row('other', '周六西山去不成了'), 7, '阿周'), on(row('noodle', '在西山脚下吃了碗面'), 8), ...others] })
  for (const query of ['对了，周六去西山吗？我看看要不要带水', '带水吗？周六去西山吗']) {
    const answer = surface(dir, { chatKey: 'local:owner', text: query, ranker: 'related' })
    assert.deepEqual([answer.id, answer.also], ['plan', undefined], query)
  }
})

test('只靠线索想起来、问句里一个原话的词都没有：取消的那条也紧跟着给，别的约不挤掉它', (t) => {
  const pairs = {
    周末有什么安排: ['约好周六和小林去西山爬山', '小林扭伤了脚，周六去西山爬山取消了', ['周末有什么安排', '周末有什么安排？', '这周末有什么安排']],
    要不要带泳衣: ['答应小雨下周去青岛看海', '青岛不去了，小雨要加班', ['要不要带泳衣', '要不要带泳衣呢']],
    晚上吃什么: ['订了今晚七点的海底捞', '海底捞那桌退掉了', ['晚上吃什么']]
  }
  for (const [cue, [text, off, asks]] of Object.entries(pairs)) {
    const plan = on(row('plan', text, [cue]), 1), gone = on(row('off', off), 3)
    const dir = writeStore(tmp(t), { exp: [plan, on(row('cat', '楼下的猫生了三只小猫'), 4), gone, ...others] })
    for (const query of asks) {
      const answer = surface(dir, { chatKey: 'local:owner', text: query, ranker: 'related' })
      assert.deepEqual([answer.id, answer.also, answer.via], ['plan', ['off'], 'cue'], query)
      assert.ok(answer.block.indexOf(text) < answer.block.indexOf(off), query)
      assert.deepEqual(recall(dir, query, { ranker: 'related', limit: 9 }).map(hit => [hit.id, hit.matchedIn]), [['plan', ['cue']], ['off', []]], query)
    }
    // 听见的不止一件：取消那条紧跟着自己那件，不排到最后让条数挤掉
    const more = writeStore(tmp(t), { exp: [plan, gone, on(row('tea', '跟阿梅说好一起喝茶', [cue]), 2), on(row('walk', '答应陪爸爸散步', [cue]), 2), ...others] })
    const ids = recall(more, cue, { ranker: 'related', limit: 4 }).map(hit => hit.id)
    assert.deepEqual([...ids].sort(), ['off', 'plan', 'tea', 'walk'])
    assert.equal(ids.indexOf('off'), ids.indexOf('plan') + 1, ids.join())
    // 只翻跟某个人的时，条数卡在两条也不丢
    const his = writeStore(tmp(t), { exp: [on(plan, 1, '小林'), on(gone, 3, '小林'), ...others] })
    assert.deepEqual(recall(his, cue, { ranker: 'related', limit: 2, personId: '小林' }).map(hit => hit.id).sort(), ['off', 'plan'])
  }
})

test('后来说起它的不止一件：先给写着取消、改期的，再给最近的；更早的、跟别人的、助手说的、封存了的都不带', (t) => {
  const plan = on(row('plan', '约好周六和小林去西山爬山', ['周末有什么安排']), 5)
  const said = on(row('said', '周六去西山爬山取消了吧'), 9)
  said.then.state.speaker = 'assistant'
  const dir = writeStore(tmp(t), { exp: [on(row('before', '想和小林去西山爬山'), 3), on(row('water', '给周六去西山爬山买了水'), 6), on(row('off', '周六去西山爬山取消了'), 7),
    on(row('other', '周六去西山爬山取消了'), 8, '阿周'), said, on(row('noodle', '在西山脚下吃了碗面'), 10), plan, ...others] })
  const answer = surface(dir, { chatKey: 'local:owner', text: '周末有什么安排', ranker: 'related' })
  assert.deepEqual([answer.id, answer.also], ['plan', ['off']])
  assert.deepEqual(recall(dir, '周末有什么安排', { ranker: 'related', limit: 9 }).map(hit => hit.id), ['plan', 'off', 'water'])
  assert.ok(setSealed(dir, { id: 'off', sealed: true }).ok)
  assert.deepEqual(surface(dir, { chatKey: 'local:owner', text: '周末有什么安排', ranker: 'related' }).also, ['water'])
  // 取消以后还写过别的，照样先给取消那条，最近说起的也跟着；两回都改过的给后一回
  const text = { off: '周六去西山爬山取消了', photo: '翻到上回和小林去西山爬山的照片', again: '和小林说好西山爬山改到下个月' }
  const order = (...days) => surface(writeStore(tmp(t), { exp: [plan, ...days.map((id, i) => on(row(id, text[id]), 7 + i)), ...others] }), { chatKey: 'local:owner', text: '周末有什么安排', ranker: 'related' }).also
  assert.deepEqual(order('off', 'photo'), ['off', 'photo'])
  assert.deepEqual(order('off', 'again', 'photo'), ['again', 'photo'])
  assert.deepEqual(order('photo'), ['photo'])
})

test('取消的那条只有短短一句：除了「取消了」这几个字，说的全是约好的那件，共用一个词也认', (t) => {
  const plans = [
    ['约好周六和小林去西山爬山', '周末有什么安排',
      ['爬山取消了', '取消了爬山', '西山不去了', '不去西山了', '下雨，爬山推迟到下周', '爬山改天再约', '不去西山改去香山了', '爬山照旧', '下雨，不爬山了', '小林脚崴了，爬不了山了', '小林说不爬山了', '爬山先不去了', '没去爬山'],
      ['小林周六请我吃饭', '小林不吃辣', '还没去过西山的寺庙', '小林取消了订单', '周六的聚餐取消了', '小林的生日会取消了', '今天的会取消了', '周日的课改到周六了', '小林不来上班了']],
    ['明天早上九点去医院复查', '明天几点出门', ['复查改到下周三了', '不用去复查了'], ['医院的停车费退了', '早上九点开了个会']],
    ['Dinner with Tom on Friday at the new ramen place', 'any plans this week',
      ['Dinner is cancelled', 'Called off the dinner', 'Dinner got pushed to next week', 'Not going to the ramen place after all'], ['Tom cancelled his gym membership', 'The Friday meeting was cancelled', 'Tom came back on Friday']]
  ]
  for (const [text, cue, same, others2] of plans) for (const [list, also] of [[same, ['next']], [others2, undefined]]) for (const next of list) {
    const dir = writeStore(tmp(t), { exp: [on(row('plan', text, [cue]), 1), on(row('next', next), 3), ...others] })
    const answer = surface(dir, { chatKey: 'local:owner', text: cue, ranker: 'related' })
    assert.deepEqual([answer.id, answer.also], ['plan', also], next)
  }
})

test('取消以后又约回来的，给最新那条；别的事也取消了、记得更晚，不挤掉它自己那条', (t) => {
  const give = (cue, ...texts) => {
    const dir = writeStore(tmp(t), { exp: [...texts.map((text, i) => on(row('r' + i, text, i ? undefined : [cue]), 1 + 2 * i)), ...others] })
    const answer = surface(dir, { chatKey: 'local:owner', text: cue, ranker: 'related' })
    assert.equal(answer.id, 'r0')
    return texts[Number(answer.also[0].slice(1))]
  }
  const plan = '约好周六和小林去西山爬山', off = '小林扭伤了脚，周六去西山爬山取消了'
  for (const again of ['小林脚好了，周六照常去西山爬山', '又跟小林说好周六去西山爬山', '又约好了和小林去西山爬山', '爬山照旧']) assert.equal(give('周末有什么安排', plan, off, again), again)
  assert.equal(give('any plans for the weekend', 'Agreed to hike Blue Ridge with Lin on Saturday', 'The Blue Ridge hike with Lin on Saturday is cancelled', 'Lin feels better, the Blue Ridge hike on Saturday is back on'), 'Lin feels better, the Blue Ridge hike on Saturday is back on')
  for (const short of [off, '爬山取消了']) assert.equal(give('周末有什么安排', plan, short, '小林周六看牙取消了'), short)
  // 取消以后只是又提起过，还是给取消那条；只对上哪天、跟谁、在哪儿的闲话，说得再像也不挤掉它
  for (const aside of ['跟小林聊起周六去西山爬山那回，挺可惜', '小林不在，门锁着', '小林说不用，自己带了饭', '周六没去，在家睡了一天', '西山没去过，听说很好看', '小林改去北京上学了', '小林恢复了，能上班了',
    '周六照常，店里不休息', '小林去不了，要值班', '小林不去了，健身卡转给我了', '小林又约好了，这回是理发']) assert.equal(give('周末有什么安排', plan, off, aside), off, aside)
  const hike = ['Agreed to hike Blue Ridge with Lin on Saturday', 'Lin sprained an ankle, so the Blue Ridge hike on Saturday is cancelled']
  for (const aside of ['Lin moved to Boston', 'Lin said no, she brought her own lunch', 'Saturday is back on, the gym is open', 'Lin cancelled, the gym card that is']) assert.equal(give('any plans for the weekend', ...hike, aside), hike[1], aside)
})

test('取消以后又约回来，写法认不出来的：取消那条和最近那条都给，按先后摆，一天里不重复', (t) => {
  const texts = { plan: '约好周六和小林去西山爬山', off: '小林扭伤了脚，周六去西山爬山取消了', water: '给周六去西山爬山备了水', again: '小林脚好多了，周六又能去西山爬山了' }
  const dir = writeStore(tmp(t), { exp: [on(row('plan', texts.plan, ['周末有什么安排']), 1), on(row('off', texts.off), 3), on(row('water', texts.water), 2), on(row('again', texts.again), 5), ...others] })
  const seen = {}, ask = (more = {}) => surface(dir, { chatKey: 'local:owner', text: '周末有什么安排', ranker: 'related', seen, ...more })
  const answer = ask()
  assert.deepEqual([answer.id, answer.also], ['plan', ['off', 'again']])
  const places = ['plan', 'off', 'again'].map(id => answer.block.indexOf(texts[id]))
  assert.ok(places[0] >= 0 && places[0] < places[1] && places[1] < places[2], places.join())
  assert.deepEqual(recall(dir, '周末有什么安排', { ranker: 'related', limit: 3 }).map(hit => hit.id), ['plan', 'off', 'again'])
  // 前两条对话里刚说过的，只给新的那条
  const talked = ask({ history: [{ role: 'user', content: texts.plan }, { role: 'assistant', content: texts.off }] })
  assert.deepEqual([talked.id, talked.also], ['again', undefined])
  assert.equal(answer.confirm(), true)
  assert.deepEqual(Object.keys(seen).sort(), ['again', 'off', 'plan'])
  assert.deepEqual(loadAll(dir).filter(x => seen[x.id]).map(x => x.recalls), [1, 1, 1])
  assert.equal(ask().reason, 'recently-shown')
})

test('跟着给的那条，共用的词不够就不认：只共用一个词的、话里大半说别的', (t) => {
  for (const text of ['西山那家面馆取消了外卖', '小林说他表弟的婚礼在海南办，来回机票、酒店、礼金一共花了两万多，累得下飞机就睡了', '下午去把自行车的刹车线换成了新的']) {
    const dir = writeStore(tmp(t), { exp: [on(row('plan', '约好周六和小林去西山爬山', ['周末有什么安排']), 1), on(row('far', text), 3), ...others] })
    assert.deepEqual(surface(dir, { chatKey: 'local:owner', text: '周末有什么安排', ranker: 'related' }).also, undefined, text)
  }
})

test('话里夹着一大段空格，想起来照样快', (t) => {
  const dir = writeStore(tmp(t), { exp: [row('allergy', '对头孢过敏。', ['嗓子疼，去打个针']), ...others] })
  const started = performance.now()
  // 一长串空格里逐个回头找，十万个要半分钟；改好以后是几十毫秒。线放得很宽，不看机器快慢
  const text = '帮我看看这段日志 start' + ' '.repeat(100000) + 'end 嗓子疼去打个针'
  assert.equal(surface(dir, { chatKey: 'local:owner', text, ranker: 'related' }).id, 'allergy')
  assert.ok(performance.now() - started < 8000)
})

test('没线索、没新参数：旧夹具逐字节一致', (t) => {
  const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/recall-cues-baseline.json', import.meta.url), 'utf8'))
  const dir = writeStore(tmp(t), { exp: fixture.rows })
  // 夹具是改之前存的；卡片末句后来从「我不记得」改成「这里没有」，「想起过 0 次」那行后来不摆了，都跟这里要核的无关
  const stable = value => JSON.stringify(value).replace(/- 现在时间：[^\\"]+/g, '- 现在时间：<动态>').replaceAll('没写下的，这里没有。', '没写下的，我不记得。').replaceAll('- 这条被你想起过 0 次\\n', '')
  for (const ranker of ['literal', 'hybrid', 'related']) {
    const now = Date.parse('2026-01-01T00:00:00Z')
    const results = fixture.queries.map(text => {
      const { confirm, ...answer } = surface(dir, { chatKey: 'local:owner', text, ranker, now })
      return answer
    })
    assert.equal(stable(results), stable(fixture.surface[ranker]), 'surface/' + ranker)
  }
  for (const ranker of ['literal', 'hybrid', 'verified', 'embed', 'related']) {
    const results = fixture.queries.map(query => recall(dir, query, { ranker }))
    assert.equal(JSON.stringify(results), JSON.stringify(fixture.recall[ranker]), 'recall/' + ranker)
  }
  const results = fixture.queries.flatMap(query => ['zh', 'en'].map(lang => searchMemory(dir, query, { allows: () => true, lang })))
  assert.equal(JSON.stringify(results), JSON.stringify(fixture.search))
})
