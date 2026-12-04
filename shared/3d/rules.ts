import { duelFormation, other } from './shot'
import type { Player, ShotResult, TableState } from './shot'

export const WIN_SCORE = 21
export const KNOCKOUT_POINTS = 5
export const FOUL_POINTS = 1
export const BEST_OF = [1, 3, 5, 7, 9, 11, 13, 15] as const
export type BestOf = typeof BEST_OF[number]
export type RpsChoice = 'rock' | 'paper' | 'scissors'
export type FoulDecision = 'keep' | 'reset'
export type Verdict = 'clean' | 'miss' | 'self-out' | 'both-out' | 'opening-knockout' | 'knockout' |
  'forfeit' | 'keep' | 'restore'
export type Match = {
  score: [number, number]
  turn: Player
  turnId: number
  openingShots: number
  table: TableState
  bestOf: BestOf
  targetWins: number
  wins: [number, number]
  roundNumber: number
  rackNumber: number
  roundWinner: Player | null
  winner: Player | null
  verdict: Verdict | null
  award: { player: Player; points: number } | null
  pendingFoul: { fouling: Player; decider: Player; before: TableState; after: TableState } | null
  inResnooker: boolean
}

export const validBestOf = (value: unknown): value is BestOf =>
  BEST_OF.some(option => option === value)
export const validRpsChoice = (value: unknown): value is RpsChoice =>
  value === 'rock' || value === 'paper' || value === 'scissors'

export function rpsWinner(a: RpsChoice, b: RpsChoice): Player | null {
  if (a === b) return null
  return (a === 'rock' && b === 'scissors') ||
    (a === 'paper' && b === 'rock') || (a === 'scissors' && b === 'paper') ? 0 : 1
}

export function newMatch(turnId = 1, first: Player = 0, bestOf: BestOf = 1): Match {
  return {
    score: [0, 0], turn: first, turnId, openingShots: 2, table: duelFormation(),
    bestOf, targetWins: Math.floor(bestOf / 2) + 1, wins: [0, 0], roundNumber: 1,
    rackNumber: 1, roundWinner: null, winner: null, verdict: null, award: null,
    pendingFoul: null, inResnooker: false,
  }
}

export function startNextRound(match: Match): Match | undefined {
  if (match.roundWinner === null || match.winner !== null) return
  const roundNumber = match.roundNumber + 1
  return {
    ...newMatch(match.turnId + 1, match.roundWinner, match.bestOf),
    wins: [...match.wins], roundNumber, table: duelFormation(roundNumber, 1),
  }
}

function award(match: Match, player: Player, points: number): Match {
  const score: Match['score'] = [...match.score]
  score[player] += points
  const state = { ...match, score, award: { player, points } }
  if (score[player] < WIN_SCORE) return state
  const wins: Match['wins'] = [...match.wins]
  wins[player]++
  return { ...state, wins, roundWinner: player, winner: wins[player] >= match.targetWins ? player : null,
    pendingFoul: null, inResnooker: false }
}

function reopenRack(match: Match, first: Player): Match {
  if (match.roundWinner !== null) return match
  const rackNumber = match.rackNumber + 1
  return { ...match, turn: first, rackNumber, openingShots: 2, table: duelFormation(match.roundNumber, rackNumber),
    pendingFoul: null, inResnooker: false }
}

export function scoreShot(match: Match, result: ShotResult): Match {
  if (match.roundWinner !== null || match.pendingFoul || result.shooter !== match.turn) return match
  const { turn } = match
  const opponent = other(turn)
  const [ownOut, theirOut] = [result.out[turn], result.out[opponent]]
  const hit = result.events.some(event => event.kind === 'caps')
  const next: Match = {
    ...match, turn: opponent, turnId: match.turnId + 1, table: result.final,
    verdict: 'clean', award: null, pendingFoul: null, inResnooker: false,
  }

  if (match.openingShots > 0) {
    // Each player must make one legal opening shot. An error rolls back only that shot.
    if (!ownOut && !theirOut && hit) return { ...next, openingShots: match.openingShots - 1 }
    const verdict = ownOut && theirOut ? 'both-out' :
      ownOut ? 'self-out' : theirOut ? 'opening-knockout' : 'miss'
    return { ...next, turn, table: match.table, verdict }
  }

  if (ownOut && theirOut) return reopenRack({ ...next, verdict: 'both-out' }, opponent)
  if (ownOut) return reopenRack(award({ ...next, verdict: 'self-out' }, opponent, KNOCKOUT_POINTS), opponent)
  if (theirOut && hit) return reopenRack(award({ ...next, verdict: 'knockout' }, turn, KNOCKOUT_POINTS), turn)
  if (!hit) {
    const penalized = award({ ...next, verdict: 'miss' }, opponent, FOUL_POINTS)
    if (penalized.roundWinner !== null) return penalized
    // A rare non-contact departure of a barely balanced opponent cap cannot leave a dead cap in play.
    if (theirOut) return reopenRack(penalized, opponent)
    return {
      ...penalized, pendingFoul: { fouling: turn, decider: opponent, before: match.table, after: result.final },
    }
  }
  return next
}

export function decideFoul(match: Match, player: Player, decision: FoulDecision): Match | undefined {
  const foul = match.pendingFoul
  if (!foul || foul.decider !== player || (decision !== 'keep' && decision !== 'reset')) return
  const retry = decision === 'reset'
  return {
    ...match, turnId: match.turnId + 1, turn: retry ? foul.fouling : foul.decider,
    table: retry ? foul.before : foul.after, pendingFoul: null, inResnooker: retry,
    verdict: retry ? 'restore' : 'keep', award: null,
  }
}

export function forfeitResnooker(match: Match, player: Player): Match | undefined {
  if (!match.inResnooker || match.pendingFoul || match.roundWinner !== null || match.turn !== player) return
  const opponent = other(player)
  return reopenRack(award({
    ...match, turnId: match.turnId + 1, verdict: 'forfeit', inResnooker: false,
  }, opponent, KNOCKOUT_POINTS), opponent)
}
