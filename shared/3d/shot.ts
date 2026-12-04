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
export const CAP = { radius: 0.032, height: 0.015, mass: 0.0045, bevel: 0.0015 }
export const SHOT = { chargeMs: 1450, minPower: 0.05, maxPitch: Math.PI / 15, maxOffset: 0.65 }
export const FIXED_HZ = 720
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

// Vertical support of the solid cylinder at the pose used by Rapier.
export function capBottomClearance(position: Vec3, rotation: Rotation) {
  const axisY = Math.min(1, Math.abs(1 - 2 * (rotation.x ** 2 + rotation.z ** 2)))
  const extent = CAP.height / 2 * axisY + CAP.radius * Math.sqrt(1 - axisY ** 2)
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

export function shotGeometry(center: Vec3, shot: Shot3D) {
  const heading = forward(shot.yaw)
  const right = { x: -heading.z, z: heading.x }
  const lateral = shot.offset * CAP.radius
  const rear = Math.sqrt(CAP.radius ** 2 - lateral ** 2)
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
