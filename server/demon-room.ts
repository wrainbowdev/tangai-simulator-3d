import { readProfile } from '../shared/3d/profile'
import type { PlayerProfile } from '../shared/3d/profile'
import { randomBytes, randomInt } from 'node:crypto'
import type { RoomSocket } from './room-socket'
import { newDemon, placeDemonStart, placeDemonRevival, resolveDemonShot } from '../shared/3d/demon'
import type { DemonSeat } from '../shared/3d/demon'
import type { DemonReplayRecord, DemonRoomSnapshot, Four } from '../shared/3d/demon-protocol'
import { validShot } from '../shared/3d/shot'
import type { RoomMessage } from '../shared/3d/protocol'

const seats = [0, 1, 2, 3] as const
const graceMs = 60_000
const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const four = <T>(value: T): Four<T> => [value, value, value, value]
type Occupant = { token: string; profile: PlayerProfile; socket?: RoomSocket; expiry?: ReturnType<typeof setTimeout> }
type Room = {
  state: DemonRoomSnapshot
  occupants: Four<Occupant | null>
  receipts: Four<Map<string, number>>
  replay?: DemonReplayRecord
}
type DemonRoomMessage = RoomMessage<DemonRoomSnapshot, DemonReplayRecord, DemonSeat>

function send(socket: RoomSocket, message: DemonRoomMessage) {
  if (socket.readyState === 1) socket.send(JSON.stringify(message))
}
function issue(socket: RoomSocket, code: string, message: string, state?: DemonRoomSnapshot) {
  send(socket, { type: 'error_3d', code, message, state, now: Date.now() })
}
function broadcast(room: Room, message: DemonRoomMessage) {
  for (const occupant of room.occupants) if (occupant?.socket) send(occupant.socket, message)
}
function snapshot(room: Room) {
  const now = Date.now()
  broadcast(room, { type: 'snapshot_3d', now, state: room.state,
    replay: now < room.state.nextAt ? room.replay : undefined })
}
function startWhenReady(room: Room) {
  const state = room.state
  if ((state.phase !== 'lobby' && state.phase !== 'finished') ||
    !state.ready.every(Boolean) || !state.connected.every(Boolean)) return
  state.match = { ...newDemon(), turnId: state.match.turnId + 1 }
  state.phase = 'playing'
  state.ready = four(false)
  state.aiming = null
  state.accepted = four(null)
  state.nextAt = 0
  room.replay = undefined
  room.receipts.forEach(r => r.clear())
}
function validFour(input: unknown): input is Four<number> {
  return Array.isArray(input) && input.length === 4 && input.every(Number.isFinite)
}

export function demonRoomServer() {
  const rooms = new Map<string, Room>()
  const membership = new Map<RoomSocket, { room: Room; seat: DemonSeat }>()
  function setSeat(room: Room, seat: DemonSeat, socket: RoomSocket, occupant: Occupant) {
    if (occupant.expiry) clearTimeout(occupant.expiry)
    if (occupant.socket && occupant.socket !== socket) {
      membership.delete(occupant.socket)
      occupant.socket.close(4001, 'Seat resumed')
    }
    occupant.expiry = undefined
    occupant.socket = socket
    room.occupants[seat] = occupant
    membership.set(socket, { room, seat })
    const profiles = room.state.profiles ??= four(null)
    profiles[seat] = occupant.profile
    room.state.present[seat] = room.state.connected[seat] = true
    startWhenReady(room)
    room.state.version++
    send(socket, { type: 'seat_3d', code: room.state.code, seat, token: occupant.token })
    snapshot(room)
  }

  function detach(socket: RoomSocket, leave: boolean) {
    const entry = membership.get(socket)
    if (!entry) return
    membership.delete(socket)
    const { room, seat } = entry
    const { state } = room
    const occupant = room.occupants[seat]
    if (occupant?.socket !== socket) return
    occupant.socket = undefined
    state.connected[seat] = false
    if (state.aiming === state.roleBySeat[seat]) state.aiming = null
    state.version++
    const expire = () => {
      room.occupants[seat] = null
      state.present[seat] = state.ready[seat] = false
      if (state.profiles) state.profiles[seat] = null
      if (state.phase === 'playing' || state.phase === 'finished') state.phase = 'abandoned'
      state.version++
      if (!room.occupants.some(Boolean)) rooms.delete(state.code)
      else snapshot(room)
    }
    if (leave) expire()
    else {
      occupant.expiry = setTimeout(expire, graceMs)
      occupant.expiry.unref?.()
      snapshot(room)
    }
  }

  function onMessage(socket: RoomSocket, m: Record<string, unknown>) {
    const entry = membership.get(socket)
    if (m.type === 'create_3d' && !entry) {
      if (rooms.size >= 128) return issue(socket, 'capacity', '本机魔王房已满。')
      let code: string
      do {
        code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('')
      } while (rooms.has(code))
      const room: Room = {
        state: { code, version: 0, phase: 'lobby', match: newDemon(),
          present: four(false), ready: four(false), connected: four(false),
          roleBySeat: [0, 1, 2, 3], aiming: null, accepted: four(null), nextAt: 0 },
        occupants: four(null), receipts: [new Map(), new Map(), new Map(), new Map()],
      }
      rooms.set(code, room)
      setSeat(room, 0, socket, { token: randomBytes(24).toString('hex'), profile: readProfile(m.profile) })
      return
    }

    if ((m.type === 'join_3d' || m.type === 'resume_3d') && !entry) {
      const room = typeof m.code === 'string' ? rooms.get(m.code) : undefined
      if (!room) return issue(socket, 'missing', '魔王房不存在或已关闭。')
      if (m.type === 'resume_3d') {
        if (typeof m.token !== 'string') return issue(socket, 'expired', '席位已失效。')
        const seat = seats.find(i => room.occupants[i]?.token === m.token)
        if (seat === undefined) return issue(socket, 'expired', '席位已失效。')
        setSeat(room, seat, socket, room.occupants[seat]!)
      } else {
        const seat = seats.find(i => !room.occupants[i])
        if (seat === undefined || room.state.phase !== 'lobby') {
          return issue(socket, 'room-unavailable', '房间已满或已经开局。')
        }
        setSeat(room, seat, socket, { token: randomBytes(24).toString('hex'), profile: readProfile(m.profile) })
      }
      return
    }
    if (!entry) return issue(socket, 'no-seat', '请先进入魔王房。')
    const { room, seat } = entry
    const { state } = room
    const now = Date.now()
    const lobby = state.phase === 'lobby' || state.phase === 'finished'
    const role = state.roleBySeat[seat]
    if (m.type === 'leave_3d') return detach(socket, true)

    if (m.type === 'profile_3d') {
      if (state.phase !== 'lobby' && state.phase !== 'finished') return
      const profile = readProfile(m.profile)
      room.occupants[seat]!.profile = profile
      if (state.profiles) state.profiles[seat] = profile
      state.version++
      snapshot(room)
      return
    }

    if (m.type === 'choose_demon_3d' || m.type === 'demon_warrior_order_3d') {
      const host = seats.find(i => room.occupants[i])
      const present = seats.filter(i => state.present[i])
      const previous = [...seats].sort((x, y) => state.roleBySeat[x] - state.roleBySeat[y])
      let ordered: DemonSeat[]
      if (!lobby || now < state.nextAt) return issue(socket, 'role', '请在开局前选择角色。')
      if (m.type === 'choose_demon_3d') {
        if (seat !== host) return issue(socket, 'role', '只有房主可选择魔王。')
        if (m.seat === 'random') {
          const pool = present.filter(i => state.connected[i])
          ordered = []
          while (pool.length) ordered.push(pool.splice(randomInt(pool.length), 1)[0])
        } else {
          const selected = present.find(i => i === m.seat)
          if (selected === undefined) return issue(socket, 'role', '这个席位还没有玩家。')
          ordered = [selected, ...previous.filter(i => i !== selected && state.present[i])]
        }
      } else {
        const chosen = previous[0]
        if (seat !== host && seat === chosen) return issue(socket, 'role', '由勇士或房主调整勇士顺序。')
        const candidates = present.filter(i => i !== chosen)
        const order = m.order
        if (!Array.isArray(order) || order.length !== candidates.length ||
          new Set(order).size !== order.length || !order.every(i => candidates.includes(i))) {
          return issue(socket, 'role', '请选择所有勇士且不重复。')
        }
        ordered = [chosen, ...order]
      }
      ordered.push(...previous.filter(i => !ordered.includes(i)))
      ordered.forEach((s, i) => { state.roleBySeat[s] = seats[i] })
      state.ready = four(false)
      state.version++
      snapshot(room)
      return
    }
    if (m.type === 'ready_3d') {
      if (!lobby || now < state.nextAt) return
      state.ready[seat] = !state.ready[seat]
      startWhenReady(room)
      state.version++
      snapshot(room)
      return
    }

    const current = state.phase === 'playing' && state.connected.every(Boolean) &&
      state.match.turnId === m.turnId && now >= state.nextAt
    if (m.type === 'place_demon_start_3d' || m.type === 'revive_demon_3d') {
      if (!current || role !== 0) return issue(socket, 'placement-turn', '当前不能摆放。', state)
      const updated = m.type === 'place_demon_start_3d'
        ? validFour(m.xs) && (m.zs === undefined || validFour(m.zs))
          ? placeDemonStart(state.match, m.xs, m.zs) : undefined
        : typeof m.x === 'number' && typeof m.z === 'number' && Number.isFinite(m.x) && Number.isFinite(m.z)
          ? placeDemonRevival(state.match, m.x, m.z) : undefined
      if (!updated) return issue(socket, 'placement', '摆放位置无效。', state)
      state.match = updated
      state.aiming = null
      state.version++
      snapshot(room)
      return
    }

    const canShoot = current && state.match.phase === 'playing' && state.match.active === role
    if (m.type === 'aim_3d') {
      if (!canShoot || typeof m.active !== 'boolean') return
      const aiming = m.active ? role : null
      if (state.aiming !== aiming) {
        state.aiming = aiming
        state.version++
        snapshot(room)
      }
      return
    }
    if (m.type !== 'shoot_3d') return issue(socket, 'invalid', '无效消息。')
    if (typeof m.shotId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(m.shotId)) {
      return issue(socket, 'shot-id', '出手编号无效。', state)
    }
    const receipt = room.receipts[seat].get(m.shotId)
    if (receipt !== undefined) return send(socket, { type: 'shot_ack_3d', shotId: m.shotId, version: receipt })
    if (!canShoot) return issue(socket, 'turn', '当前不能出手。', state)
    if (!validShot(m.shot)) return issue(socket, 'shot-range', '出手参数超出范围。', state)

    try {
      const outcome = resolveDemonShot(state.match, m.shot)
      if (!outcome) return issue(socket, 'turn', '当前不能出手。', state)
      const startsAt = Date.now() + 110
      const version = state.version + 1
      const replay = { shotId: m.shotId, turnId: state.match.turnId, version, result: outcome.result, startsAt }
      room.replay = replay
      const receipts = room.receipts[seat]
      receipts.set(m.shotId, version)
      if (receipts.size > 128) receipts.delete(receipts.keys().next().value!)
      state.match = outcome.state
      state.aiming = null
      state.accepted[seat] = m.shotId
      state.nextAt = startsAt + Math.ceil(outcome.result.duration * 1000)
      state.version = version
      if (state.match.phase === 'finished') state.phase = 'finished'
      broadcast(room, { type: 'shot_result_3d', state, replay, now: Date.now() })
    } catch (error) {
      console.error(error)
      issue(socket, 'solve', '本杆解算失败，请重试。', state)
    }
  }

  return function bind(socket: RoomSocket) {
    socket.on('close', () => detach(socket, false))
    socket.on('message', data => {
      let input: Record<string, unknown>
      try {
        input = JSON.parse(data.toString())
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error()
      } catch {
        return issue(socket, 'invalid', '无效消息。')
      }
      onMessage(socket, input)
    })
  }
}
