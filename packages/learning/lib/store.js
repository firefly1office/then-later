import { check } from './util.js'

/** 放在内存里的账，关了就没有。要留到下次，用 then-later-learning/node 里的 sqliteStore */
export function memoryStore() {
  const data = new Map()
  return Object.freeze({
    read: (scope) => structuredClone(data.get(scope) ?? null),
    /** previous 是读到时的版本；中间有别人写过，就报 WRITE_CONFLICT，不盖掉 */
    save(scope, previous, state) {
      check((data.get(scope)?.revision ?? 0) === previous, 'WRITE_CONFLICT')
      data.set(scope, structuredClone(state))
    }
  })
}
