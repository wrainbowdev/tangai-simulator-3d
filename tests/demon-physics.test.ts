import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { DEMON_BOARD, newDemon, resolveDemonShot } from '../shared/3d/demon'
import type { DemonState, DemonTable } from '../shared/3d/demon'
import { initPhysics, solveShot } from '../shared/3d/physics'
import { BOX_RADIUS, CAP, pose } from '../shared/3d/shot'

before(async () => { await initPhysics() })

test('four-cap Rapier shot can transfer motion to another cap', () => {
  const table: DemonTable = [pose(-.18, .17), pose(-.18, .045), pose(.2, .065), pose(.2, -.1)]
  const result = solveShot(DEMON_BOARD, table, 0, { yaw: 0, pitch: 0, offset: 0, power: .25 })
  assert.equal(result.final.length, 4)
  assert.ok(result.events.some(event => event.kind === 'caps'))
  assert.ok(result.final[1].position.z < table[1].position.z - .025)
  assert.ok(Math.abs(result.final[3].position.z - table[3].position.z) < .002)
})

test('warrior revival clears the hollow box but passes other caps without bumping them', () => {
  const table: DemonTable = [pose(0, -.14), pose(0, 0), pose(.2, .065), pose(.2, -.1)]
  const state: DemonState = { ...newDemon(), table, phase: 'playing', active: 1, bigRound: 4, shotsRemaining: 1, revival: 'warrior' }
  const failed = resolveDemonShot(state, { yaw: 0, pitch: 0, offset: 0, power: .05 })!
  assert.equal(failed.result.obstacleRemainedHollow, true)
  assert.deepEqual(failed.state.table, table)
  assert.equal(failed.state.active, 1)
  const succeeded = resolveDemonShot(state, { yaw: 0, pitch: 0, offset: 0, power: .34 })!
  assert.equal(succeeded.result.obstacleRemainedHollow, false)
  assert.ok(succeeded.result.obstacleClosedAt! > 0)
  const atClear = succeeded.result.frames.find(frame => frame.time >= succeeded.result.obstacleClosedAt!)!
  assert.ok(Math.hypot(atClear.table[1].position.x, atClear.table[1].position.z) >= BOX_RADIUS + CAP.radius)
  assert.equal(succeeded.result.events.some(event => event.kind === 'caps'), false)
  assert.ok(Math.abs(succeeded.state.table[0].position.z - table[0].position.z) < .002)
  assert.equal(succeeded.state.active, 2)
})
