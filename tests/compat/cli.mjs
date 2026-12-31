import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { byId, chapters, drawer, publicView, recap, recall, reminder } from './agreement.mjs'
import { chatKey, query } from './scenario.mjs'

const cli = 'packages/core/bin/memory-cli.mjs'
const mirror = 'examples/dsh-plugin/dsh-whale-memory/skills/whale-memory/scripts/memory-cli.mjs'
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(THEN_LATER_|WHALE_)/i.test(k)))
env.THEN_LATER_LOCAL_RECALL_PORT = '43219'

export function checkCLI(f) {
  function run(entry, ...args) {
    const source = fileURLToPath(new URL('../../' + entry, import.meta.url))
    const child = spawnSync(process.execPath, ['--import', new URL('cli-model.mjs', import.meta.url).href,
      source, ...args, '--data', f.data, '--lang', 'zh'], { encoding: 'utf8', env, timeout: 30000 })
    const label = entry + ' ' + args.join(' ')
    assert.equal(child.status, 0, label + ' ' + (child.error || child.stderr))
    const reply = JSON.parse(child.stdout)
    assert.notEqual(reply.ok, false, label)
    return args[0] === 'imagined' ? reply : publicView(reply, label)
  }
  for (const entry of [cli, mirror]) {
    const call = (...args) => run(entry, ...args)
    const { items } = call('read')
    assert.ok(items.length)
    for (const row of items) byId(row, f)
    byId(call('read', '--id', f.id).items[0], f)
    for (const key of [f.erased, f.sealed]) assert.deepEqual(call('read', '--id', key).items, [])
    for (const ranker of ['literal', 'related', 'verified', 'hybrid']) {
      recall(call('recall', '--query', query, '--ranker', ranker), f, ranker)
    }
    recap(call('recap'), f)
    chapters(call('chapter', 'list').chapters, f)
    reminder(call('waking', '--peek', 'true'), entry)
    drawer(call('imagined', 'list', '--chat', chatKey))
    call('unsaid', 'list', '--chat', chatKey)
    for (const name of ['detail', 'memory', 'recall-local', 'recall-dual']) call(name, '--query', query)
    for (const name of ['memory-layers', 'book', 'changed']) call(name)
  }
  recall(run('adapters/cli/memory-cli.mjs', 'recall', '--query', query), f, 'adapter')
}
