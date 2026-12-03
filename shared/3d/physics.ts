import RAPIER from '@dimforge/rapier3d-compat'
import {
  BOX_RADIUS, CAP, FIXED_HZ, SAMPLE_HZ, SHOT, TABLE, WALL, capBottomClearance, shotGeometry, walls,
} from './shot'
import type { Board, Player, Pose, Shot3D, ShotEvent, ShotFrame, ShotResult, TableState, Vec3 } from './shot'

let ready: Promise<void> | undefined
export function initPhysics() {
  return ready ??= RAPIER.init()
}

const copyVector = ({ x, y, z }: Vec3): Vec3 => ({ x, y, z })

const horizontalImpulseAtFullPower = CAP.mass * 7.95
const upwardImpulseAtFullPower = CAP.mass * 0.095
const downwardImpulseAtFullPower = CAP.mass * 0.075
const hasClearedSurface = (p: Vec3) =>
  Math.abs(p.x) > TABLE.width / 2 + CAP.radius || Math.abs(p.z) > TABLE.depth / 2 + CAP.radius

// Once a descending cap is fully below the table slab, it cannot land on top again.
export function wentOut(position: Vec3, verticalSpeed: number) {
  return verticalSpeed < 0 && position.y < -TABLE.thickness - CAP.radius && hasClearedSurface(position)
}

function isCloseMovingPair(a: RAPIER.RigidBody, b: RAPIER.RigidBody) {
  const p = a.translation()
  const q = b.translation()
  if (Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) > CAP.radius * 3) return false
  const v = a.linvel()
  const w = b.linvel()
  return Math.hypot(v.x - w.x, v.y - w.y, v.z - w.z) > 0.12
}

type ShotOptions = {
  active?: readonly boolean[]
  ghostSeat?: number
  hollowForSeat?: number
}

// Rapier uses a 16-bit membership and a 16-bit filter. A revival cap can
// ignore other caps without disabling either the table or the outer walls.
const group = (member: number, mask: number) => (member << 16) | mask
const worldGroup = 1
const capGroup = 2
const ghostGroup = 4
const boxGroup = 8

type CapSeat<T extends readonly Pose[]> = T extends TableState ? Player :
  T extends [Pose, Pose, Pose, Pose] ? 0 | 1 | 2 | 3 : number

export function solveShot<T extends readonly Pose[]>(
  board: Pick<Board, 'boxHeight'> & { initial?: T }, table: T, shooter: CapSeat<T>, shot: Shot3D, hz = FIXED_HZ,
  options?: ShotOptions,
): ShotResult<T, CapSeat<T>> {
  type Seat = CapSeat<T>
  const players = table.map((_, i) => i)
  let hollow = options?.hollowForSeat !== undefined
  let obstacleClosedAt: number | undefined
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  const queue = new RAPIER.EventQueue(true)
  world.timestep = 1 / hz
  world.lengthUnit = CAP.radius
  world.numSolverIterations = 12
  // The new full-speed cap moves about 11 mm per step. Predict the last 6 mm
  // of approach and use a stiffer contact to limit overlap during a rebound.
  world.integrationParameters.normalizedPredictionDistance = 0.006 / world.lengthUnit
  world.integrationParameters.contact_natural_frequency = 220
  world.maxCcdSubsteps = 4

  try {
    const base = world.createCollider(RAPIER.ColliderDesc
      .cuboid(TABLE.width / 2, TABLE.thickness / 2, TABLE.depth / 2)
      .setTranslation(0, -TABLE.thickness / 2, 0).setFriction(0.27)
      .setRestitution(0).setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min))
    const obstacle = world.createCollider(RAPIER.ColliderDesc
      .cylinder(board.boxHeight / 2, BOX_RADIUS).setTranslation(0, board.boxHeight / 2, 0)
      .setFriction(0.23).setRestitution(0.22))
    const wallHandles = walls.map(wall => world.createCollider(RAPIER.ColliderDesc
      .cuboid(wall.width / 2, WALL.height / 2, wall.depth / 2)
      .setTranslation(wall.x, WALL.height / 2, wall.z)
      .setFriction(0.27).setRestitution(0.28)).handle)

    if (options?.ghostSeat !== undefined) {
      obstacle.setCollisionGroups(group(boxGroup, capGroup | (hollow ? 0 : ghostGroup)))
    }
    const caps = table.map(({ position, rotation }, i) => {
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(position.x, position.y, position.z).setRotation(rotation)
        .setCcdEnabled(true).setLinearDamping(0.5).setAngularDamping(1.15))
      const collider = world.createCollider(RAPIER.ColliderDesc
        .cylinder(CAP.height / 2, CAP.radius)
        .setMass(CAP.mass).setFriction(0.23).setRestitution(0.10)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS), body)
      if (options?.ghostSeat !== undefined) {
        collider.setCollisionGroups(i === options.ghostSeat
          ? group(ghostGroup, worldGroup | boxGroup)
          : group(capGroup, worldGroup | capGroup | boxGroup))
      }
      if (options?.active?.[i] === false) body.setEnabled(false)
      return { body, collider }
    })

    const contactPoint = (a: number, b: number, fallback: Vec3): Vec3 => {
      let point: Vec3 | undefined
      world.contactPair(world.getCollider(a), world.getCollider(b), manifold => {
        if (point || manifold.numSolverContacts() === 0) return
        const contact = manifold.solverContactPoint(0)
        if (contact) point = copyVector(contact)
      })
      return point ?? copyVector(fallback)
    }

    const measure = (): T => players.map(i => {
      const body = caps[i].body
      const rotation = body.rotation()
      return { position: copyVector(body.translation()), rotation: { ...copyVector(rotation), w: rotation.w } }
    }) as unknown as T

    const initial = measure()
    const frames: ShotFrame<T>[] = [{ time: 0, table: initial }]
    const events: ShotEvent<Seat>[] = []
    const out = players.map(i => options?.active?.[i] === false)
    const peak = initial.map(pose => pose.position.y)
    const airborne = players.map(() => false)
    const grounded = players.map(() => false)
    const { point, fingerDirection } = shotGeometry(initial[shooter].position, shot)
    const planarImpulse = horizontalImpulseAtFullPower * shot.power
    // The cap receives only a small fraction of the finger's vertical component.
    // It has its own scale so stronger planar shots do not increase the lift limit.
    const verticalFraction = fingerDirection.y / Math.sin(SHOT.maxPitch)
    const verticalLimit = verticalFraction >= 0 ? upwardImpulseAtFullPower : downwardImpulseAtFullPower
    caps[shooter].body.applyImpulseAtPoint({
      x: fingerDirection.x * planarImpulse,
      y: verticalFraction * shot.power * verticalLimit,
      z: fingerDirection.z * planarImpulse,
    }, point, true)
    const initialVelocity = copyVector(caps[shooter].body.linvel())
    const spin = caps[shooter].body.angvel().y

    let stillTicks = 0
    let tick = 0
    let settled = false
    const sampleEvery = Math.max(1, Math.round(hz / SAMPLE_HZ))
    let recordNext = false
    for (; tick < hz * 5; ) {
      tick++
      world.step(queue)
      if (hollow) {
        const p = caps[options!.hollowForSeat!].body.translation()
        if (Math.hypot(p.x, p.z) >= BOX_RADIUS + CAP.radius + 0.001) {
          hollow = false
          obstacleClosedAt = tick / hz
          obstacle.setCollisionGroups(group(boxGroup, capGroup | ghostGroup))
        }
      }
      const time = tick / hz
      const eventCount = events.length
      queue.drainCollisionEvents((a, b, started) => {
        if (a === base.handle || b === base.handle) {
          const index = caps.findIndex(cap => cap.collider.handle === (a === base.handle ? b : a))
          if (index !== -1) grounded[index] = started
          return
        }
        if (!started) return
        const first = caps.findIndex(cap => cap.collider.handle === a)
        const second = caps.findIndex(cap => cap.collider.handle === b)
        if (first !== -1 && second !== -1) {
          const p = caps[first].body.translation()
          const q = caps[second].body.translation()
          events.push({ time, kind: 'caps', player: shooter,
            point: contactPoint(a, b, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z + q.z) / 2 }) })
          return
        }
        const player = Math.max(first, second)
        if (player === -1 || out[player]) return
        const fixed = first === -1 ? a : b
        const kind = fixed === obstacle.handle ? 'box' : wallHandles.includes(fixed) ? 'wall' : undefined
        if (kind) events.push({ time, kind, player: player as Seat,
          point: contactPoint(a, b, caps[player].body.translation()) })
      })

      let still = true
      for (const i of players) {
        if (out[i]) continue
        const body = caps[i].body
        const p = body.translation()
        const v = body.linvel()
        const w = body.angvel()
        peak[i] = Math.max(peak[i], p.y)
        // Speculative contact can persist while the cap is slightly off the
        // table. A tilted rim also raises the center before it clears the wood.
        if (airborne[i] || p.y > CAP.height / 2 + 0.001) {
          const clearance = capBottomClearance(p, body.rotation())
          if (clearance >= 0.002) airborne[i] = true
          else if (airborne[i] && grounded[i] && clearance <= 0.0005) {
            events.push({ time, kind: 'land', player: i as Seat, point: copyVector(p) })
            airborne[i] = false
          }
        }
        if (wentOut(p, v.y)) {
          out[i] = true
          events.push({ time, kind: 'out', player: i as Seat, point: copyVector(p) })
          body.setEnabled(false)
        } else {
          // A settled cap can also rest atop the obstacle.
          still &&= Math.hypot(v.x, v.y, v.z) < 0.018 && Math.hypot(w.x, w.y, w.z) < 1.0
        }
      }
      // Keep the normal 30 Hz stream, with extra samples for each impact and
      // close, fast passes where interpolating distant frames can overlap.
      const tracedEvent = events.length !== eventCount
      const closePass = players.some(i => !out[i] && players.some(j => j > i && !out[j] && isCloseMovingPair(caps[i].body, caps[j].body)))
      if (tick % sampleEvery === 0 || tracedEvent || recordNext || closePass) {
        frames.push({ time, table: measure() })
      }
      recordNext = tracedEvent
      stillTicks = still ? stillTicks + 1 : 0
      if (stillTicks >= Math.ceil(hz * 0.2)) {
        settled = true
        break
      }
    }
    const final = measure()
    const duration = tick / hz
    if (frames.at(-1)?.time !== duration) frames.push({ time: duration, table: final })
    return { shot: { ...shot }, shooter, duration, frames, events, final, initialVelocity, spin, settled,
      out: out as ShotResult<T, Seat>['out'], peak: peak as ShotResult<T, Seat>['peak'],
      ...(options?.hollowForSeat !== undefined ? { obstacleRemainedHollow: hollow, obstacleClosedAt } : {}), }
  } finally {
    queue.free()
    world.free()
  }
}
