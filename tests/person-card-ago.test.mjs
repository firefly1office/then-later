// 人物卡里「认识 N 天」和「最近 …」摆在一句里，不能算不拢：认识 33 天，最近不会是 2 个月前。
import assert from 'node:assert/strict'
import test from 'node:test'
import { renderPersonCard } from '../packages/core/lib/person-card.js'

const show = (first, last, now) => renderPersonCard({ 名字: '林舟', 消息条数: 12, 首次出现: +first, 最后说话: +last }, { now: +now })

test('两周以上都说几天前，一年里哪天看都不比认识的天数多', () => {
  const now = new Date(2027, 0, 1, 9)
  assert.equal(show(new Date(2026, 10, 29, 20), new Date(2026, 10, 30, 20), now), '你认识 林舟：认识 33 天，说过几次话，最近 32 天前。')
  for (let n = 0; n < 365; n += 1) for (const days of [14, 18, 25, 30, 45, 46, 75, 200, 364, 400]) {
    const today = new Date(2026, 0, 1 + n, 12)
    const met = new Date(2026, 0, 1 + n - days, 12)
    assert.match(show(met, met, today), new RegExp('认识 ' + days + ' 天，.*最近 ' + days + ' 天前'))
  }
})

test('两周以内照旧说昨天几点、上周几', () => {
  const now = new Date(2026, 10, 20, 22)
  const met = new Date(2026, 9, 1)
  assert.match(show(met, new Date(2026, 10, 19, 20, 30), now), /最近 昨天 20:30/)
  assert.match(show(met, new Date(2026, 10, 13, 12), now), /最近 上周五/)
  assert.match(show(met, new Date(2026, 10, 20, 9, 12), now), /最近 今天 09:12/)
})
