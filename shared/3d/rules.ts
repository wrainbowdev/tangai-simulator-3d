import { matchBoard, other } from './shot'
import type { Player, ShotResult, TableState } from './shot'

export const WIN_SCORE = 21
export const KNOCKOUT_POINTS = 5
export const FOUL_POINTS = 1
export type Verdict = 'clean' | 'miss' | 'self-out' | 'both-out' | 'opening-knockout' | 'knockout'
export type Match = {
  score: [number, number]
  turn: Player
  turnId: number
  openingShots: number
  table: TableState
  winner: Player | null
  verdict: Verdict | null
}

export function newMatch(turnId = 1, first: Player = 0): Match {
  return {
    score: [0, 0], turn: first, turnId, openingShots: 2, table: matchBoard.initial,
    winner: null, verdict: null,
  }
}

export function scoreShot(match: Match, result: ShotResult): Match {
  const { turn } = match
  const opponent = other(turn)
  const [ownOut, theirOut] = [result.out[turn], result.out[opponent]]
  const hit = result.events.some(event => event.kind === 'caps')
  const score: Match['score'] = [...match.score]
  let verdict: Verdict
  if (ownOut && theirOut) verdict = 'both-out'
  else if (ownOut) verdict = 'self-out'
  else if (!hit) verdict = 'miss'
  else if (theirOut) verdict = match.openingShots > 0 ? 'opening-knockout' : 'knockout'
  else verdict = 'clean'

  if (verdict === 'knockout') score[turn] += KNOCKOUT_POINTS
  else if (verdict !== 'clean') score[opponent] += FOUL_POINTS

  const winner = score[turn] >= WIN_SCORE ? turn : score[opponent] >= WIN_SCORE ? opponent : null
  return {
    score, turn: opponent, turnId: match.turnId + 1, winner, verdict,
    openingShots: Math.max(0, match.openingShots - 1),
    table: ownOut || theirOut ? matchBoard.initial : result.final,
  }
}
