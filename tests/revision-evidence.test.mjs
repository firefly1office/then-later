import test from 'node:test'
import assert from 'node:assert/strict'
import { revisionEvidence } from '../packages/core/index.js'

const scope = { person: 'ember', matter: 'map club', aspect: 'venue' }
const query = { ...scope, asOf: 90 }
const header = { ...scope, speaker: scope.person }
const first = { ...header, id: 'r', kind: 'base', seq: 4, text: '  Meet in the east wing.\n' }
const move = { ...header, id: 'b', kind: 'change', target: 'r', seq: 9, text: '改到中庭。' }
const keep = { ...header, id: 'v', kind: 'reference', target: 'b', seq: 11, text: '就按上一条。' }
const stop = { ...keep, kind: 'cancel', text: '取消。' }
const gap = { ...header, id: 'h', seq: 25, visible: false }
const assertUnknown = result => {
  assert.equal(result.status, 'unknown')
  assert.ok(result.reason)
  assert.deepEqual([result.ids, result.items], [[], []])
}
const find = (records, overrides) =>
  revisionEvidence({ records, query, coverage: 'complete', limit: 3, ...overrides })
const expected = (rows, status = 'intact') => ({
  status, ids: rows.map(row => row.id), items: rows.map(({ id, text }) => ({ id, text }))
})
const trap = row => Object.defineProperty({ ...row }, 'text', {
  get() { assert.fail('Read the body of an unselected record') }
})

test('returns the complete chain verbatim, in order, without mutating caller data', () => {
  const input = Object.freeze([Object.freeze(keep), Object.freeze(first), Object.freeze(move)])
  assert.deepEqual(find(input), expected([first, move, keep]))
  assert.deepEqual(find(input, { query: { ...query, asOf: 9 } }), expected([first, move]))
  assertUnknown(find(input, { query: { ...query, asOf: 3 } }))
})

test('cancellation is a result with its own provenance and cannot silently revive a value', () => {
  assert.deepEqual(find([stop, move, first]), expected([first, move, stop], 'cancelled'))
  const after = { ...move, seq: 30, id: 'z', target: stop.id }
  assertUnknown(find([first, move, stop, after], { limit: 4 }))
  assertUnknown(find([first, move, gap]))
})

test('another speaker, another decision and an out-of-horizon gap cannot change the selection', () => {
  for (const unrelated of [{ speaker: 'visitor' }, { person: 'visitor' }, { aspect: 'time' },
    { matter: 'concert' }, { seq: query.asOf + 1 }]) {
    const other = trap({ ...gap, ...unrelated })
    assert.deepEqual(find([first, other, move]), expected([first, move]))
    assert.deepEqual(find([first, trap({ ...move, ...unrelated })]), expected([first]))
  }
})

test('check scope, budget, coverage and links before touching a single body', () => {
  for (const input of [[move], [first, keep], [first, move, { ...keep, target: 'r' }],
    [first, { ...move, seq: 4 }], [first, { ...move, id: 'r' }], [first, { ...move, kind: 'base' }],
    [first, { ...move, visible: false }], [first, gap], [first, { ...move, target: undefined }],
    [{ ...first, target: 'bogus' }], [first, { ...move, kind: 'opinion' }]]) {
    assertUnknown(find(input.map(trap)))
  }
  for (const overrides of [{ coverage: 'partial' }, { coverage: undefined }, { limit: 1 },
    { limit: 0 }, { limit: Infinity }, { query: { ...query, asOf: NaN } }]) {
    assertUnknown(find([first, move].map(trap), overrides))
  }
})

test('no fallback for malformed or incomplete evidence, no coercion of strings or identity', () => {
  for (const row of [{ seq: '9' }, { speaker: null }, { visible: 'true' }, { text: '' },
    { text: '  ' }, { text: 11 }, { target: { toString: () => 'r' } }]) {
    assertUnknown(find([first, { ...move, ...row }]))
  }
  assertUnknown(find([first, null]))
  assertUnknown(find([first], { query: { ...query, matter: 'map club ' } }))
})

test('explicit attribution and scoped IDs prevent unrelated rows from vetoing an answer', () => {
  assert.equal(find([first, { ...move, speaker: undefined }]).reason, 'invalid')
  const unrelated = { ...move, aspect: 'time', target: 'elsewhere' }
  const damaged = { id: 'x', person: 'visitor' }
  assert.deepEqual(find([first, move, trap(unrelated), damaged, damaged]), expected([first, move]))
  assert.deepEqual(find([first, trap({ ...move, person: 'ember ' })]), expected([first]))
  assert.equal(find([first, { ...move, matter: undefined }]).reason, 'invalid')
})

test('withdrawal is not cancellation and a gap cannot be reported as an empty history', () => {
  assert.equal(find([]).reason, 'empty')
  assert.equal(find([move]).reason, 'broken')
  assert.equal(find([first, gap]).reason, 'gap')
  assert.equal(find([first, move, { ...stop, kind: 'withdraw' }].map(trap)).reason, 'withdrawn')
  assert.equal(find([first, { ...move, kind: 'withdraw' }, keep]).reason, 'broken')
  assert.deepEqual(find([first, move, keep].map(trap), { limit: 1 }), {
    status: 'unknown', reason: 'limit', missing: 2, ids: [], items: []
  })
  assert.equal(find([first, move, gap].map(trap), { limit: 1 }).reason, 'gap')
})

test('permuting the input cannot resolve a tie or reverse a change', () => {
  function * permutations(rows) {
    if (!rows.length) yield []
    for (const [i, row] of rows.entries()) {
      const rest = rows.filter((_, j) => j !== i)
      for (const tail of permutations(rest)) yield [row, ...tail]
    }
  }
  const future = trap({ ...gap, seq: 91 })
  const report = trap({ ...move, speaker: 'reporter', id: 'z', seq: 30 })
  for (const rows of permutations([first, move, keep, future, report])) {
    assert.deepEqual(find(rows), expected([first, move, keep]))
  }
  for (const rows of permutations([first, move, { ...keep, seq: move.seq }].map(trap))) {
    assert.equal(find(rows).reason, 'broken')
  }
})
