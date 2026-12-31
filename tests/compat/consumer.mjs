// Runs inside an empty consumer after npm install. Both builds can carry the same version.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { selfExperience } from 'then-later'

const [id, source] = process.argv.slice(2)
const core = path.resolve('node_modules/then-later')
assert.equal(fs.realpathSync(core), core)
const fromMcp = createRequire(path.resolve('node_modules/then-later-mcp/bin/mcp.mjs'))
assert.equal(fromMcp.resolve('then-later'), path.join(core, 'index.js'))
for (const file of ['index.js', 'lib/self-memory.js', 'bin/mcp.mjs', 'bin/memory-cli.mjs']) {
  // npm normalizes the shebang line of executables on Windows.
  const read = dir => fs.readFileSync(path.join(dir, file), 'utf8').replace(/^(#![^\r\n]*)\r\n/, '$1\n')
  assert.ok(read(core) === read(path.join(source, 'packages/core')), file)
}
for (const name of ['then-later', 'then-later-mcp', 'then-later-serve']) {
  assert.ok(fs.existsSync('node_modules/.bin/' + name + (process.platform === 'win32' ? '.cmd' : '')), name)
}
const mem = path.resolve('data/plugin-data/biomimetic-memory')
const [item] = selfExperience.loadAll(mem)
assert.equal(item.id, id)
assert.equal(item.then.text, 'paper-boat')
assert.ok(selfExperience.reviseExperience(mem, { id, thought: 'folded' }).ok)
assert.equal(selfExperience.loadAll(mem)[0].later[0].thought, 'folded')
