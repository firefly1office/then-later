import { withFileLock, withOuterWriteLock, withWriteLock } from 'then-later/file-lock'

const n: number = withWriteLock('sample', () => 1)
const s: string = withOuterWriteLock('sample', () => 'a')
const either: number | null = withWriteLock('sample', () => 1, { missing: () => null })
withWriteLock('sample', () => { })
const plain: number = withFileLock('sample.lock', () => 1)
// @ts-expect-error 锁等不了异步的活：回调一返回 Promise 就放开了
withWriteLock('sample', async () => 1)
// @ts-expect-error 同上
withOuterWriteLock('sample', () => Promise.resolve(1))
// 老接口照旧能编译，只是标成了不建议
const later: Promise<number> = withFileLock('sample.lock', async () => 1)
export { n, s, either, plain, later }
