import assert from 'node:assert/strict'
import RAPIER from '@dimforge/rapier3d-compat'
import { before, test } from 'node:test'
import { initPhysics, solveShot, wentOut } from '../shared/3d/physics'
import { BOX_RADIUS, CAP, capBottomClearance, chargePower, FIXED_HZ, launchSpeed, MAX_LAUNCH_SPEED, pose, shotGeometry, shotPhysicsHz, SHOT, TABLE, WALL } from '../shared/3d/shot'
import { practice } from '../src/3d/practice'
import { aimPosition } from '../src/3d/camera'
import { sampleReplay } from '../src/3d/replay'
import type { TableState } from '../shared/3d/shot'

before(initPhysics)

test('identical shots are deterministic and a flat centered shot stays grounded', () => {
  const board = practice[0]
  const shot = { ...board.aim, power: 0.35 }
  const result = solveShot(board, board.initial, 0, shot)
  assert.deepEqual(solveShot(board, board.initial, 0, shot), result)
  assert.ok(Math.abs(result.spin) < 0.001)
  assert.ok(result.frames.every(({ table }) => capBottomClearance(table[0].position, table[0].rotation) < 0.002))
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
      assert.ok(Math.abs(z - launchSpeed(power) * Math.cos(pitch)) < 1e-5)
      assert.equal(Math.sign(y), Math.sign(pitch))
      assert.ok(Math.abs(y) <= power * 0.096)
      assert.ok(result.peak[0] - table[0].position.y < 0.004)
      assert.ok(!result.events.some(event => event.kind === 'caps' || event.kind === 'wall' || event.kind === 'box'))
    }
  }
})

test('a weak tabletop shot settles without a five-second skirt wobble', () => {
  const board = practice[0]
  const result = solveShot(board, board.initial, 0, { ...board.aim, power: SHOT.minPower })
  assert.equal(result.settled, true)
  assert.ok(result.duration < 1.5)
  assert.ok(result.events.every(e => e.kind !== 'wall' && e.kind !== 'caps'))
  assert.ok(result.frames.every(({ table: [p] }) => capBottomClearance(p.position, p.rotation) < 0.002))
})

test('a single cap rebounds off the sidewall without cartwheeling on flat rail shots', () => {
  const board = practice[0]
  for (const hz of [FIXED_HZ, 2160]) for (const shift of [0, 0.001, 0.002, 0.003]) {
    const table: TableState = [pose(0.21, -0.25 + shift), pose(0.35, 0.21)]
    for (const power of [0.18, 0.225, 0.38]) {
      const result = solveShot(board, table, 0, { yaw: 0, pitch: 0, offset: 0, power }, hz)
      const hit = result.events.find(e => e.kind === 'wall' && e.player === 0)
      assert.ok(hit && hit.point.y > 0.005 && hit.point.y < 0.012)
      assert.ok(result.frames.every(({ table: [p] }) =>
        capBottomClearance(p.position, p.rotation) < 0.003 &&
        p.rotation.x ** 2 + p.rotation.z ** 2 < 0.25))
      assert.ok(result.final[0].position.z > -0.26)
    }
  }
})

test('reported -73.3 degree sidewall shot stays low through weak, mid and strong releases', () => {
  const board = practice[0]
  for (const power of [0.35, 0.45, 0.60, 0.70, 0.80, 0.95, 1]) {
    const result = solveShot(board, board.initial, 0,
      { yaw: -73.3 * Math.PI / 180, pitch: -SHOT.maxPitch, offset: 0, power })
    const side = result.events.find(e => e.kind === 'wall' && e.player === 0 && e.point.x < -0.375)
    assert.ok(side, 'sidewall contact at power ' + power)
    const after = result.frames.filter(f => f.time >= side.time && f.time < side.time + 0.4)
    assert.ok(after.some(({ table: [p] }) => p.position.x > -0.34))
    for (const { table: [p] } of after) {
      assert.ok(p.rotation.x ** 2 + p.rotation.z ** 2 < 0.5, 'flip at power ' + power)
      assert.ok(capBottomClearance(p.position, p.rotation) < 0.04, 'jump at power ' + power)
    }
  }
})

test('an offset full-strength cap shot can still lift the target naturally after the rail', () => {
  const table: TableState = [pose(0.21, 0.185), pose(0.214, -0.115)]
  const result = solveShot(practice[0], table, 0, { yaw: 0, pitch: -7 * Math.PI / 180, offset: 0, power: 1 })
  const wall = result.events.find(e => e.kind === 'wall' && e.player === 1)
  assert.ok(wall)
  const clearance = (after: boolean) => Math.max(...result.frames
    .filter(frame => (frame.time >= wall.time) === after)
    .filter(frame => Math.abs(frame.table[1].position.z) < TABLE.depth / 2)
    .map(({ table: [, p] }) => capBottomClearance(p.position, p.rotation)))
  assert.ok(clearance(false) < 0.003)
  assert.ok(clearance(true) > 0.006 && clearance(true) < 0.05)
  assert.ok(result.events.some(e => e.kind === 'out' && e.player === 1 && e.point.z > TABLE.depth / 2))
})

test('slightly downward cap-to-cap strikes stay low through the first rail impact', () => {
  const board = practice[0]
  for (const pitch of [-10, -7, -4, 0]) for (const shift of [0, 0.002]) {
    const table: TableState = [pose(0.21, 0.185 + shift), board.initial[1]]
    const result = solveShot(board, table, 0, { ...board.aim, pitch: pitch * Math.PI / 180, power: 1 })
    const impact = result.events.find(e => e.kind === 'caps')
    const rail = result.events.find(e => e.kind === 'wall' && e.player === 1)
    assert.ok(impact && rail && impact.time < rail.time)
    assert.ok(result.frames.filter(f => f.time < rail.time).every(f =>
      f.table.every(p => capBottomClearance(p.position, p.rotation) < 0.003)))
  }
})

test('the box exercise has a grounded route to the target', () => {
  const board = practice[2]
  const shot = { ...board.aim, power: 0.35 }
  const direct = solveShot(board, board.initial, 0, { ...shot, yaw: 0 })
  const around = solveShot(board, board.initial, 0, shot)
  assert.equal(direct.events[0].kind, 'box')
  assert.equal(around.events[0].kind, 'caps')
  assert.ok(!around.events.some(event => event.kind === 'box'))
  assert.ok(around.frames.every(({ table: [p] }) => capBottomClearance(p.position, p.rotation) < 0.002))
})

test('the full-power shot makes cap contact and rebounds off the rear rail without passing through either', () => {
  const board = practice[0]
  const shot = { ...board.aim, power: 1 }
  const result = solveShot(board, board.initial, 0, shot)
  assert.ok(Math.abs(result.initialVelocity.z + MAX_LAUNCH_SPEED) < 1e-5)
  const runway: TableState = [pose(0.21, 0.2), pose(-0.27, 0.22)]
  const free = solveShot(board, runway, 0, shot)
  const early = free.frames.find(f => f.time >= 0.025 && f.time < free.events[0].time)
  assert.ok(early && (runway[0].position.z - early.table[0].position.z) / early.time > 9.5)

  const [hit, wall] = result.events.filter(e => e.kind === 'caps' || e.kind === 'wall')
  assert.equal(hit.kind, 'caps')
  assert.equal(wall.kind, 'wall')
  assert.equal(wall.player, 1)
  assert.ok(hit.time < wall.time)
  assert.ok(result.frames.some(f => f.time > wall.time && f.table[1].position.z > -0.18))

  for (const impact of [hit, wall]) {
    assert.ok(result.frames.some(frame => frame.time === impact.time))
    assert.ok(result.frames.some(frame => frame.time === impact.time + 1 / shotPhysicsHz(shot.power) ||
      Math.abs(frame.time - impact.time - 1 / shotPhysicsHz(shot.power)) < 1e-9))
  }
  const core = new RAPIER.RoundCylinder(CAP.height / 2 - CAP.rounding, CAP.radius - CAP.rounding, CAP.rounding)
  // Compare the oriented colliders, not just planar center separation: a
  // genuine hop can overlap the other cap in the top-down projection.
  const check = ([a, b]: TableState) => {
    const contact = core.contactShape(a.position, a.rotation, core, b.position, b.rotation, 0.004)
    assert.ok(!contact || contact.distance > -0.004)
  }
  for (const { table } of result.frames) {
    assert.ok(table.every(cap => cap.position.z >= -TABLE.depth / 2))
    check(table)
  }
  for (let t = hit.time; t <= Math.min(result.duration, wall.time + 0.22); t += 0.001) check(sampleReplay(result, t))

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
      assert.ok(Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z) > 2 * CAP.radius - 0.007)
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
  const result = solveShot(board, board.initial, 0, { ...board.aim, offset: -0.5, power: 0.5 })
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

test('aiming keeps the same close height outside a rail and inside the table', () => {
  const cap = pose(0.35, -0.265).position
  for (const aspect of [0.78, 1.5]) {
    const eyeOutside = aimPosition(cap, Math.PI, aspect)
    const eyeInside = aimPosition(cap, 0, aspect)
    assert.ok(eyeOutside.z < -TABLE.depth / 2 && eyeInside.z > cap.z)
    assert.equal(eyeOutside.y, eyeInside.y)
    assert.ok(eyeOutside.y > 0.21 && eyeOutside.y < 0.24)
  }
})

test('the close aim view sees the top of an aligned cap beyond the center obstacle', () => {
  const shooter = pose(0, 0.18).position
  const target = pose(0, -0.145).position
  for (const aspect of [0.78, 1.5]) {
    const eye = aimPosition(shooter, 0, aspect)
    const fraction = (eye.z + BOX_RADIUS) / (eye.z - target.z)
    const lineHeight = (capY: number) => eye.y + fraction * (capY - eye.y)
    assert.ok(lineHeight(target.y + CAP.height / 2) > practice[0].boxHeight + 0.002)
    assert.ok(lineHeight(target.y - CAP.height / 2) < practice[0].boxHeight)
    assert.ok(eye.z - shooter.z < 0.20)
  }
})

test('only the top of the charge gets the new 10 m/s headroom', () => {
  assert.equal(launchSpeed(0.35), 7.95 * 0.35)
  assert.equal(launchSpeed(0.7), 7.95 * 0.7)
  assert.equal(launchSpeed(0.90), 7.95 * 0.90 * (1 + 0.25 * ((0.90 - 0.7) / 0.3) ** 2))
  assert.equal(launchSpeed(1), MAX_LAUNCH_SPEED)
  assert.ok(launchSpeed(0.95) > launchSpeed(0.9))
  assert.ok(launchSpeed(0.95) < launchSpeed(1))
  assert.equal(shotPhysicsHz(0.7), FIXED_HZ)
  assert.equal(shotPhysicsHz(1), 2160)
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
