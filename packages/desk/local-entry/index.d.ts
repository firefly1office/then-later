import type { DeskWindow } from '../index.js'

export interface Context {
  kind?: string
  chatKey?: string
  chatId?: string
  event?: unknown
  session?: { status: string }
  proactive?: boolean
  triggerEntries?: unknown[]
  onebot?: { connected: boolean }
  store?: { unreadCount(chatKey: string): number }
}
export const hooks: { onMessage(): void }
/** 默认检查空上下文。 */
export function available(c?: Context): boolean
export function activate(): void
export function deactivate(): void
export function dispose(): void

export type WindowAction =
  | { action: '查看' | '合上' | '撤回' }
  | { action: '选时'; start: string; minutes: number }
  | { action: '同意并现在进入'; code: string }
type Reply = { content: string }
export interface WindowTool {
  id: 'window'
  name: '留白书桌'
  description: string
  parameters: {
    type: 'object'
    required: ['action']
    additionalProperties: false
    properties: {
      action: { type: 'string'; enum: WindowAction['action'][] }
      code: { type: 'string'; description: string }
      start: { type: 'string'; description: string }
      minutes: { type: 'integer'; minimum: 1; maximum: 60 }
    }
  }
  /** 选时用北京时间 YYYY-MM-DD HH:mm，时长 1 至 60 分钟。进入时异步应答。 */
  execute(context: Context, args: WindowAction): Reply | Promise<Reply>
}
export interface LocalAPI {
  storage: {
    readable(): boolean
    get(key: 'oneWindow'): DeskWindow | null
    set(key: 'oneWindow', value: DeskWindow): void
    remove(key: 'oneWindow'): void
  }
  isSkillActive(id: 'liubai-desk', context: Context): boolean
  registerTool(tool: WindowTool): void
}
/** 关闭已有窗口、注册工具并启用。宿主注册失败时抛错。 */
export function setup(api: LocalAPI): void
