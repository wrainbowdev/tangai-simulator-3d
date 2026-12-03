import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { initPhysics, solveShot, wentOut } from '../shared/3d/physics'
import { capBottomClearance, chargePower, FIXED_HZ, pose, shotGeometry, SHOT, TABLE, WALL } from '../shared/3d/shot'
import { practice } from '../src/3d/practice'
import { aimPosition } from '../src/3d/camera'
import { sampleReplay } from '../src/3d/replay'
import type { TableState } from '../shared/3d/shot'

before(initPhysics)

test('identical shots are deterministic and a flat centered shot stays flat', () => {
  const board = practice[0]
  const shot = { ...board.aim, power: 0.35 }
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

test('the finger guide points into the same rim contact as pitch changes', () => {
  const { position } = pose(0.21, 0.185)
  const shot = { yaw: 0, offset: 0.6, power: 1 }
  const up = shotGeometry(position, { ...shot, pitch: SHOT.maxPitch })
  const down = shotGeometry(position, { ...shot, pitch: -SHOT.maxPitch })
  assert.deepEqual(up.point, down.point)
  assert.ok(up.point.x > position.x && up.point.z > position.z)
  assert.ok(up.fingerStart.y < up.point.y && down.fingerStart.y > down.point.y)
  for (const { point, fingerStart, length, fingerDirection } of [up, down]) {
    assert.ok(fingerStart.y >= 0)
    assert.ok(fingerStart.z > point.z)
    assert.ok(Math.abs(point.z - fingerStart.z - fingerDirection.z * length) < 1e-9)
  }
})

test('maximum hand tilt gives slight signed vertical impulse and stays low on an open path', () => {
  const board = { boxHeight: 0.048, initial: [pose(0.21, -0.2), pose(-0.27, 0.22)] as const }
  const table = [...board.initial] satisfies typeof practice[0]['initial']
  for (const power of [0.7, 1]) {
    for (const pitch of [-SHOT.maxPitch, 0, SHOT.maxPitch]) {
      const result = solveShot({ ...board, initial: table }, table, 0, { yaw: Math.PI, pitch, offset: 0, power })
      const { z, y } = result.initialVelocity
      assert.ok(Math.abs(z - 7.95 * power * Math.cos(pitch)) < 1e-5)
      assert.equal(Math.sign(y), Math.sign(pitch))
      assert.ok(Math.abs(y) <= power * 0.096)
      assert.ok(result.peak[0] - table[0].position.y < 0.004)
      assert.ok(!result.events.some(event => event.kind === 'caps' || event.kind === 'wall' || event.kind === 'box'))
    }
  }
})

test('a flat hit can produce a low hop through cap and rail contact', () => {
  const board = practice[0]
  const table: TableState = [board.initial[0], pose(0.213, -0.075)]
  const result = solveShot(board, table, 0, { ...board.aim, power: 0.8 })
  assert.equal(result.initialVelocity.y, 0)
  assert.equal(result.events[0].kind, 'caps')
  const rail = result.events.find(event => event.kind === 'wall' && event.player === 1)
  assert.ok(rail)
  const landing = result.events.find(event => event.kind === 'land' && event.player === 1 && event.time > rail.time)
  assert.ok(landing)
  const clearance = Math.max(...result.frames
    .filter(frame => frame.time >= rail.time && frame.time <= landing.time)
    .map(frame => capBottomClearance(frame.table[1].position, frame.table[1].rotation)))
  assert.ok(clearance > 0.01 && clearance < 0.035)
})

test('the box exercise has a grounded route to the target', () => {
  const board = practice[2]
  const shot = { ...board.aim, power: 0.35 }
  const direct = solveShot(board, board.initial, 0, { ...shot, yaw: 0 })
  const around = solveShot(board, board.initial, 0, shot)
  assert.equal(direct.events[0].kind, 'box')
  assert.equal(around.events[0].kind, 'caps')
  assert.ok(!around.events.some(event => event.kind === 'box'))
  assert.ok(around.peak[0] - board.initial[0].position.y < 0.002)
})

test('the true 7.95 m/s head-on shot rebounds and meets the shooter without passing through it', () => {
  const board = practice[0]
  const shot = { ...board.aim, power: 1 }
  const result = solveShot(board, board.initial, 0, shot)
  assert.ok(Math.abs(result.initialVelocity.z + 7.95) < 1e-5)

  const [hit, wall, returnHit] = result.events.filter(e => e.kind === 'caps' || e.kind === 'wall')
  assert.equal(hit.kind, 'caps')
  assert.equal(wall.kind, 'wall')
  assert.equal(wall.player, 1)
  assert.equal(returnHit.kind, 'caps')
  assert.ok(hit.time < wall.time && wall.time < returnHit.time)

  for (const impact of [hit, wall, returnHit]) {
    assert.ok(result.frames.some(frame => frame.time === impact.time))
    assert.ok(result.frames.some(frame => frame.time === impact.time + 1 / FIXED_HZ ||
      Math.abs(frame.time - impact.time - 1 / FIXED_HZ) < 1e-9))
  }
  for (const { table } of result.frames) {
    assert.ok(table.every(cap => cap.position.z >= -TABLE.depth / 2))
    assert.ok(table[0].position.z - table[1].position.z > 0.06)
  }
  for (let t = hit.time; t <= returnHit.time + 0.02; t += 0.001) {
    const [a,b] = sampleReplay(result, t).map(cap => cap.position)
    assert.ok(a.z - b.z > 0.06)
  }

  const rail = solveShot(board, [pose(0.21, -0.10), pose(0.33, 0.13)], 0, shot)
  assert.ok(rail.events.some(event => event.kind === 'wall' && event.player === 0))
  assert.ok(rail.frames.every(frame => frame.table[0].position.z >= -TABLE.depth / 2))
})

test('close passes stay separated for full-power small tilt and offset near the rear rail', () => {
  const board = practice[0]
  const layouts: TableState[] = [
    board.initial, [pose(0.2, -0.10), pose(0.2, -0.195)], [pose(0.22, 0.245), pose(0.22, -0.215)],
  ]
  function check(table: TableState) {
    const [a,b] = table
    const flat = Math.abs(a.position.y - b.position.y) < 0.006 &&
      table.every(cap => Math.hypot(cap.rotation.x, cap.rotation.z) < 0.078)
    if (flat) {
      assert.ok(Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z) > 0.048)
    }
  }
  for (const table of layouts) for (const pitch of [-Math.PI / 180, 0, Math.PI / 180]) {
    for (const offset of [-0.65, -0.05, 0, 0.05, 0.65]) {
      const result = solveShot(board, table, 0, { ...board.aim, pitch, offset, power: 1 })
      assert.ok(result.events.some(event => event.kind === 'caps'))
      for (const frame of result.frames) check(frame.table)
      for (let t = 0; t < Math.min(0.35, result.duration); t += 0.002) check(sampleReplay(result, t))
    }
  }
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

test('a high cap collides with the raised wall without changing the open front edge', () => {
  assert.equal(WALL.height, 0.40)
  const board = practice[0]
  const raised = pose(0.21, -0.10)
  raised.position.y = 0.22
  const buffered = solveShot(board, [raised, pose(0.33, 0.13)], 0, { ...board.aim, power: 1 })
  const hit = buffered.events.find(event => event.kind === 'wall' && event.player === 0)
  assert.ok(hit && hit.point.y > 0.10)
  assert.ok(buffered.frames.every(frame => frame.table[0].position.z >= -TABLE.depth / 2))

  const open = solveShot(board, [pose(-0.18, -0.11), pose(-0.18, 0.245)],
    0, { yaw: Math.PI, pitch: 0, offset: 0, power: 0.35 })
  assert.equal(open.events[0].kind, 'caps')
  assert.ok(open.out[1])
  assert.ok(open.final[1].position.z > TABLE.depth / 2)
})

test('the aim behind a tall rail stays at the same low height as it does inside the table', () => {
  const cap = pose(0.35, -0.265).position
  for (const aspect of [0.78, 1.5]) {
    const eyeOutside = aimPosition(cap, Math.PI, aspect)
    const eyeInside = aimPosition(cap, 0, aspect)
    assert.ok(eyeOutside.z < -TABLE.depth / 2 && eyeInside.z > cap.z)
    assert.equal(eyeOutside.y, eyeInside.y)
    assert.ok(eyeOutside.y < 0.15)
  }
})

test('charging oscillates on the 2D rhythm with a narrow high-power window', () => {
  const half = SHOT.chargeMs
  assert.equal(half, 1450)
  assert.equal(chargePower(0), 0.05)
  assert.equal(chargePower(half), 1)
  assert.equal(chargePower(half * 2), 0.05)
  assert.equal(chargePower(half * 3), 1)
  assert.equal(chargePower(half / 2), 0.109375)
  assert.equal(chargePower(half * 1.5), chargePower(half / 2))
  const highPowerMs = Array.from({ length: half * 2 }, (_, ms) => chargePower(ms))
    .filter(power => power >= 0.9).length
  assert.equal(highPowerMs, 79)
})
