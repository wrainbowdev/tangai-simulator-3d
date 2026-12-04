import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newDemon, placeDemonStart, resolveDemonShot } from '../shared/3d/demon'
import { initPhysics } from '../shared/3d/physics'
import { shotPhysicsHz } from '../shared/3d/shot'

await initPhysics()

test('the full-power Demon line shot keeps event keyframes without flooding the replay', () => {
  const opening = newDemon()
  const [a, b, c, d] = opening.table
  const state = placeDemonStart(opening, [a.position.x, b.position.x, c.position.x, d.position.x])
  assert.ok(state)
  const shot = { yaw: -Math.PI / 3, pitch: 0, offset: 0, power: 1 }
  const outcome = resolveDemonShot(state, shot)
  assert.ok(outcome)
  const { result } = outcome
  const { frames, events, duration, final } = result

  assert.ok(events.some(event => event.kind === 'caps'))
  assert.ok(events.some(event => event.kind === 'wall'))
  assert.ok(frames.length < 100, 'reproduction used 454 frames before limiting detail sampling')
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 90 * 1024)
  assert.equal(frames[0].time, 0)
  assert.deepEqual(frames.at(-1), { time: duration, table: final })
  const hz = shotPhysicsHz(shot.power)
  const ticks = frames.map(frame => Math.round(frame.time * hz))
  assert.ok(ticks.every((tick, i) => i === 0 || tick > ticks[i - 1]))
  for (const event of events) {
    const tick = Math.round(event.time * hz)
    assert.ok(ticks.includes(tick), 'missing exact event frame')
    if (event.time < duration) assert.ok(ticks.includes(tick + 1), 'missing frame just after event')
  }
})
