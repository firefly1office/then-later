// 没写存哪儿，命令行就在 ./data 新开一个库；主目录默认库里要是已经有记忆，得当场说一声，
// 不然下回只看得见刚写的这条，像是以前的全没了。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { addExperience } from '../packages/core/lib/self-experience.js'
import { invoke } from './_cli.mjs'
import { tmpDir } from './_safety.mjs'

const libraryOf = (data) => path.join(data, 'plugin-data', 'biomimetic-memory')

function place(t, { remembered = true } = {}) {
  const home = tmpDir('home-'), work = tmpDir('work-')
  const keys = ['HOME', 'USERPROFILE', 'THEN_LATER_DATA_DIR', 'WHALE_DATA_DIR']
  const saved = { cwd: process.cwd(), env: keys.map((k) => [k, process.env[k]]) }
  t.after(() => {
    process.chdir(saved.cwd)
    for (const [k, v] of saved.env) if (v === undefined) delete process.env[k]; else process.env[k] = v
  })
  Object.assign(process.env, { HOME: home, USERPROFILE: home })
  delete process.env.THEN_LATER_DATA_DIR
  delete process.env.WHALE_DATA_DIR
  process.chdir(work)
  const main = path.join(home, '.then-later', 'data')
  if (remembered) addExperience(libraryOf(main), { text: '阿柚教我认北斗七星' })
  return { main, here: path.join(process.cwd(), 'data') }
}

test('新开一个库时说清主目录那份还在、怎么用它；只说这一次', async (t) => {
  const { main, here } = place(t)
  const first = await invoke(['write', '--text', '试着记一句', '--lang', 'zh'])
  assert.ok(first.warning.includes(here) && first.warning.includes('--data "' + main + '"'), first.warning)
  assert.equal((await invoke(['write', '--text', '再记一句', '--lang', 'zh'])).warning, undefined)
  // 照它说的加上 --data，看到的就是以前那份
  const old = await invoke(['read', '--data', main, '--lang', 'zh'])
  assert.deepEqual(old.items.map((x) => x.text), ['阿柚教我认北斗七星'])
})

test('英文只有英文；抽屉里的第一条也算新开', async (t) => {
  const { main } = place(t)
  const left = await invoke(['unsaid', 'leave', '--chat', 'local:owner', '--kind', 'draft', '--text', 'not yet', '--lang', 'en'])
  assert.ok(left.warning.includes('--data "' + main + '"'), JSON.stringify(left))
  assert.doesNotMatch(left.warning.replaceAll(main, '').replaceAll(process.cwd(), ''), /[\u3400-\u9fff]/)
})

// MCP 没写目录时，看见 data/plugin-data 就用这里，不管里面有没有记忆
for (const args of [['waking'], ['prompt', 'set', '--text', '说话短一点'], ['settings', 'set', '--json', '{"note":"x"}']]) {
  test('没写记忆、只建出了文件夹也要说：' + args.join(' '), async (t) => {
    const { main } = place(t)
    const out = await invoke([...args, '--lang', 'zh'])
    assert.ok(fs.existsSync(path.join('data', 'plugin-data')))
    assert.ok(out.warning?.includes('--data "' + main + '"'), JSON.stringify(out))
  })
}

test('写明了目录的、主目录没有记忆的、没写成的、只是看看的，都不多说', async (t) => {
  const { main } = place(t)
  const named = tmpDir('named-')
  assert.equal((await invoke(['write', '--text', '写明的', '--data', named])).warning, undefined)
  process.env.THEN_LATER_DATA_DIR = tmpDir('env-')
  assert.equal((await invoke(['write', '--text', '环境里写明的'])).warning, undefined)
  delete process.env.THEN_LATER_DATA_DIR
  assert.equal((await invoke(['write', '--text', '  '], 1)).warning, undefined)
  for (const look of [['read'], ['waking', '--peek', 'true'], ['prompt', 'get'], ['prompt', 'history']]) assert.doesNotMatch((await invoke([...look, '--lang', 'zh'])).warning, /新开/)
  assert.equal(fs.existsSync('data'), false)
  fs.rmSync(path.dirname(main), { recursive: true })
  assert.equal((await invoke(['write', '--text', '第一次用'])).warning, undefined)
})
