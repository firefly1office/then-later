import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { tmpDir, safeRemove } from './_safety.mjs'

const desk = fileURLToPath(new URL('../packages/desk/', import.meta.url))
const [major, minor] = process.versions.node.split('.').map(Number)
const deskTest = major > 22 || (major === 22 && minor >= 13) ? test : test.skip

test('重装保留两种写法指定的书桌目录', () => {
  const src = fs.readFileSync(path.join(desk, 'setup/setup.mjs'), 'utf8')
  const desired = new Function('path', 'entry', 'defaultData', 'WIN',
    src.slice(src.indexOf('const samePath'), src.indexOf('const sameLaunch')) + 'return desired')(path, 'desk.mjs', 'default', true)
  for (const args of [['--data=我的 稿'], ['--data', '我的 稿']]) {
    assert.deepEqual(desired({ args: ['desk.mjs', ...args] }).args, ['desk.mjs', '--data', '我的 稿'])
  }
})

deskTest('覆盖书桌后授权和时段回到备份当天，回执提醒重新撤销', async (t) => {
  const { createHostEnvironment } = await import('../packages/desk/api.mjs')
  const { exportArchive, importArchive } = await import('../packages/core/lib/archive.js')
  const root = tmpDir('desk-restore-')
  const base = path.join(root, 'desk')
  let env = createHostEnvironment({ base })
  t.after(() => { env.close(); safeRemove(root) })
  const grant = env.issueGrant()
  const { slotRef } = env.scheduler.schedule(grant, { from: env.now() + 30_000, until: env.now() + 50_000 }, 'plan-slot')
  const state = () => [env.registry.get(grant).revoked, env.scheduler.get(slotRef).state]
  env.close()
  const from = exportArchive(base, path.join(root, 'packs')).dir
  env = createHostEnvironment({ base })
  env.scheduler.stop(grant, 'revoked', 'stop-grant')
  assert.deepEqual(state(), [true, 'cancelled'])
  env.close()
  const { warning } = importArchive(from, base, { force: true })
  env = createHostEnvironment({ base })
  assert.deepEqual(state(), [false, 'scheduled'])
  assert.match(warning, /书桌.*授权.*备份.*再撤.*时段/)
  assert.match(warning, /desk.*grant.*revoke.*slot/i)
  const copy = importArchive(from, null, { into: path.join(root, 'copy'), lang: 'en' })
  assert.match(copy.warning, /Desk grants.*Review this copy/)
  assert.doesNotMatch(copy.warning, /书桌/)
})

deskTest('写作中时钟倒退，未决时核验不报匹配', async (t) => {
  const { fixture, invoke } = await reservation(t, true)
  const { admin, env } = fixture
  assert.ok((await invoke('workspace_list', {})).ok)
  env.scheduler.now = () => Date.now() - 10_000
  env.scheduler.tick()
  for (let n = 0; n < 300 && !admin.plan().writerExited; n++) await sleep(100)
  assert.equal(admin.plan().state, 'unresolved')
  assert.equal((await admin.verify()).verdict, 'indeterminate')
})

deskTest('作品库读不了时不留下无人收尾的回合', async (t) => {
  const { fixture, invoke } = await reservation(t, true)
  const file = path.join(fixture.env.cfg.root, 'desk.sqlite')
  fs.renameSync(file, file + '.offline')
  assert.equal((await invoke('workspace_list', {})).code, 'storage_error')
  fs.renameSync(file + '.offline', file)
  assert.equal(fixture.admin.plan().state, 'closed')
  assert.equal(fixture.admin.plan().canSchedule, true)
})

test('两种语言都说明撤回和清空后仍能读旧稿', () => {
  for (const file of ['README.md', 'README.en.md', 'mcp-zh.md', 'mcp.md']) {
    const doc = fs.readFileSync(path.join(desk, file), 'utf8')
    assert.match(doc, /清空正文.*撤回.*旧版.*可读|clearing the text.*withdrawing.*earlier versions.*readable/i, file)
  }
})

test('接入说明区分 JSON 备份和命令行登记', () => {
  for (const file of ['mcp-zh.md', 'mcp.md', 'setup/先看我-README.txt', 'setup/setup.mjs']) {
    const doc = fs.readFileSync(path.join(desk, file), 'utf8')
    assert.match(doc, /JSON.*备份|back(?:s|ed)? up.*JSON/i, file)
    assert.match(doc, /命令行.*不.*备份|without making its own backup|no backup for CLI/i, file)
  }
})

test('MCP 源码说明里的仓库和根包名与当前仓库一致', () => {
  const { name } = JSON.parse(fs.readFileSync(path.join(desk, '../../package.json')))
  for (const file of ['mcp-zh.md', 'mcp.md']) {
    const doc = fs.readFileSync(path.join(desk, file), 'utf8')
    assert.ok(doc.includes('github.com/firefly1office/' + name + '.git'))
    assert.ok(doc.includes('node ' + name + '/packages/desk/mcp.mjs'))
    assert.ok(!doc.includes('whale-memory-core'))
  }
})

test('MCP 两份说明都交代重启后的重试和核验边界', () => {
  for (const file of ['mcp-zh.md', 'mcp.md']) {
    const doc = fs.readFileSync(path.join(desk, file), 'utf8')
    assert.match(doc, /operation_conflict/)
    assert.match(doc, /no_writer/)
    assert.match(doc, /不要把数据目录放在程序安装目录里|outside the installation directory/i)
  }
})

deskTest('写满一千版提示容量，旧稿仍可读', async (t) => {
  const { fixture, invoke } = await reservation(t, true)
  const { vault } = await import('../packages/desk/api.mjs')
  const db = vault(fixture.env.cfg), itemId = 'it_0123456789abcdef'
  db.access(db.switchAccess(true), 'stage', ({ state }) => {
    const versions = Array.from({ length: 1000 }, (_, i) => ({ revision: i + 1, text: String(i), operationId: 'seed-000' + i }))
    state.items[itemId] = { title: '', version: 1000, status: 'active', seq: state.nextSeq++, versions }
    return { dirty: true, result: {} }
  })
  db.switchAccess(false)
  await invoke('workspace_read', { itemId })
  const args = { itemId, baseVersion: 1000, baseRevision: 1000, operationId: 'save-1001', text: 'new' }
  assert.equal((await invoke('workspace_save', args)).code, 'capacity_exceeded')
  assert.equal((await invoke('workspace_read', { itemId })).text, '999')
})

deskTest('读完就用完轮次，没发给模型的稿子不算交付', async (t) => {
  const { createEnvironment, seedItems, runOpportunity, classify } = await import('../packages/desk/api.mjs')
  const env = createEnvironment()
  t.after(() => env.close())
  await seedItems(env, [{ title: '', text: '虚构' }])
  const script = [{ id: 'l', action: 'workspace_list' }, { id: 'r', action: 'workspace_read', args: { handle: 'h1_1' } }, { id: 'n', action: 'noop' }]
  for (const maxRounds of [2, 3]) {
    const grantRef = env.issueGrant({ budget: { maxRounds, maxActions: 8, maxWallMs: 60000 } })
    const window = { from: env.now() + 100, until: env.now() + 60100 }
    const { run, before } = await runOpportunity(env, { grantRef, window, script })
    assert.equal(classify(script, run.effects, before, run.end).perEffect[1].label, maxRounds === 2 ? 'read_not_delivered' : 'retrieved')
  }
})

deskTest('核验缺少写前快照，不能把未知当成空桌', async (t) => {
  const { createEnvironment, verifySealed, snapshotState } = await import('../packages/desk/api.mjs')
  const env = createEnvironment()
  t.after(() => env.close())
  const { cfg } = env
  const input = { paths: cfg, keyBase64: cfg.key.toString('base64'), scope: cfg.scope, operations: [] }
  assert.equal(verifySealed(input).verdict, 'indeterminate')
  assert.equal(verifySealed({ ...input, before: snapshotState(env) }).verdict, 'match')
})

test('重装保留手改的接入示例并备份旧文件', (t) => {
  const appDir = tmpDir('desk-config-')
  t.after(() => safeRemove(appDir))
  const file = path.join(appDir, 'mcp-config.json')
  const old = '{"mcpServers":{"other":{"command":"example"}}}'
  fs.writeFileSync(file, old)
  const src = fs.readFileSync(path.join(desk, 'setup/setup.mjs'), 'utf8')
  const helpers = src.slice(src.indexOf('function stamp()'), src.indexOf('// ---------- CLI clients'))
  const snippet = src.slice(src.indexOf('const snippetFile ='), src.indexOf('const registered ='))
  const vars = "const NAME = 'whale-desk', entry = 'desk.mjs', defaultData = 'data', WIN = false, BOM = '\\ufeff', ok = () => {}"
  new Function('fs', 'path', 'appDir', [vars, helpers, snippet].join('\n'))(fs, path, appDir)
  assert.equal(JSON.parse(fs.readFileSync(file)).mcpServers.other.command, 'example')
  assert.equal(fs.readFileSync(path.join(appDir, fs.readdirSync(appDir).find(n => n.includes('.bak-'))), 'utf8'), old)
})

async function reservation(t, offered) {
  const { createHostEnvironment, createInteractiveFixture } = await import('../packages/desk/api.mjs')
  const base = tmpDir('whale-grant-')
  const open = () => createInteractiveFixture({
    env: createHostEnvironment({ base }), options: { maxOpportunities: 1, renewGrant: true },
  })
  let fixture = open()
  t.after(async () => { await fixture.close(); safeRemove(base) })
  let { handle } = await fixture.adapter.attach()
  const invoke = (name, args) => fixture.adapter.invoke(handle, name, args)
  let startMs, booked
  // 慢机器上还没约完就过了点：只有这种才往后挪一挪再约，别的失败照样算失败。
  for (const lead of offered ? [300, 3000, 15_000] : [60_000]) {
    startMs = Date.now() + lead
    booked = await invoke('time_set', { baseVersion: 0, startMs, endMs: startMs + 60_000, operationId: 'reserve-' + lead })
    if (booked.ok || Date.now() < startMs) break
  }
  assert.equal(booked.ok, true, JSON.stringify(booked))
  if (offered) {
    await sleep(Math.max(0, startMs - Date.now()) + 50)
    fixture.env.scheduler.tick()
    assert.equal(fixture.admin.plan().state, 'offered')
  }
  return {
    get fixture() { return fixture },
    grant: () => fixture.admin.state().planRow.grant_ref,
    invoke,
    async restart() {
      await fixture.close()
      fixture = open()
      handle = (await fixture.adapter.attach()).handle
    },
  }
}

for (const state of ['scheduled', 'offered', 'active']) {
  deskTest(`重启后撤回计划授权立即阻止写入（${state}）`, async (t) => {
    const r = await reservation(t, state !== 'scheduled')
    const original = r.grant()
    await r.restart()
    if (state === 'active') assert.ok((await r.invoke('workspace_list', {})).ok)
    const { admin } = r.fixture
    assert.equal(admin.plan().state, state)
    assert.equal(admin.stopGrant(r.grant()).res.result, 'accepted')
    assert.equal(admin.plan().state, state === 'active' ? 'closing' : 'cancelled')
    assert.equal((await r.invoke('workspace_create', { title: '稿', text: '字', operationId: 'after-stop' })).ok, false)
    assert.equal(r.grant(), original)
    await r.restart()
    assert.equal(r.fixture.admin.plan().canSchedule, false)
  })
}

deskTest('写者只能使用本次预约的授权，同一作用域的新授权不能替代', async (t) => {
  const { createGrantExecutionGuard } = await import('../packages/desk/api.mjs')
  const r = await reservation(t, true)
  assert.ok((await r.invoke('workspace_list', {})).ok)
  const { env, admin } = r.fixture
  const [slot] = admin.state().slots
  const expected = { slotId: slot.id, runId: slot.run_id, scope: env.cfg.scope }
  for (const ref of [slot.grant_ref, env.issueGrant()]) {
    const guard = createGrantExecutionGuard(env.trustDir, ref, path.join(env.base, 'sched', 'slots.sqlite'))
    try { assert.equal(guard.check(expected), ref === slot.grant_ref) }
    finally { guard.close() }
  }
})

for (const fault of ['已撤回', '缺失', '计划换过两次授权']) {
  deskTest(`重启先核预约授权（${fault}）`, async (t) => {
    const r = await reservation(t, fault !== '已撤回')
    const { env, _db } = r.fixture
    if (fault === '已撤回') env.registry.revoke(r.grant())
    else if (fault === '缺失') env.scheduler.db.exec("UPDATE slots SET grant_ref=''")
    else {
      for (let i = 0; i < 2; i++) _db.prepare('UPDATE plan SET grant_ref=?').run(env.issueGrant())
    }
    await r.restart()
    const plan = await r.invoke('time_read', {})
    assert.equal(plan.state, 'cancelled')
    assert.match(plan.note, /授权.*\/ .*grant/i)
    assert.doesNotMatch(JSON.stringify(plan), /grant-[a-f0-9]{32}/)
    assert.equal((await r.invoke('workspace_create', { title: '稿', text: '字', operationId: 'old-grant' })).ok, false)
  })
}

deskTest('临时目录为链接时，演示只清掉自己创建的目录', (t) => {
  const root = tmpDir('whale-demo-')
  t.after(() => safeRemove(root))
  const real = path.join(root, 'real')
  const link = path.join(root, 'link')
  fs.mkdirSync(real)
  fs.mkdirSync(path.join(real, 'stage-a-keep'))
  fs.symlinkSync(real, link, 'junction')
  const out = execFileSync(process.execPath, [path.join(desk, 'examples/quickstart.mjs')], {
    encoding: 'utf8', env: { ...process.env, TEMP: link, TMP: link, TMPDIR: link },
  })
  assert.equal(JSON.parse(out).cleanup, 'temporary directory removed')
  assert.deepEqual(fs.readdirSync(real), ['stage-a-keep'])
})

test('安装程序从书桌包取版本，解压后的安装目录也能单独运行', (t) => {
  const root = tmpDir('whale-setup-')
  t.after(() => safeRemove(root))
  const setup = path.join(root, 'setup')
  fs.mkdirSync(setup)
  const src = fs.readFileSync(path.join(desk, 'setup/setup.mjs'), 'utf8')
  // 只读版本，不能探测客户端或真的安装。
  const probe = path.join(setup, 'setup.mjs')
  const main = src.indexOf('// ---------- main ----------')
  assert.ok(main > 0)
  fs.writeFileSync(probe, src.slice(0, main) + '\nconsole.log(PKG_VERSION)')
  const manifest = path.join(root, 'package.json')
  fs.writeFileSync(manifest, JSON.stringify({ name: 'whale-desk', version: '9.8.7-test.1' }))
  const version = () => execFileSync(process.execPath, [probe], { encoding: 'utf8' }).trim()
  assert.equal(version(), '9.8.7-test.1')
  fs.renameSync(manifest, path.join(setup, 'package.json'))
  assert.equal(version(), '9.8.7-test.1')
})

test('中英文安装说明的版本与书桌包同步，写明第二个服务退出', () => {
  const read = name => fs.readFileSync(path.join(desk, name), 'utf8')
  const { version } = JSON.parse(read('package.json'))
  for (const file of ['README.md', 'README.en.md', 'mcp-zh.md', 'mcp.md', 'setup/先看我-README.txt']) {
    const doc = read(file)
    for (const [, v] of doc.matchAll(/(?:whale-desk@|whale-desk-setup-|desk-v)(\d+\.\d+\.\d+(?:-[\w.-]+?)?(?:\+[\w.-]+?)?)(?=\.zip|[^\w.-]|$)/g)) {
      assert.equal(v, version, file)
    }
    if (file.startsWith('mcp')) {
      assert.match(doc, /第二个.*服务.*退出|second .*server.*exits/i, file)
    }
  }
})

test('我的空档在整分时隐藏秒，有秒时保留', () => {
  const lines = fs.readFileSync(path.join(desk, 'ui.mjs'), 'utf8').split(/\r?\n/)
  const helpers = lines.filter((line) => /^\s*const (shanghai|clockTime|display)=ms=>/.test(line))
  const display = new Function(helpers.join('\n') + '\nreturn display')()
  const start = Date.parse('2026-12-25T15:00:00+08:00')
  assert.equal(display(start), '2026-12-25 15:00')
  assert.equal(display(start + 32000), '2026-12-25 15:00:32')
})

deskTest('书桌包入口每个运行时导出都有对应类型声明', async () => {
  const api = await import('../packages/desk/api.mjs')
  const types = fs.readFileSync(path.join(desk, 'index.d.ts'), 'utf8')
  const declared = [...types.matchAll(/^export (?:declare )?(?:function|const|class) (\w+)/gm)].map((m) => m[1])
  assert.deepEqual(declared.sort(), Object.keys(api).sort())
  for (const name of declared) assert.equal(typeof api[name], name === 'workspace' ? 'object' : 'function', name)
})

deskTest('没有写者时核验也返回 Promise，宿主声明保留核验和只读库的结果', async (t) => {
  const { readClosedVault } = await import('../packages/desk/api.mjs')
  const { fixture } = await reservation(t, false)
  const result = fixture.admin.verify()
  assert.ok(result instanceof Promise)
  assert.deepEqual(await result, { verdict: 'indeterminate', reasons: ['no_writer'], operations: 0 })
  const { value, epoch, stamp } = readClosedVault(fixture.env.cfg)
  assert.equal(value.format, 'private-desk/v1')
  assert.equal(typeof epoch, 'string')
  assert.equal(typeof stamp, 'string')
  const types = fs.readFileSync(path.join(desk, 'index.d.ts'), 'utf8')
  assert.match(types, /verify\(\): Promise<VerificationResult>/)
  assert.match(types, /readClosedVault\(.*\): \{ value: .*epoch: string; stamp: string \}/)
})

deskTest('声明要求调度器的目录、授权表和签发方', async () => {
  const { Scheduler, createScheduler } = await import('../packages/desk/api.mjs')
  for (const make of [opts => new Scheduler(opts), createScheduler]) assert.throws(() => make({}), /dir required/)
  assert.equal(fs.readFileSync(path.join(desk, 'index.d.ts'), 'utf8').match(/options: SchedulerOptions/g)?.length, 2)
})

deskTest('声明要求私有书桌提供授权判断', async () => {
  const { privateDesk } = await import('../packages/desk/api.mjs')
  assert.throws(() => privateDesk({}), /authorize required/)
  assert.match(fs.readFileSync(path.join(desk, 'index.d.ts'), 'utf8'), /privateDesk\([^)]*authorize:/)
})
