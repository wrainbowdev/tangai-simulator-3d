export type Player = 0 | 1
export type Vec3 = { x: number; y: number; z: number }
export type Rotation = Vec3 & { w: number }
export type Pose = { position: Vec3; rotation: Rotation }
export type TableState = [Pose, Pose]
export type Shot3D = { yaw: number; pitch: number; offset: number; power: number }
export type Board = { boxHeight: number; initial: TableState }

export const TABLE = { width: 0.8, depth: 0.6, thickness: 0.026 }
export const WALL = { length: 0.4, height: 0.4, thickness: 0.018 }
export const BOX_RADIUS = 0.06
// Outside dimensions from the physical reference. Mass has not been measured.
export const CAP = { radius: 0.02125, height: 0.017, mass: 0.0045, rounding: 0.0008 }
const capHalf = CAP.height / 2
export type CapShape = 'rim' | 'round-cylinder'
export const CAP_RIM_ROUNDING = 0.00022
const rimCore = CAP.radius - CAP_RIM_ROUNDING
// Convex core, from underside to crown, used for tabletop support.
const capCoreProfile = [
  [rimCore - 0.00025, -capHalf + CAP_RIM_ROUNDING],
  [rimCore, -capHalf + 0.0005],
  [rimCore - 0.00085, capHalf - CAP_RIM_ROUNDING - 0.00115],
  [rimCore - 0.00145, capHalf - CAP_RIM_ROUNDING],
] as const
export const CAP_RIM_VERTICES = new Float32Array(capCoreProfile.flatMap(([r, y]) =>
  Array.from({ length: 48 }, (_, i) => {
    const a = i * 2 * Math.PI / 48
    return [r * Math.cos(a), y, r * Math.sin(a)]
  }).flat()))

// Model lateral rail contact at the sidewall rather than on the thin lower
// lip. Keep the full radius and restitution, but reduce the torque lever.
const capRailProfile = [
  [rimCore - 0.00050, -capHalf + CAP_RIM_ROUNDING],
  [rimCore, -capHalf + 0.0085],
  [rimCore - 0.00085, capHalf - CAP_RIM_ROUNDING - 0.00115],
  [rimCore - 0.00145, capHalf - CAP_RIM_ROUNDING],
] as const
export const CAP_RAIL_VERTICES = new Float32Array(capRailProfile.flatMap(([r, y]) =>
  Array.from({ length: 48 }, (_, i) => {
    const a = i * 2 * Math.PI / 48
    return [r * Math.cos(a), y, r * Math.sin(a)]
  }).flat()))

// Rounded convex envelope for the simulated strike position. The visual
// shell also has the small concave transition from the lip into the wall.
const normals = capCoreProfile.slice(1).map(([r, y], i) => {
  const [prevR, prevY] = capCoreProfile[i]
  return Math.atan2(prevR - r, y - prevY)
})
const capContactProfile = capCoreProfile.flatMap(([r, y], i) => {
  const from = normals[i - 1] ?? -Math.PI / 2
  const to = normals[i] ?? Math.PI / 2
  return Array.from({ length: 5 }, (_, j) => {
    const a = from + (to - from) * j / 4
    return [r + CAP_RIM_ROUNDING * Math.cos(a), y + CAP_RIM_ROUNDING * Math.sin(a)] as const
  })
})
const upperStrike = capContactProfile.findIndex(([, y]) => y >= 0)
const [strikeLoR, strikeLoY] = capContactProfile[upperStrike - 1]
const [strikeHiR, strikeHiY] = capContactProfile[upperStrike]
const capStrikeRadius = strikeLoR + (strikeHiR - strikeLoR) * (-strikeLoY) / (strikeHiY - strikeLoY)
export const SHOT = { chargeMs: 1450, minPower: 0.05, maxPitch: Math.PI / 15, maxOffset: 0.65 }
export const MAX_LAUNCH_SPEED = 10
export const FIXED_HZ = 1440
export const SAMPLE_HZ = 30

export const walls = [
  { x: 0, z: -TABLE.depth / 2 - WALL.thickness / 2,
    width: TABLE.width + 2 * WALL.thickness, depth: WALL.thickness },
  ...[-1, 1].map(side => ({
    x: side * (TABLE.width / 2 + WALL.thickness / 2),
    z: (WALL.length - TABLE.depth) / 2, width: WALL.thickness, depth: WALL.length,
  })),
]

export function other(player: Player): Player {
  return player === 0 ? 1 : 0
}

export function pose(x: number, z: number): Pose {
  return {
    position: { x, y: CAP.height / 2 + 0.0002, z },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  }
}

/** Same 80 × 60 cm board coordinates as the 2D game, measured from its back-left corner. */
export function duelFormation(roundNumber = 1, rackNumber = 1): TableState {
  const angle = (seat: Player) => ((seat + roundNumber + rackNumber) * 0.9) % (2 * Math.PI)
  const cap = (seat: Player): Pose => {
    const slot = (seat + roundNumber + rackNumber) % 2
    const a = -angle(seat) / 2 // clockwise on the table when seen from above
    const p = pose(slot === 0 ? -0.2 : 0.2, 0.12)
    return { ...p, rotation: { x: 0, y: Math.sin(a), z: 0, w: Math.cos(a) } }
  }
  return [cap(0), cap(1)]
}

export const matchBoard: Board = { boxHeight: 0.048, initial: duelFormation() }

// Conservative support of the rounded convex core, including the rounded skirt.
// The axis is signed because each end of the cap has a different radius.
export function capBottomClearance(position: Vec3, rotation: Rotation, shape: CapShape = 'rim') {
  const ay = Math.max(-1, Math.min(1, 1 - 2 * (rotation.x ** 2 + rotation.z ** 2)))
  const ar = Math.sqrt(Math.max(0, 1 - ay ** 2))
  const extent = shape === 'rim'
    ? Math.max(...capCoreProfile.map(([r, y]) => r * ar - y * ay)) + CAP_RIM_ROUNDING
    : (capHalf - CAP.rounding) * Math.abs(ay) + (CAP.radius - CAP.rounding) * ar + CAP.rounding
  return position.y - extent
}

export function yawToward(from: Vec3, to: Vec3): number {
  return Math.atan2(to.x - from.x, from.z - to.z)
}

export function forward(yaw: number): Vec3 {
  return { x: Math.sin(yaw), y: 0, z: -Math.cos(yaw) }
}

export function chargePower(elapsedMs: number) {
  const cycle = Math.max(0, elapsedMs) / SHOT.chargeMs % 2
  const sweep = 1 - Math.abs(cycle - 1)
  return SHOT.minPower + (1 - SHOT.minPower) * sweep ** 4
}

// Preserve the low-power calibration; blend in headroom above 70%.
export function launchSpeed(power: number) {
  const high = Math.max(0, (power - 0.7) / 0.3)
  const previous = 7.95 * power * (1 + 0.25 * high ** 2)
  const top = Math.max(0, (power - 0.90) / 0.10)
  return previous + (MAX_LAUNCH_SPEED - 9.9375) * top ** 2
}

// The boosted range moves too far per base step at impact. Choose once
// per shot so both browser and room authority use the same integration.
export function shotPhysicsHz(power: number) {
  return launchSpeed(power) > 7.95 ? 2160 : FIXED_HZ
}

export function shotGeometry(center: Vec3, shot: Shot3D, shape: CapShape = 'rim') {
  const heading = forward(shot.yaw)
  const right = { x: -heading.z, z: heading.x }
  const radius = shape === 'rim' ? capStrikeRadius : CAP.radius
  const lateral = shot.offset * radius
  const rear = Math.sqrt(radius ** 2 - lateral ** 2)
  const point = {
    x: center.x - rear * heading.x + lateral * right.x,
    y: center.y,
    z: center.z - rear * heading.z + lateral * right.z,
  }
  const fingerDirection = {
    x: heading.x * Math.cos(shot.pitch),
    y: Math.sin(shot.pitch),
    z: heading.z * Math.cos(shot.pitch),
  }
  // Shorten an upward pointing guide where its tail would go below the table.
  const length = fingerDirection.y > 0
    ? Math.min(0.045, Math.max(0.014, (point.y - 0.001) / fingerDirection.y))
    : 0.045
  const fingerStart = {
    x: point.x - length * fingerDirection.x,
    y: point.y - length * fingerDirection.y,
    z: point.z - length * fingerDirection.z,
  }
  return { point, fingerDirection, fingerStart, length }
}

export function validShot(input: unknown): input is Shot3D {
  if (!input || typeof input !== 'object') return false
  const { yaw, pitch, offset, power } = input as Shot3D
  return Number.isFinite(yaw) && Math.abs(yaw) <= Math.PI &&
    Number.isFinite(pitch) && Math.abs(pitch) <= SHOT.maxPitch &&
    Number.isFinite(offset) && Math.abs(offset) <= SHOT.maxOffset &&
    Number.isFinite(power) && power >= SHOT.minPower && power <= 1
}

export type ShotEvent<Seat extends number = Player> = {
  time: number
  kind: 'caps' | 'wall' | 'box' | 'land' | 'out'
  player: Seat
  point: Vec3
}
export type ShotFrame<T extends readonly Pose[] = TableState> = { time: number; table: T }
type PerCap<T extends readonly Pose[], Value> = { [K in keyof T]: Value }
export type ShotResult<T extends readonly Pose[] = TableState, Seat extends number = Player> = {
  shot: Shot3D
  shooter: Seat
  duration: number
  frames: ShotFrame<T>[]
  events: ShotEvent<Seat>[]
  final: T
  out: PerCap<T, boolean>
  peak: PerCap<T, number>
  initialVelocity: Vec3
  spin: number
  settled: boolean
  obstacleRemainedHollow?: boolean
  obstacleClosedAt?: number
}
