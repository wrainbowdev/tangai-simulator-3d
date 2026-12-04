import { readProfile } from '../shared/3d/profile'
import type { PlayerProfile } from '../shared/3d/profile'
import { randomBytes, randomInt } from 'node:crypto'
import type { RoomSocket } from './room-socket'
import { solveShot } from '../shared/3d/physics'
import type { ReplayRecord, RoomSnapshot, ServerMessage } from '../shared/3d/protocol'
import { decideFoul, forfeitResnooker, newMatch, rpsWinner, scoreShot, startNextRound, validBestOf, validRpsChoice } from '../shared/3d/rules'
import type { RpsChoice } from '../shared/3d/rules'
import { matchBoard, validShot } from '../shared/3d/shot'
import type { Player } from '../shared/3d/shot'

const graceMs = 60_000
const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const seats = [0, 1] as const
type Occupant = { token: string; profile: PlayerProfile; socket?: RoomSocket; expiry?: ReturnType<typeof setTimeout> }
type Room = {
  state: RoomSnapshot
  seats: [Occupant | null, Occupant | null]
  choices: [RpsChoice | null, RpsChoice | null]
  replay?: ReplayRecord
  receipts: [Map<string, number>, Map<string, number>]
}
export function duelRoomServer() {
  const rooms = new Map<string, Room>()
  const membership = new Map<RoomSocket, { room: Room; seat: Player }>()

  function send(socket: RoomSocket, payload: ServerMessage) {
    if (socket.readyState === 1) socket.send(JSON.stringify(payload))
  }

  function broadcast(room: Room, message: ServerMessage) {
    for (const occupant of room.seats) {
      if (occupant?.socket) send(occupant.socket, message)
    }
  }

  function snapshot(room: Room) {
    const now = Date.now()
    broadcast(room, { type: 'snapshot_3d', state: room.state, now,
      replay: now < room.state.nextAt ? room.replay : undefined })
  }

  function issue(socket: RoomSocket, code: string, message: string, state?: RoomSnapshot) {
    send(socket, { type: 'error_3d', code, message, state, now: Date.now() })
  }

  function startWhenReady(room: Room) {
    const state = room.state
    if (!state.ready.every(Boolean) || !state.connected.every(Boolean)) return
    if (state.phase === 'playing') {
      const nextRound = startNextRound(state.match)
      if (!nextRound) return
      state.match = nextRound
    } else if (state.phase === 'finished' && state.match.winner !== null) {
      // A rematch in the same room follows the winner; a new room uses RPS.
      state.match = newMatch(state.match.turnId + 1, state.match.winner, state.match.bestOf)
      state.phase = 'playing'
      state.rps = null
    } else if (state.phase === 'lobby') {
      state.phase = 'rps'
      state.rps = { round: 1, submitted: [false, false], lastResult: null }
      room.choices = [null, null]
    } else return
    state.ready = [false, false]
    state.aiming = null
    state.accepted = [null, null]
    state.nextAt = 0
    room.replay = undefined
  }

  function setSeat(room: Room, seat: Player, socket: RoomSocket, occupant: Occupant) {
    if (occupant.expiry) clearTimeout(occupant.expiry)
    if (occupant.socket && occupant.socket !== socket) {
      membership.delete(occupant.socket)
      occupant.socket.close(4001, 'Seat resumed')
    }
    occupant.socket = socket
    occupant.expiry = undefined
    room.seats[seat] = occupant
    membership.set(socket, { room, seat })
    const profiles = room.state.profiles ??= [null, null]
    profiles[seat] = occupant.profile
    room.state.present[seat] = true
    room.state.connected[seat] = true
    startWhenReady(room)
    room.state.version++
    send(socket, { type: 'seat_3d', code: room.state.code, token: occupant.token, seat })
    snapshot(room)
  }

  function detach(socket: RoomSocket, leave: boolean) {
    const entry = membership.get(socket)
    if (!entry) return
    membership.delete(socket)
    const { room, seat } = entry
    const occupant = room.seats[seat]
    if (occupant?.socket !== socket) return
    occupant.socket = undefined
    room.state.connected[seat] = false
    if (room.state.aiming === seat) room.state.aiming = null
    room.state.version++
    const expire = () => {
      room.seats[seat] = null
      room.state.present[seat] = false
      if (room.state.profiles) room.state.profiles[seat] = null
      room.state.ready[seat] = false
      if (room.state.phase === 'playing' || room.state.phase === 'rps') room.state.phase = 'abandoned'
      room.state.version++
      if (!room.seats.some(Boolean)) rooms.delete(room.state.code)
      else snapshot(room)
    }
    if (leave) expire()
    else {
      occupant.expiry = setTimeout(expire, graceMs)
      snapshot(room)
    }
  }

  return function bind(socket: RoomSocket) {
    socket.on('close', () => detach(socket, false))
    socket.on('message', data => {
      let m: Record<string, unknown>
      try {
        m = JSON.parse(data.toString())
        if (!m || typeof m !== 'object' || Array.isArray(m)) throw Error()
      } catch {
        issue(socket, 'invalid', '无效消息。')
        return
      }

      const entry = membership.get(socket)
      if (m.type === 'create_3d' && !entry) {
        if (rooms.size >= 128) return issue(socket, 'capacity', '本机房间已满。')
        let code: string
        do {
          code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('')
        } while (rooms.has(code))
        const room: Room = {
          state: { code, version: 0, ready: [false, false], present: [false, false],
            connected: [false, false], phase: 'lobby', rps: null, match: newMatch(), aiming: null,
            accepted: [null, null], nextAt: 0 },
          seats: [null, null], choices: [null, null], receipts: [new Map(), new Map()],
        }
        rooms.set(code, room)
        setSeat(room, 0, socket, { token: randomBytes(24).toString('hex'), profile: readProfile(m.profile) })
        return
      }

      if ((m.type === 'join_3d' || m.type === 'resume_3d') && !entry) {
        const room = typeof m.code === 'string' ? rooms.get(m.code) : undefined
        if (!room) return issue(socket, 'missing', '房间不存在或已关闭。')
        if (m.type === 'resume_3d') {
          const seat = seats.find(i => room.seats[i] && room.seats[i]?.token === m.token)
          if (seat === undefined) return issue(socket, 'expired', '席位已失效。')
          setSeat(room, seat, socket, room.seats[seat]!)
        } else {
          const seat = seats.find(i => !room.seats[i])
          if (seat === undefined || room.state.phase !== 'lobby') {
            return issue(socket, 'room-unavailable', '房间已满或已经开局。')
          }
          setSeat(room, seat, socket, { token: randomBytes(24).toString('hex'), profile: readProfile(m.profile) })
        }
        return
      }

      if (!entry) return issue(socket, 'no-seat', '请先进入房间。')
      const { room, seat } = entry
      const state = room.state
      const now = Date.now()
      if (m.type === 'leave_3d') return detach(socket, true)

      if (m.type === 'profile_3d') {
        if (state.phase !== 'lobby' && state.phase !== 'finished') return
        const profile = readProfile(m.profile)
        room.seats[seat]!.profile = profile
        if (state.profiles) state.profiles[seat] = profile
        state.version++
        snapshot(room)
        return
      }

      if (m.type === 'ready_3d') {
        if ((state.phase !== 'lobby' && state.phase !== 'finished' &&
             !(state.phase === 'playing' && state.match.roundWinner !== null)) || now < state.nextAt) return
        state.ready[seat] = !state.ready[seat]
        startWhenReady(room)
        state.version++
        snapshot(room)
        return
      }

      if (m.type === 'best_of_3d') {
        if (seat !== 0 || !validBestOf(m.bestOf) || m.bestOf === state.match.bestOf ||
            (state.phase !== 'lobby' && state.phase !== 'finished') || now < state.nextAt) return
        state.match = { ...state.match, bestOf: m.bestOf, targetWins: Math.floor(m.bestOf / 2) + 1 }
        state.ready = [false, false]
        state.version++
        snapshot(room)
        return
      }

      if (m.type === 'rps_3d') {
        if (state.phase !== 'rps' || !state.rps || !state.connected.every(Boolean) ||
            state.rps.submitted[seat] || !validRpsChoice(m.choice)) return
        room.choices[seat] = m.choice
        state.rps.submitted[seat] = true
        const [a, b] = room.choices
        if (a !== null && b !== null) {
          const winner = rpsWinner(a, b)
          state.rps.lastResult = { choices: [a, b], winner }
          if (winner === null) {
            state.rps.round++
            state.rps.submitted = [false, false]
            room.choices = [null, null]
          } else {
            state.phase = 'playing'
            state.match = newMatch(state.match.turnId + 1, winner, state.match.bestOf)
          }
        }
        state.version++
        snapshot(room)
        return
      }

      const actionWindow = state.phase === 'playing' && state.connected.every(Boolean) &&
        state.match.roundWinner === null && state.match.turnId === m.turnId && now >= state.nextAt
      if (m.type === 'foul_decision_3d' || m.type === 'forfeit_resnooker_3d') {
        if (!actionWindow) return
        const match = m.type === 'forfeit_resnooker_3d' ? forfeitResnooker(state.match, seat) :
          m.decision === 'keep' || m.decision === 'reset' ? decideFoul(state.match, seat, m.decision) : undefined
        if (!match) return
        state.match = match
        if (match.winner !== null) state.phase = 'finished'
        state.aiming = null
        state.version++
        snapshot(room)
        return
      }
      const canPlay = actionWindow && !state.match.pendingFoul && state.match.turn === seat

      if (m.type === 'aim_3d') {
        if (!canPlay || typeof m.active !== 'boolean') return
        const aiming = m.active ? seat : null
        if (state.aiming !== aiming) {
          state.aiming = aiming
          state.version++
          snapshot(room)
        }
        return
      }

      if (m.type !== 'shoot_3d') return
      if (typeof m.shotId !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(m.shotId)) {
        return issue(socket, 'shot-id', '出手编号无效。', state)
      }
      const receipt = room.receipts[seat].get(m.shotId)
      if (receipt !== undefined) {
        send(socket, { type: 'shot_ack_3d', shotId: m.shotId, version: receipt })
        return
      }
      if (!canPlay) return issue(socket, 'turn', '当前不能出手。', state)
      if (!validShot(m.shot)) return issue(socket, 'shot-range', '出手参数超出范围。', state)

      try {
        const result = solveShot(matchBoard, state.match.table, seat, m.shot)
        const match = scoreShot(state.match, result)
        const startsAt = Date.now() + 110
        const version = state.version + 1
        const replay = { shotId: m.shotId, turnId: state.match.turnId, version, result, startsAt }
        room.replay = replay
        room.receipts[seat].set(m.shotId, version)
        state.match = match
        state.aiming = null
        state.accepted[seat] = m.shotId
        state.nextAt = startsAt + Math.ceil(result.duration * 1000)
        state.version = version
        if (match.winner !== null) state.phase = 'finished'
        broadcast(room, { type: 'shot_result_3d', state, replay, now: Date.now() })
      } catch (error) {
        console.error(error)
        issue(socket, 'solve', '本杆解算失败，请重试。', state)
      }
    })
  }
}
