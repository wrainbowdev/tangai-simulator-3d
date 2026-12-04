import type { PlayerProfile } from './profile'
import type { DemonSeat, DemonShotResult, DemonState } from './demon'

export type Four<T> = [T, T, T, T]

export type DemonRoomAction =
  | { type: 'choose_demon_3d'; seat: DemonSeat | 'random' }
  | { type: 'demon_warrior_order_3d'; order: DemonSeat[] }
  | { type: 'place_demon_start_3d'; turnId: number; xs: Four<number>; zs?: Four<number> }
  | { type: 'revive_demon_3d'; turnId: number; x: number; z: number }

export type DemonRoomSnapshot = {
  code: string
  version: number
  ready: Four<boolean>
  profiles?: Four<PlayerProfile | null>
  present: Four<boolean>
  connected: Four<boolean>
  phase: 'lobby' | 'playing' | 'finished' | 'abandoned'
  roleBySeat: Four<DemonSeat>
  match: DemonState
  aiming: DemonSeat | null
  accepted: Four<string | null>
  nextAt: number
}

export type DemonReplayRecord = {
  shotId: string
  turnId: number
  version: number
  result: DemonShotResult
  startsAt: number
}
