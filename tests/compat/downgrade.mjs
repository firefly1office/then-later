import test from 'node:test'
import assert from 'node:assert/strict'
import { before, after, vault } from './pair.mjs'

test('定日提醒退版，记录旧版是否提前显示，再升级仍按原日期', t => {
  const { mem, data } = vault(t)
  const item = after.selfExperience.addExperience(mem, {
    text: '湖边的卡片', unfinished: '寄蓝色明信片', remindOn: '2099-01-01'
  })
  assert.equal(item.then.state.remindOn, '2099-01-01')
  const wake = (api, day = 30) => api.waking.buildWakingBlock(data, 'private:demo',
    { now: new Date(2098, 11, day, 12), strict: true })
  assert.doesNotMatch(wake(after), /寄蓝色明信片/)
  assert.match(wake(before), /寄蓝色明信片/, 'if the baseline changes, review the downgrade notice')
  assert.doesNotMatch(wake(after), /寄蓝色明信片/)
  assert.match(wake(after, 32), /寄蓝色明信片/)
})
