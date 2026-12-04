import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readProfile, seatLooks } from '../shared/3d/profile'

test('profile fields accept short names and only explicitly offered colors and symbols', () => {
  const profile = readProfile({ name: String.fromCharCode(0) + '  ' + '盖'.repeat(22) + '  ', color: '__proto__', icon: 'constructor' })
  assert.equal(profile.name, '盖'.repeat(16))
  assert.equal(profile.color, null)
  assert.equal(profile.icon, null)
  assert.deepEqual(readProfile({ name: ' 小青柠 ', color: 'violet', icon: 'diamond' }),
    { name: '小青柠', color: 'violet', icon: 'diamond' })
})

test('same requested appearance and name are split into distinguishable physical seats', () => {
  const profile = readProfile({ name: '盖', color: 'amber', icon: 'triangle' })
  const looks = seatLooks([profile, profile, null, null], ['魔王', '勇士 1', '勇士 2', '勇士 3'])
  assert.deepEqual(looks.slice(0, 2).map(l => l.name), ['盖 · 1', '盖 · 2'])
  assert.equal(looks[0].color, 'amber')
  assert.equal(looks[0].icon, 'triangle')
  assert.equal(new Set(looks.map(l => l.color)).size, 4)
  assert.equal(new Set(looks.map(l => l.icon)).size, 4)
})
