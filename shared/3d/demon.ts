import { solveShot } from './physics'
import { BOX_RADIUS, CAP, TABLE, WALL, pose, validShot } from './shot'
import type { Pose, Shot3D, ShotResult } from './shot'

export const DEMON_SEATS = [0, 1, 2, 3] as const
export const DEMON_NAMES = ['魔王', '勇士 1', '勇士 2', '勇士 3'] as const
export const DEMON_BOARD = { boxHeight: 0.048 }
export type DemonSeat = typeof DEMON_SEATS[number]
export type Four<T> = [T, T, T, T]
export type DemonTable = Four<Pose>
export type DemonShotResult = ShotResult<DemonTable, DemonSeat>
export type DemonFormation = 'line' | 'triangle' | 'diamond' | 'box'
export type DemonState = {
  phase: 'setup' | 'playing' | 'revive-place' | 'finished'
  table: DemonTable
  active: DemonSeat
  alive: Four<boolean>
  reviveAt: Four<number | null>
  bigRound: number
  lives: number
  shotsRemaining: number
  revival: 'warrior' | 'demon' | null
  resume: { round: number; seat: DemonSeat } | null
  winner: 'demon' | 'warriors' | null
  turnId: number
  message: string
}

const r = CAP.radius
const diameter = r * 2
const maxX = TABLE.width / 2 - r
const maxZ = TABLE.depth / 2 - r
const baseline = maxZ - 0.0035
const bandStart = -TABLE.depth / 2 + WALL.length + 0.005
const joinTolerance = 0.0085
const centerClearance = BOX_RADIUS + r + 0.0005
const offTable = (): Pose => ({ ...pose(0, 0), position: { x: 0, y: -0.19, z: 0 } })
const inBounds = (x: number, z: number) => Number.isFinite(x) && Number.isFinite(z) &&
  Math.abs(x) <= maxX + 1e-8 && Math.abs(z) <= maxZ + 1e-8
const distance = (a: Pose, b: Pose) => Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z)

export function demonFormation(preset: DemonFormation): DemonTable {
  const d = diameter + 0.0008
  switch (preset) {
    case 'triangle': return [pose(0, baseline - d), pose(-d, baseline), pose(0, baseline), pose(d, baseline)]
    case 'diamond': {
      const h = d * Math.sqrt(3) / 2
      return [pose(0, baseline - 2 * h), pose(-d / 2, baseline - h), pose(d / 2, baseline - h), pose(0, baseline)]
    }
    case 'box': return [pose(-d / 2, baseline - d), pose(d / 2, baseline - d), pose(-d / 2, baseline), pose(d / 2, baseline)]
    default: return [pose(-1.5 * d, baseline), pose(-0.5 * d, baseline), pose(0.5 * d, baseline), pose(1.5 * d, baseline)]
  }
}

export function newDemon(): DemonState {
  return {
    phase: 'setup', table: demonFormation('line'), active: 0,
    alive: [true, true, true, true], reviveAt: [null, null, null, null],
    bigRound: 1, lives: 2, shotsRemaining: 2, revival: null, resume: null, winner: null,
    turnId: 0, message: '魔王在开放桌沿摆放 4 枚盖子，四枚必须连成一组。',
  }
}

export function validDemonSetup(table: DemonTable) {
  if (!table.every(({ position: { x, z } }) => inBounds(x, z) && z >= bandStart)) return false
  if (!table.some(({ position: { z } }) => z >= maxZ - 0.022)) return false
  for (const i of DEMON_SEATS) for (const j of DEMON_SEATS) {
    if (i < j && distance(table[i], table[j]) < diameter - 1e-6) return false
  }
  const visited = new Set<DemonSeat>([0])
  for (const i of visited) for (const j of DEMON_SEATS) {
    if (distance(table[i], table[j]) <= diameter + joinTolerance) visited.add(j)
  }
  return visited.size === 4
}

export function placeDemonStart(state: DemonState, xs: Four<number>, zs?: Four<number>): DemonState | undefined {
  if (state.phase !== 'setup' || !Array.isArray(xs) || xs.length !== 4 ||
    (zs !== undefined && (!Array.isArray(zs) || zs.length !== 4))) return
  const table = DEMON_SEATS.map(i => pose(xs[i], zs === undefined ? baseline : zs[i])) as DemonTable
  if (!validDemonSetup(table)) return
  return { ...state, table, phase: 'playing', turnId: state.turnId + 1,
    message: '第 1 大回合全员禁杀，魔王先弹 2 次。' }
}

/** Drag within the opening band; positively snap to the closest cap. */
export function slideDemonSetup(table: DemonTable, seat: DemonSeat, rawX: number, rawZ: number): DemonTable {
  const clampX = (x: number) => Math.max(-maxX, Math.min(maxX, x))
  const clampZ = (z: number) => Math.max(bandStart, Math.min(maxZ, z))
  let x = clampX(rawX), z = clampZ(rawZ)
  if (Math.abs(z - baseline) < 0.015) z = baseline
  const others = DEMON_SEATS.filter(i => i !== seat).map(i => table[i].position)
  const nearest = [...others].sort((a, b) => Math.hypot(x - a.x, z - a.z) - Math.hypot(x - b.x, z - b.z))[0]
  const distanceTo = Math.hypot(x - nearest.x, z - nearest.z)
  if (distanceTo > 0.001 && distanceTo < diameter + 0.02) {
    const scale = (diameter + 0.0008) / distanceTo
    x = clampX(nearest.x + (x - nearest.x) * scale)
    z = clampZ(nearest.z + (z - nearest.z) * scale)
  }
  const next = [...table] as DemonTable
  next[seat] = pose(x, z)
  return next
}

export function placeDemonRevival(state: DemonState, x: number, z: number): DemonState | undefined {
  if (state.phase !== 'revive-place' || !inBounds(x, z) || Math.hypot(x, z) < centerClearance) return
  const table = [...state.table] as DemonTable
  const alive = [...state.alive] as Four<boolean>
  table[0] = pose(x, z)
  alive[0] = true
  return { ...state, table, alive, phase: 'playing', shotsRemaining: 1, turnId: state.turnId + 1,
    message: '魔王复活落地，可免碰盖弹射 1 次。' }
}

function nextSeat(state: DemonState, round: number, from: DemonSeat, prefix: string): DemonState {
  for (let offset = 0; offset <= 4; offset++) {
    const seat = ((from + offset) % 4) as DemonSeat
    const bigRound = round + Math.floor((from + offset) / 4)
    const at = state.reviveAt[seat]
    const reviving = seat !== 0 && !state.alive[seat] && at !== null && at <= bigRound
    if (!state.alive[seat] && !reviving) continue
    const table = [...state.table] as DemonTable
    const reviveAt = [...state.reviveAt] as Four<number | null>
    const alive = [...state.alive] as Four<boolean>
    if (reviving) {
      table[seat] = pose(0, 0)
      reviveAt[seat] = null
      alive[seat] = true
    }
    return { ...state, active: seat, bigRound, shotsRemaining: seat === 0 && state.lives === 2 ? 2 : 1,
      revival: reviving ? 'warrior' : null, resume: null, table, reviveAt, alive,
      message: prefix + (reviving ? DEMON_NAMES[seat] + '从空心圆柱复活，请向外弹出。' :
        (state.bigRound === 1 && bigRound > 1 ? '第 2 大回合开始，解锁击杀。' : '') + '轮到' + DEMON_NAMES[seat] + '。') }
  }
  return state
}

/** Restore legal separation after a ghost shot, moving only the reviving cap. */
function separateGhost(table: DemonTable, ghost: DemonSeat, alive: Four<boolean>) {
  const original = table[ghost]
  const { x, y, z } = original.position
  const obstacles = DEMON_SEATS.filter(i => i !== ghost && alive[i] &&
    Math.abs(table[i].position.y - y) < CAP.height).map(i => {
    const p = table[i].position
    return { x: p.x, z: p.z, r: diameter + 0.0008 }
  })
  if (y < DEMON_BOARD.boxHeight + CAP.height / 2) {
    obstacles.push({ x: 0, z: 0, r: centerClearance })
  }
  if (!obstacles.some(p => Math.hypot(x - p.x, z - p.z) < p.r)) return original
  let best: { x: number; z: number; d: number } | undefined
  // Solve each ray's forbidden intervals exactly, and choose the nearest legal
  // candidate over 360 directions. This also handles several touching neighbours.
  for (let i = 0; i < 360; i++) {
    const a = i * Math.PI / 180, ux = Math.cos(a), uz = Math.sin(a)
    const intervals = obstacles.flatMap(p => {
      const dx = p.x - x, dz = p.z - z, projection = dx * ux + dz * uz
      const discriminant = p.r * p.r - (dx * dx + dz * dz - projection * projection)
      if (discriminant < 0) return []
      const half = Math.sqrt(discriminant)
      return [{ from: projection - half, to: projection + half }]
    }).sort((a, b) => a.from - b.from)
    let d = 0
    for (const interval of intervals) if (interval.from <= d && interval.to >= d) d = interval.to + 1e-7
    const px = x + ux * d, pz = z + uz * d
    if (inBounds(px, pz) && (!best || d < best.d)) best = { x: px, z: pz, d }
  }
  return best ? { ...original, position: { x: best.x, y, z: best.z } } : original
}

export function applyDemonResult(state: DemonState, result: DemonShotResult): DemonState {
  if (state.phase !== 'playing') return state
  const replayed = { ...state, turnId: state.turnId + 1 }
  const fallen = DEMON_SEATS.filter(i => state.alive[i] && result.out[i])
  if (state.revival === 'warrior' && result.obstacleRemainedHollow)
    return { ...replayed, message: '未弹出中央圆柱，已复位，请重弹。' }
  if (state.bigRound === 1 && fallen.length)
    return { ...replayed, message: '第 1 大回合禁止击杀或落桌，已复位，请重弹。' }
  const live = [...state.alive] as Four<boolean>, reviveAt = [...state.reviveAt] as Four<number | null>
  const table = [...result.final] as DemonTable
  for (const i of fallen) {
    live[i] = false
    table[i] = offTable()
    if (i !== 0) reviveAt[i] = state.bigRound + 2
  }
  if (state.revival && live[state.active]) table[state.active] = separateGhost(table, state.active, live)
  const demonFell = fallen.includes(0)
  const next = { ...replayed, table, alive: live, reviveAt, lives: state.lives - Number(demonFell) }
  if (next.lives === 0)
    return { ...next, phase: 'finished', winner: 'warriors', shotsRemaining: 0, message: '魔王两条命耗尽。勇士阵营获胜！' }
  if (!live[1] && !live[2] && !live[3])
    return { ...next, phase: 'finished', winner: 'demon', shotsRemaining: 0, message: '三位勇士同时出局。魔王获胜！' }
  if (demonFell) {
    const round = state.bigRound + Number(state.active === 3)
    const seat = state.active === 0 || state.active === 3 ? 1 : (state.active + 1) as DemonSeat
    return { ...next, phase: 'revive-place', active: 0, bigRound: round,
      revival: 'demon', resume: { round, seat }, shotsRemaining: 1,
      message: '魔王失去第 1 条命，请选择复活落点。此后每回合限弹 1 次。' }
  }
  const prefix = fallen.length ? fallen.map(i => DEMON_NAMES[i]).join('、') + '出局，第 ' + (state.bigRound + 2) + ' 大回合复活。' : ''
  if (state.active === 0 && state.shotsRemaining > 1 && !state.revival)
    return { ...next, shotsRemaining: state.shotsRemaining - 1, message: prefix + '魔王还有 1 弹。' }
  if (state.resume) return nextSeat(next, state.resume.round, state.resume.seat, prefix)
  return state.active === 3 ? nextSeat(next, state.bigRound + 1, 0, prefix)
    : nextSeat(next, state.bigRound, (state.active + 1) as DemonSeat, prefix)
}

export function resolveDemonShot(state: DemonState, shot: Shot3D, hz?: number) {
  if (state.phase !== 'playing' || !validShot(shot) || !state.alive[state.active]) return
  const result = solveShot(DEMON_BOARD, state.table, state.active, shot, hz, {
    active: state.alive,
    ghostSeat: state.revival ? state.active : undefined,
    hollowForSeat: state.revival === 'warrior' ? state.active : undefined,
  })
  return { state: applyDemonResult(state, result), result }
}
