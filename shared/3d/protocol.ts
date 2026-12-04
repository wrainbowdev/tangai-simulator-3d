import type { PlayerProfile } from './profile'
import type { BestOf, FoulDecision, Match, RpsChoice } from './rules'
import type { Player, Shot3D, ShotResult } from './shot'

export type ClientMessage =
  | { type: 'create_3d'; profile?: PlayerProfile }
  | { type: 'join_3d'; code: string; profile?: PlayerProfile }
  | { type: 'profile_3d'; profile: PlayerProfile }
  | { type: 'resume_3d'; code: string; token: string }
  | { type: 'ready_3d' }
  | { type: 'best_of_3d'; bestOf: BestOf }
  | { type: 'rps_3d'; choice: RpsChoice }
  | { type: 'foul_decision_3d'; turnId: number; decision: FoulDecision }
  | { type: 'forfeit_resnooker_3d'; turnId: number }
  | { type: 'aim_3d'; turnId: number; active: boolean }
  | { type: 'shoot_3d'; turnId: number; shotId: string; shot: Shot3D }
  | { type: 'leave_3d' }

export type RoomRps = {
  round: number
  submitted: [boolean, boolean]
  lastResult: { choices: [RpsChoice, RpsChoice]; winner: Player | null } | null
}

export type RoomSnapshot = {
  code: string
  version: number
  ready: [boolean, boolean]
  profiles?: [PlayerProfile | null, PlayerProfile | null]
  present: [boolean, boolean]
  connected: [boolean, boolean]
  phase: 'lobby' | 'rps' | 'playing' | 'finished' | 'abandoned'
  rps: RoomRps | null
  match: Match
  aiming: Player | null
  accepted: [string | null, string | null]
  nextAt: number
}

export type ReplayRecord = {
  shotId: string
  turnId: number
  version: number
  result: ShotResult
  startsAt: number
}

export type RoomMessage<State, Replay, Seat> =
  | { type: 'seat_3d'; code: string; token: string; seat: Seat }
  | { type: 'snapshot_3d'; state: State; now: number; replay?: Replay }
  | { type: 'shot_result_3d'; state: State; now: number; replay: Replay }
  | { type: 'shot_ack_3d'; shotId: string; version: number }
  | { type: 'error_3d'; code: string; message: string; state?: State; now: number }

export type ServerMessage = RoomMessage<RoomSnapshot, ReplayRecord, Player>
