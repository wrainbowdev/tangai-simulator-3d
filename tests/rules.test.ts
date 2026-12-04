import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decideFoul, forfeitResnooker, newMatch, rpsWinner, scoreShot, startNextRound } from '../shared/3d/rules'
import type { Match } from '../shared/3d/rules'
import { duelFormation, pose, SHOT, validShot } from '../shared/3d/shot'
import type { ShotResult, TableState } from '../shared/3d/shot'

const impact = { time: 0.12, kind: 'caps', player: 0, point: { x: 0, y: 0, z: 0 } } as const
const shot = { yaw: 0, pitch: 0, offset: 0, power: 0.65 }
const moved: TableState = [pose(-0.11, 0.12), pose(0.12, 0.13)]
const result: ShotResult = {
  shot, shooter: 0, duration: 0.2, frames: [], final: moved,
  out: [false, false], events: [], peak: [0.008, 0.008], initialVelocity: { x: 0, y: 0, z: -1 }, spin: 0, settled: true,
}
const played = (match: Match, patch: Partial<ShotResult> = {}) =>
  scoreShot(match, { ...result, shooter: match.turn, ...patch })

test('2D positions and rack/round slot parity carry into 3D', () => {
  const positions = (round: number, rack: number) => duelFormation(round, rack)
    .map(({ position }) => [position.x, position.z])
  assert.deepEqual(positions(1, 1), [[-0.2, 0.12], [0.2, 0.12]])
  assert.deepEqual(positions(1, 2), [[0.2, 0.12], [-0.2, 0.12]])
  assert.deepEqual(positions(2, 1), positions(1, 2))
  assert.deepEqual(positions(2, 2), positions(1, 1))
})

test('both opening turns must touch with both on table; errors restore only that shot without scoring', () => {
  const start = newMatch()
  const second = played(start, { events: [impact] })
  assert.equal(second.openingShots, 1)
  assert.equal(second.turn, 1)
  assert.deepEqual(second.table, moved)
  for (const opener of [start, second]) {
    for (const [out, expected, events] of [
      [[true, true], 'both-out', [impact]],
      [opener.turn === 0 ? [true, false] : [false, true], 'self-out', [impact]],
      [opener.turn === 0 ? [false, true] : [true, false], 'opening-knockout', [impact]],
      [[false, false], 'miss', []],
    ] as const) {
      const after = played(opener, { out: [out[0], out[1]], events: [...events] })
      assert.equal(after.verdict, expected)
      assert.equal(after.openingShots, opener.openingShots)
      assert.equal(after.turnId, opener.turnId + 1)
      assert.equal(after.turn, opener.turn)
      assert.deepEqual(after.score, [0, 0])
      assert.deepEqual(after.table, opener.table)
      assert.equal(after.pendingFoul, null)
    }
  }
  const normal = played(second, { events: [impact] })
  assert.equal(normal.openingShots, 0)
  assert.equal(normal.turn, 0)
})

test('ordinary knockoff/self-fall gives five and the scorer opens; double fall scores zero', () => {
  const start = { ...newMatch(), openingShots: 0 }
  for (const [out, scores, first] of [
    [[false, true], [5, 0], 0],
    [[true, false], [0, 5], 1],
    [[true, true], [0, 0], 1],
  ] as const) {
    const after = played(start, { out: [...out], events: [impact] })
    assert.deepEqual(after.score, scores)
    assert.equal(after.turn, first)
    assert.equal(after.openingShots, 2)
    assert.equal(after.rackNumber, 2)
    assert.deepEqual(after.table, duelFormation(1, 2))
  }
})

test('ordinary miss gives +1 and opponent may keep or restore; restored shooter may retry or forfeit +5', () => {
  const start = { ...newMatch(), openingShots: 0 }
  const missed = played(start)
  assert.deepEqual(missed.score, [0, 1])
  assert.equal(missed.turn, 1)
  assert.equal(missed.pendingFoul?.decider, 1)
  assert.equal(played(missed), missed)
  assert.equal(decideFoul(missed, 0, 'keep'), undefined)
  const kept = decideFoul(missed, 1, 'keep')!
  assert.equal(kept.turn, 1)
  assert.deepEqual(kept.table, moved)
  assert.deepEqual(kept.score, missed.score)
  const retry = decideFoul(missed, 1, 'reset')!
  assert.equal(retry.inResnooker, true)
  assert.equal(retry.turn, 0)
  assert.deepEqual(retry.table, start.table)
  const missedAgain = played(retry)
  assert.deepEqual(missedAgain.score, [0, 2])
  assert.equal(missedAgain.pendingFoul?.decider, 1)
  assert.equal(played(retry, { events: [impact] }).inResnooker, false)
  assert.equal(forfeitResnooker(retry, 1), undefined)
  const forfeit = forfeitResnooker(retry, 0)!
  assert.deepEqual(forfeit.score, [0, 6])
  assert.equal(forfeit.turn, 1)
  assert.equal(forfeit.openingShots, 2)
  assert.deepEqual(forfeit.table, duelFormation(1, 2))
})

test('winner of a 21-point round opens next BO round; overall winner follows target wins', () => {
  const match = { ...newMatch(9, 1, 3), openingShots: 0, score: [20, 15] as [number, number] }
  const after = played(match)
  assert.deepEqual(after.score, [21, 15])
  assert.equal(after.pendingFoul, null)
  assert.equal(after.roundWinner, 0)
  assert.equal(after.winner, null)
  const next = startNextRound(after)!
  assert.equal(next.roundNumber, 2)
  assert.equal(next.rackNumber, 1)
  assert.equal(next.turn, 0)
  assert.equal(next.openingShots, 2)
  assert.deepEqual(next.table, duelFormation(2, 1))
  assert.deepEqual(next.score, [0, 0])
  assert.deepEqual(next.wins, [1, 0])
  const last = played({ ...next, openingShots: 0, score: [16, 19] },
    { out: [false, true], events: [impact] })
  assert.deepEqual(last.score, [21, 19])
  assert.deepEqual(last.wins, [2, 0])
  assert.equal(last.roundWinner, 0)
  assert.equal(last.winner, 0)
  assert.equal(startNextRound(last), undefined)
})

test('RPS is cyclic and draws are unresolved', () => {
  assert.equal(rpsWinner('paper', 'paper'), null)
  assert.equal(rpsWinner('paper', 'rock'), 0)
  assert.equal(rpsWinner('rock', 'scissors'), 0)
  assert.equal(rpsWinner('paper', 'scissors'), 1)
})

test('shots validate all axes, including finite values and boundaries', () => {
  assert.equal(validShot(shot), true)
  assert.equal(validShot({ yaw: -Math.PI, pitch: SHOT.maxPitch, power: SHOT.minPower, offset: -SHOT.maxOffset }), true)
  assert.equal(validShot({ ...shot, pitch: -SHOT.maxPitch }), true)
  for (const invalid of [null, {}, { ...shot, yaw: Infinity }, { ...shot, pitch: -SHOT.maxPitch - 0.01 },
    { ...shot, pitch: SHOT.maxPitch + 0.01 }, { ...shot, offset: NaN }, { ...shot, power: 1.1 }]) {
    assert.equal(validShot(invalid), false)
  }
})
