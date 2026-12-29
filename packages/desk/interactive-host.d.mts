import type { DeskEnvironment, InteractiveFixture } from './index.js'

export interface FixtureOptions {
  grantWindowMs?: number
  maxOpportunities?: number
  budget?: { maxRounds?: number; maxActions?: number; maxWallMs?: number }
  renewGrant?: boolean
  requestTimeoutMs?: number
}
export interface FrontContext {
  bundled?: false
  storage: { dir: string }
  scheduler: {
    every(interval: number, tick: () => void, options: { name: string }): { stop(): void }
  }
}
export type Fixture = InteractiveFixture & {
  readonly pages: Map<string, { handle: string; lastRead: unknown; at: number }>
  readonly currentWriter: object | null
  readonly lastWriter: object | null
  _db: object
}
/** 缺少宿主环境抛 TypeError。默认授权 7 天、200 次，每次最多 10000 轮、10000 个动作和一小时，请求超时 8 秒。 */
export function createInteractiveFixture(options: { env: DeskEnvironment; options?: FixtureOptions }): Fixture
/** 默认新建目录。只接受隔离上下文，恢复目录越界抛 DESK_ROOT_MISMATCH。关闭时停止定时器。 */
export function openFrontFixture(options: { context: FrontContext; restoreBase?: string; options?: FixtureOptions }): Fixture & { readonly ticks: number }
