import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { initPhysics, solveShot, wentOut } from '../shared/3d/physics'
import { pose, SHOT, TABLE } from '../shared/3d/shot'
import { practice } from '../src/3d/practice'
import { aimPosition } from '../src/3d/camera'

before(initPhysics)

test('identical shots are deterministic and a flat centered shot stays flat', () => {
  const board = practice[0]
  const shot = { ...board.aim, power: 0.70 }
  const result = solveShot(board, board.initial, 0, shot)
  assert.deepEqual(solveShot(board, board.initial, 0, shot), result)
  assert.ok(Math.abs(result.spin) < 0.001)
  assert.ok(result.peak[0] - board.initial[0].position.y < 0.002)
  assert.equal(result.events[0].kind, 'caps')
  assert.equal(result.settled, true)
  assert.equal(result.frames.at(-1)?.time, result.duration)
  assert.deepEqual(result.frames.at(-1)?.table, result.final)
})

test('opposite lateral hit points produce opposite initial spin', () => {
  const board = practice[0]
  const spin = (offset: number) => solveShot(board, board.initial, 0, { ...board.aim, offset, power: 0.7 }).spin
  assert.ok(spin(-0.6) < -1)
  assert.ok(spin(0.6) > 1)
  assert.ok(Math.abs(spin(-0.6) + spin(0.6)) < 0.001)
})

test('a flat shot hits the low box while a raised shot clears it and lands', () => {
  const board = practice[2]
  const shot = { ...board.aim, power: 0.7 }
  const flat = solveShot(board, board.initial, 0, shot)
  const jump = solveShot(board, board.initial, 0, { ...shot, pitch: SHOT.maxPitch })
  assert.ok(flat.events.some(event => event.kind === 'box'))
  assert.ok(!jump.events.some(event => event.kind === 'box'))
  assert.ok(jump.events.findIndex(event => event.kind === 'land') <
    jump.events.findIndex(event => event.kind === 'caps'))
  assert.ok(jump.events.some(event => event.kind === 'land'))
  assert.equal(jump.out[0], false)
})

test('full-power flat shots contact the other cap and rear rail at 60 Hz and 120 Hz', () => {
  const board = practice[0]
  const shot = { ...board.aim, power: 1 }
  for (const hz of [60, 120]) {
    const result = solveShot(board, board.initial, 0, shot, hz)
    assert.ok(result.events.some(event => event.kind === 'caps'))
    assert.ok(result.frames.every(frame => frame.table[0].position.z >= -TABLE.depth / 2))
    const rail = solveShot(board, [pose(0.21, -0.10), pose(0.33, 0.13)], 0, shot, hz)
    assert.ok(rail.events.some(event => event.kind === 'wall' && event.player === 0))
    assert.ok(rail.frames.every(frame => frame.table[0].position.z >= -TABLE.depth / 2))
  }
  const full = solveShot(board, board.initial, 0, shot)
  assert.ok(full.events.some(event => event.kind === 'wall' && event.player === 1))
})

test('near the edge a real knock-out is recorded, but an airborne cap can return', () => {
  const board = practice[1]
  const result = solveShot(board, board.initial, 0, { ...board.aim, offset: -0.6, power: 1 })
  assert.deepEqual(result.out, [false, true])
  assert.equal(result.events.filter(event => event.kind === 'out').length, 1)
  assert.equal(wentOut({ x: 0.46, y: 0.05, z: 0.2 }, -0.5), false)
  assert.equal(wentOut({ x: 0.36, y: 0.008, z: 0.2 }, -0.08), false)
  assert.equal(wentOut({ x: 0.46, y: -0.08, z: 0.2 }, -0.5), true)
})

test('an aim near the rear rail lifts above it and reversing yaw moves to the other side', () => {
  const cap = pose(0.35, -0.265).position
  for (const aspect of [0.78, 1.5]) {
    const lookingOut = aimPosition(cap, Math.PI, aspect)
    const lookingIn = aimPosition(cap, 0, aspect)
    assert.ok(lookingOut.z < cap.z && lookingIn.z > cap.z)
    assert.ok(lookingOut.y > 0.18 && lookingIn.y < 0.15)
  }
})
