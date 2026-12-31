// 只从基线目录载入代码。全部数据另在本次测试的临时目录创建。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { safeRemove, tmpDir } from '../_safety.mjs'

const base = process.env.COMPAT_BASE
assert.ok(base, 'Set COMPAT_BASE to an export of 75723f7 (see tests/compat/README.md)')
const old = pathToFileURL(path.resolve(base, 'packages/core/index.js'))
const current = new URL('../../packages/core/index.js', import.meta.url)
assert.notEqual(fs.realpathSync(old), fs.realpathSync(current), 'Use a separate baseline')
export const versions = [old, current]
export const [before, after] = await Promise.all(versions.map(url => import(url)))
export function vault(t) {
  const data = tmpDir('tl-versions-')
  t.after(() => safeRemove(data))
  return { data, mem: path.join(data, 'plugin-data', 'biomimetic-memory') }
}
