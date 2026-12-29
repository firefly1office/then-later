import type { verifySealed as verify, vaultFiles, buildOperations } from '../index.js'
import type { WorkspaceState } from './core/workspace.js'

export interface VerificationInput {
  paths: Parameters<typeof vaultFiles>[0]
  keyBase64: string
  scope: string
  before?: WorkspaceState | null
  operations: ReturnType<typeof buildOperations>
}
/**
 * before 是写入之前用 harness 的 snapshotState(env) 留下的那一份，空桌也要留。没给就核不了，返回 indeterminate（missing_before）。
 * 库不可读时也返回 indeterminate，输入不能序列化时可能抛错。
 */
export function verifySealed(options: VerificationInput): ReturnType<typeof verify>
