export const API_VERSION: 'v1'
export const CONTRACT_VERSION: '1.0'
export const DEFAULT_PORT: 7411
export const DEFAULT_HOST: '127.0.0.1'
export const MAX_BODY_BYTES: 262144
export const MIN_TOKEN_LENGTH: 24
export const IDEMPOTENCY_TTL_MS: 600000
export const IDEMPOTENCY_MAX: 1000
export const WRITE_LOCK_WAIT_MS: 3000
export const MAX_CONNECTIONS: 64
export const STRING_MAX_CHARS: 2000
export const HTTP_LIMITS: Readonly<Record<'memory_recall' | 'memory_detail', { readonly query: 500 }>>
export const IDEMPOTENT_TOOLS: readonly ['memory_write', 'memory_revise', 'memory_unfinished', 'memory_seal', 'memory_link', 'memory_chapter', 'memory_unsaid']
export const KNOWN_FLAGS: Set<string>
export const USAGE: string

type Env = Record<string, string | undefined>
type Host = '127.0.0.1' | 'localhost' | '::1'
export interface ServeArgs {
  data: string
  mem: string
  host: Host
  port: number
  lang: 'zh' | 'en'
  tokenFile: string
  quiet: boolean
  readonly: boolean
  owner: boolean
  similarCheck: boolean
  exitOnStdinClose: boolean
  profile: 'full'
  http: ''
  imagined: false
}

/** 默认 127.0.0.1:7411，开关默认关，env 默认 process.env。
 * 参数无效、缺令牌来源或令牌文件在数据根内时抛错。 */
export function parseServeArgs(argv: string[], env?: Env): ServeArgs
/** 默认从环境读取。指定文件缺失会创建，权限不合格、读写失败或令牌短于 24 字符、含空白时抛错。 */
export function loadToken(options?: { tokenFile?: string; env?: Env; platform?: string }):
  | { token: string; source: 'env' | 'file'; created: false }
  | { token: string; source: 'file'; created: true; aclRestricted?: boolean; warning?: string }

export interface Schema {
  type?: string
  enum?: readonly unknown[]
  properties?: Record<string, Schema>
  required?: readonly string[]
  additionalProperties?: boolean
  items?: Schema
  minimum?: number
  maximum?: number
  maxLength?: number
  [key: string]: unknown
}
/** where 默认 arguments。通过返回空串，否则返回问题说明。 */
export function validateArgs(schema: Schema | null | undefined, value: unknown, where?: string): string
/** 有效日期或带时区的时点返回空串。 */
export function asOfProblem(value: unknown): string
export function isLoopbackAddress(address: string): boolean

export type ServeConfig = Partial<Omit<ServeArgs, 'profile' | 'imagined'>> & {
  profile?: 'full' | 'compact'
  searchExtensions?: boolean
  /** HTTP 入口始终关闭想象抽屉。 */
  imagined?: boolean
  token: string
  signal?: AbortSignal
} & ({ data: string } | { mem: string })
interface ToolInfo {
  name: string
  inputSchema: Schema
  title?: string
  description?: string
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean }
}
export interface ServeDeps {
  doctor?: ((dir: string) => { ok: boolean; checks?: unknown[]; notices?: unknown[] }) | null
  tools?: Array<ToolInfo & { run(args: Record<string, unknown>): unknown }> | null
  /** 默认使用 performance.now()，单位毫秒。 */
  now?: () => number
  /** 默认写入标准错误。 */
  logError?: (line: string) => void
}
type Body = string | (Uint8Array & { readUInt8(offset?: number): number })
export interface ServeRequest {
  method: string
  url: string
  headers?: Record<string, string | string[] | undefined>
  /** 字符串或 Node Buffer。 */
  body?: Body
}
export interface ServeResponse {
  status: number
  headers?: Record<string, string>
  body: { ok: boolean; result?: unknown; error?: { code: string; message: string; detail?: string }; [field: string]: unknown }
}
type MaybeAsync<T> = T | Promise<T>
export interface ServeApp {
  handle(request: ServeRequest): MaybeAsync<ServeResponse & { route: string }>
  route(request: ServeRequest): { route: string } & (
    | { response: ServeResponse; finish?: never }
    | { response?: never; finish(body?: Body): MaybeAsync<ServeResponse> }
  )
  record(status: number): void
  metrics(): {
    since: string
    at: string
    requests: number
    status: Record<'2xx' | '4xx' | '5xx', number>
    authFailures: number
    lastMemoryWriteAt: string | null
    idempotentReplays: number
    idempotencyKeys: number
    tools: Record<string, { count: number; errors: number; msTotal: number; msMax: number }>
  }
  tools: ToolInfo[]
}
export interface RunningServer {
  server: {
    readonly listening: boolean
    maxConnections: number
    address(): string | { address: string; family: string; port: number } | null
    close(callback?: (error?: Error) => void): void
  }
  app: ServeApp
  port: number
  url: string
  close(): Promise<void>
}
/** 令牌短于 24 字符、缺少目录或内置工具的 profile 无效时同步抛错。默认 full，不接体检。 */
export function createApp(cfg: ServeConfig, deps?: ServeDeps): ServeApp
/** 默认 127.0.0.1:7411，端口 0 自动分配。配置错误可同步抛出，非回环地址拒绝并报 NOT_LOOPBACK。 */
export function listen(cfg: ServeConfig, deps?: ServeDeps & { log?: ((line: string) => void) | null }): Promise<RunningServer>
/** 默认读取命令行。帮助或启动失败返回 null，失败还设进程退出码。 */
export function main(argv?: string[]): Promise<RunningServer | null>
