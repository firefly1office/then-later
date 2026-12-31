import { openBackend, dumpRecords } from 'then-later/storage/backend'
import { FileBackend } from 'then-later/storage/file-backend'
import { SqliteBackend } from 'then-later/storage/sqlite-backend'
import { parseServeArgs, loadToken, createApp, listen } from 'then-later/serve'

const dir = 'sample'
const file: FileBackend = await openBackend({ dir })
const sql: SqliteBackend = await openBackend({ dir, kind: 'sqlite' })
const count: number = await sql.transaction(db => db.count())
const rows = await dumpRecords(file)
rows[0]?.id?.trim()
const record = { id: 'a', then: { text: '灯塔' }, tag: 1 }
const tag: number = (await sql.appendWithEvents(record, [{ kind: 'seal', row: { id: 'a', action: 'seal' } }])).tag
const links = await file.events('link')
links[0]?.reason.trim()
// @ts-expect-error 必须指定目录
openBackend({})
// @ts-expect-error 文件后端没有事务
file.transaction(() => 0)
// @ts-expect-error 联想要有两个端点
sql.appendEvent('link', { id: 'a', reason: '风' })
// @ts-expect-error SQLite 要求 id
sql.append({ text: '风' })

const env = { THEN_LATER_SERVE_TOKEN: 'x'.repeat(24) }
const args = parseServeArgs([], env)
const cfg = { ...args, token: loadToken({ env }).token }
const app = createApp({ ...cfg, profile: 'compact' }, { now: () => 1 })
const status: number = (await app.handle({ method: 'GET', url: '/healthz', headers: { host: 'localhost' } })).status
const server = await listen({ mem: dir, token: cfg.token, port: 0 })
await server.close()
// @ts-expect-error 仅有令牌，缺少目录
createApp({ token: cfg.token })
// @ts-expect-error 仅有目录，缺少令牌
listen({ data: dir })
