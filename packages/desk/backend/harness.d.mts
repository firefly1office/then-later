import type * as desk from '../index.js'
import type { WorkspaceState } from './core/workspace.js'
import type { SchedulerEvent } from './scheduler.mjs'
import type { VerificationInput } from './verifier.mjs'

export { stableStringify } from './core/util.js'
export { snapshotRelevantFiles, vaultFiles } from './read-only.mjs'
export { type DeskEnvironment, type DeskWindow, type DeskScriptAction } from '../index.js'
/** scheduleSlot 默认生成请求键，排期失败抛错。offerSlot 和 issueProof 找不到时段时抛错。 */
export { scheduleSlot, offerSlot, issueProof, enterSlot, reopenScheduler, grantOf } from '../index.js'
/** stageOnlyWrite 默认新建，buildOperations 默认不计未确认项。seedItems 创建失败时拒绝。 */
export { seedItems, stageOnlyWrite, buildOperations, classify, schedulerLabels } from '../index.js'
/** 默认超时 30 秒。时段未激活、运行编号不符或已被认领时抛错。 */
export { startPrivateChild, runOpportunity, verify } from '../index.js'

export interface Environment extends desk.DeskEnvironment {
  clock: { wall: number; mono: number }
  grants: Map<string, Readonly<Record<string, unknown>>>
  hooks: Array<(event: SchedulerEvent) => void>
  activeChildren: Map<string, ReturnType<typeof desk.startPrivateChild>>
  evidenceDir: string
  harnessEvidence: string
  opsEvidence: string
  batchKey: Parameters<typeof desk.createGateway>[0]['batchKey']
  toolsDigest: string
  entryDigest: string
  promptDigest: string
  expectedEnvironment: string
}
/** 默认时钟起点 1950000000000，作用域 synthetic-stage-a-1。目录或库初始化失败时抛错。 */
export function createEnvironment(...args: Parameters<typeof desk.createEnvironment>): Environment
/** 库未关闭或校验失败时抛错。 */
export function snapshotState(env: desk.DeskEnvironment): WorkspaceState
export const snapshotStateBefore: typeof snapshotState
export function snapshotValue(env: desk.DeskEnvironment): ReturnType<typeof desk.snapshotValue> & { state: WorkspaceState }
/** 默认超时 20 秒，超时或子进程提前退出返回 indeterminate。 */
export function invokeVerifier(handle: VerificationInput, options?: Parameters<typeof desk.invokeVerifier>[1]): ReturnType<typeof desk.invokeVerifier>
export function randomUUID(options?: { disableEntropyCache?: boolean }): `${string}-${string}-${string}-${string}-${string}`
