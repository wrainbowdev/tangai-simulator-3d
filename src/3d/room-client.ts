import type { BestOf, FoulDecision, RpsChoice } from '../../shared/3d/rules'
import type { PlayerProfile } from '../../shared/3d/profile'
import type { ClientMessage, ReplayRecord, RoomMessage, RoomSnapshot } from '../../shared/3d/protocol'
import type { DemonSeat } from '../../shared/3d/demon'
import type { DemonReplayRecord, DemonRoomAction, DemonRoomSnapshot, Four } from '../../shared/3d/demon-protocol'
import type { Player, Shot3D } from '../../shared/3d/shot'

type Ticket<Seat> = { code: string; token: string; seat: Seat }
type Callbacks<State, Replay> = {
  sync: (state: State, replay: Replay | undefined, elapsedMs: number) => void
  change: (message?: string) => void
}
type NetworkSnapshot = {
  version: number
  match: { turnId: number }
  connected: boolean[]
  accepted: (string | null)[]
  nextAt: number
}

function makeShotId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // Private LAN HTTP is not a secure context; getRandomValues is still available.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
}

export class RoomClient<
  State extends NetworkSnapshot = RoomSnapshot,
  Replay extends { startsAt: number } = ReplayRecord,
  Seat extends number = Player,
> {
  ticket: Ticket<Seat> | undefined
  state: State | undefined
  pending: { id: string; turnId: number } | undefined
  connected = false
  nextAt = 0
  private socket: WebSocket | undefined
  private timer: number | undefined
  private retry = 0
  private active = false
  private resumed = false
  private ackTimer: number | undefined
  private waiting: ClientMessage | undefined

  constructor(private readonly callbacks: Callbacks<State, Replay>, private readonly mode: 'duel' | 'demon' = 'duel') {}
  private get ticketKey() { return this.mode === 'demon' ? 'tgs3d-demon-seat' : 'tgs3d-seat' }

  open(invite?: string, profile?: PlayerProfile) {
    this.active = true
    try {
      const saved = sessionStorage.getItem(this.ticketKey)
      const ticket = saved ? JSON.parse(saved) as Ticket<Seat> : undefined
      if (ticket && (!invite || ticket.code === invite)) this.ticket = ticket
    } catch { /* The current page can still play in memory. */ }
    if (this.ticket) this.connect()
    else if (invite) this.join(invite, profile)
    this.callbacks.change()
  }

  create(profile?: PlayerProfile) { this.enter({ type: 'create_3d', profile }) }
  join(code: string, profile?: PlayerProfile) { this.enter({ type: 'join_3d', code: code.trim().toUpperCase(), profile }) }
  profile(profile: PlayerProfile) {
    if (this.ticket) this.send({ type: 'profile_3d', profile })
  }

  leave() {
    this.active = false
    this.send({ type: 'leave_3d' })
    window.clearTimeout(this.timer)
    const socket = this.socket
    this.socket = undefined
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close()
    this.clear()
  }

  ready() { this.send({ type: 'ready_3d' }) }
  bestOf(bestOf: BestOf) { this.send({ type: 'best_of_3d', bestOf }) }
  rps(choice: RpsChoice) { this.send({ type: 'rps_3d', choice }) }
  foulDecision(decision: FoulDecision) {
    if (this.state) this.send({ type: 'foul_decision_3d', turnId: this.state.match.turnId, decision })
  }
  forfeitResnooker() {
    if (this.state) this.send({ type: 'forfeit_resnooker_3d', turnId: this.state.match.turnId })
  }

  aim(active: boolean) {
    if (this.state) this.send({ type: 'aim_3d', turnId: this.state.match.turnId, active })
  }

  shoot(shot: Shot3D) {
    if (!this.state || this.pending || !this.connected) return
    const turnId = this.state.match.turnId
    const id = makeShotId()
    if (this.send({ type: 'shoot_3d', turnId, shotId: id, shot })) {
      this.pending = { id, turnId }
      this.ackTimer = window.setTimeout(() => {
        if (this.pending?.id === id) this.socket?.close(4000, 'Shot acknowledgement timeout')
      }, 3000)
      this.callbacks.change('已出手，等待确认。')
    }
  }

  private enter(message: ClientMessage) {
    if (this.ticket) return
    this.waiting = message
    if (this.connected) this.flush()
    else this.connect()
  }

  private flush() {
    if (this.waiting && this.send(this.waiting)) this.waiting = undefined
  }

  private clear() {
    this.connected = false
    this.pending = undefined
    window.clearTimeout(this.ackTimer)
    this.ticket = undefined
    this.state = undefined
    this.waiting = undefined
    this.retry = 0
    try { sessionStorage.removeItem(this.ticketKey) } catch { /* Optional persistence. */ }
    this.callbacks.change()
  }

  protected send(message: ClientMessage | DemonRoomAction) {
    if (this.socket?.readyState !== WebSocket.OPEN) return false
    this.socket.send(JSON.stringify(message))
    return true
  }

  private connect() {
    if (!this.active || (this.socket && this.socket.readyState < WebSocket.CLOSING)) return
    const socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/room-ws' + (this.mode === 'demon' ? '?mode=demon' : ''))
    this.socket = socket
    socket.addEventListener('open', () => {
      if (socket !== this.socket) return
      if (this.ticket) this.send({ type: 'resume_3d', code: this.ticket.code, token: this.ticket.token })
      else {
        this.connected = true
        this.flush()
      }
    })
    socket.addEventListener('message', event => {
      if (socket === this.socket) this.receive(JSON.parse(event.data) as RoomMessage<State, Replay, Seat>)
    })
    socket.addEventListener('close', event => {
      if (socket !== this.socket) return
      this.socket = undefined
      this.connected = false
      window.clearTimeout(this.ackTimer)
      if (event.code === 4001) {
        this.clear()
        this.callbacks.change('这个席位已在另一会话打开。')
      } else if (this.active && this.ticket) {
        this.callbacks.change('连接中断，正在恢复席位…')
        this.timer = window.setTimeout(() => this.connect(), Math.min(2500, 350 * (1 + this.retry++)))
      } else {
        this.waiting = undefined
        this.callbacks.change('无法连接本机房间服务。')
      }
    })
  }

  private receive(message: RoomMessage<State, Replay, Seat>) {
    switch (message.type) {
      case 'seat_3d':
        this.resumed = !!this.ticket
        this.ticket = { code: message.code, token: message.token, seat: message.seat }
        this.connected = true
        this.retry = 0
        try { sessionStorage.setItem(this.ticketKey, JSON.stringify(this.ticket)) } catch { /* Optional persistence. */ }
        this.callbacks.change()
        break
      case 'shot_result_3d':
      case 'snapshot_3d':
        this.sync(message.state, message.now, message.replay)
        break
      case 'shot_ack_3d':
        if (this.pending?.id === message.shotId) this.pending = undefined
        break
      case 'error_3d':
        if (message.code === 'missing' || message.code === 'expired') {
          if (this.ticket) {
            const socket = this.socket
            this.socket = undefined
            socket?.close()
            this.clear()
          }
        }
        if (message.state) {
          this.pending = undefined
          this.sync(message.state, message.now)
        }
        this.callbacks.change(message.message)
    }
  }

  private sync(state: State, now: number, replay?: Replay) {
    if (this.state && this.state.version > state.version) return
    const recovered = this.resumed && this.pending && this.ticket && state.connected[this.ticket.seat] &&
      state.accepted[this.ticket.seat] !== this.pending.id && this.pending.turnId === state.match.turnId && !replay
    if (this.ticket && this.pending && (state.accepted[this.ticket.seat] === this.pending.id ||
      state.match.turnId !== this.pending.turnId || recovered)) this.pending = undefined
    if (!this.pending) window.clearTimeout(this.ackTimer)
    this.resumed = false
    this.state = state
    this.nextAt = performance.now() + Math.max(0, state.nextAt - now)
    this.callbacks.sync(state, replay, replay ? now - replay.startsAt : 0)
    if (recovered) this.callbacks.change('服务器未收到出手，可以重新瞄准。')
  }
}

export class DemonRoomClient extends RoomClient<DemonRoomSnapshot, DemonReplayRecord, DemonSeat> {
  constructor(callbacks: Callbacks<DemonRoomSnapshot, DemonReplayRecord>) { super(callbacks, 'demon') }
  chooseDemon(seat: DemonSeat | 'random') { return this.send({ type: 'choose_demon_3d', seat }) }
  setWarriorOrder(order: DemonSeat[]) { return this.send({ type: 'demon_warrior_order_3d', order }) }
  placeStart(xs: Four<number>, zs?: Four<number>) {
    return !!this.state && this.send({ type: 'place_demon_start_3d', turnId: this.state.match.turnId, xs, zs })
  }
  revive(x: number, z: number) {
    return !!this.state && this.send({ type: 'revive_demon_3d', turnId: this.state.match.turnId, x, z })
  }
}
