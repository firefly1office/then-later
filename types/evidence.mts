import { evidencePolicy, searchMemory } from 'then-later'
const at = '2026-01-01T00:00:00Z'
const slot = { scope: 'room', subject: 'event', slot: 'place' }
const events = [{ ...slot, id: 'A', source: 'exp_a', at, kind: 'confirm', value: 'Hall' }] as const
const judgement = evidencePolicy.resolveSlot(events, { ...slot, knownAt: at, coverage: 'complete' })
if (judgement.status === 'known') judgement.value.toLowerCase()
else if (judgement.status === 'unknown') judgement.reason.toUpperCase()
const result = searchMemory('synthetic', 'venue', {
  limitByOrigin: true,
  allows: r => r.chatKey == null, basisChars: 2000, asOf: at,
  current: { ...slot, events, coverage: 'complete', maxChars: 4000 }
})
if (result.current?.status === 'known') result.current.value.toUpperCase()
if (result.basis?.delivery === 'complete') {
  for (const source of result.basis.sources) {
    if ('fields' in source) source.fields.forEach(f => f.text.toUpperCase())
  }
}
// @ts-expect-error A claim about the current value requires explicit coverage.
evidencePolicy.resolveSlot(events, { ...slot, knownAt: at })
