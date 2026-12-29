import * as harness from '../packages/desk/backend/harness.mjs'
import { Scheduler, createScheduler } from '../packages/desk/backend/scheduler.mjs'
import { createGrantRegistry, createEntryAuthority } from '../packages/desk/backend/grants.mjs'
import { createOrdinaryEntry } from '../packages/desk/backend/ordinary-entry.mjs'
import { createEvidence } from '../packages/desk/backend/evidence.mjs'
import { createExecutionGuard } from '../packages/desk/backend/execution-guard.mjs'
import { createGateway } from '../packages/desk/backend/gateway.mjs'
import { privateDesk } from '../packages/desk/backend/desk.mjs'
import { createHostEnvironment } from '../packages/desk/backend/host-environment.mjs'
import { createPersistentTrust } from '../packages/desk/backend/host-trust.mjs'
import { acquire } from '../packages/desk/backend/lease.mjs'
import { vault } from '../packages/desk/backend/core/vault.mjs'
import { seal } from '../packages/desk/backend/core/seal.js'
import { CODES, fail } from '../packages/desk/backend/core/codes.js'
import { cleanTitle, newItemId } from '../packages/desk/backend/core/util.js'
import { create, list, read, save } from '../packages/desk/backend/core/workspace.js'
import { readClosedVault } from '../packages/desk/backend/read-only.mjs'
import { verifySealed } from '../packages/desk/backend/verifier.mjs'
import { parseSynthetic } from '../packages/desk/backend/synthetic.mjs'
import { entryA, toolsA } from '../packages/desk/backend/entry-a.mjs'
import { entry } from '../packages/desk/backend/entry.mjs'
import { digestJSON } from '../packages/desk/backend/contracts.mjs'
import { openFrontFixture } from '../packages/desk/interactive-host.mjs'
import { setup, type WindowTool } from '../packages/desk/local-entry/index.js'
import { openDesk } from '../packages/desk/local-entry/window.mjs'

const env = harness.createEnvironment()
const state = harness.snapshotStateBefore(env)
const context = { readHead: new Map<string, { revision: number; version: number }>() }
const itemId = newItemId()
const created = create(state, { title: '', text: '', operationId: harness.randomUUID() })
if (created.response.ok) created.response.version.toFixed()
list(state).items.map(item => cleanTitle(item.title))
read(state, { itemId }, context)
const scheduler: Scheduler = createScheduler({
  dir: env.base, grants: createGrantRegistry(), authority: createEntryAuthority(),
  onEvent: event => event.at.toFixed()
})
createOrdinaryEntry(scheduler)
const row = parseSynthetic('WAIT')
if (row.kind === 'call' && row.action === 'workspace_save') row.args.text.trim()
const code: 'not_found' = fail(CODES.notFound).code
const digest: string = digestJSON([entry(), entryA(), toolsA])
const ready: Promise<boolean> = openDesk(() => {}).ready
declare const tool: WindowTool
tool.execute({}, { action: '选时', minutes: 1, start: '2030-01-01 10:00' })
openFrontFixture({ context: { storage: { dir: env.base }, scheduler: { every: () => ({ stop() {} }) } } })
verifySealed({ before: state, paths: env.cfg, keyBase64: '', scope: env.cfg.scope, operations: [] })
void [createEvidence, createExecutionGuard, createGateway, privateDesk, createHostEnvironment,
  createPersistentTrust, acquire, vault, seal, readClosedVault, setup]
// @ts-expect-error 必须有书架
list({})
// @ts-expect-error 保存要有基准稿号
save(state, { itemId, baseVersion: 1, text: '', operationId: 'test-001' }, context)
// @ts-expect-error 调度需要授权组件
new Scheduler({ dir: env.base })
// @ts-expect-error 进入必须有确认码
tool.execute({}, { action: '同意并现在进入' })
// @ts-expect-error 定时器要能停止
openFrontFixture({ context: { storage: { dir: env.base }, scheduler: { every: () => ({}) } } })
