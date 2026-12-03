import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newMatch, scoreShot } from '../shared/3d/rules'
import { matchBoard, SHOT, validShot } from '../shared/3d/shot'
import type { ShotResult } from '../shared/3d/shot'

const impact = { time: 0.12, kind: 'caps', player: 0, point: { x: 0, y: 0, z: 0 } } as const
const shot = { yaw: 0, pitch: 0, offset: 0, power: 0.65 }
const result: ShotResult = {
  shot, shooter: 0, duration: 0.2, frames: [], final: matchBoard.initial,
  out: [false, false], events: [], peak: [0.008, 0.008], initialVelocity: { x: 0, y: 0, z: -1 }, spin: 0, settled: true,
}

test('opening knock-out, double out, self-out, miss and clean hit are scored distinctly', () => {
  const match = newMatch()
  const opening = scoreShot(match, { ...result, out: [false, true], events: [impact] })
  assert.equal(opening.verdict, 'opening-knockout')
  assert.deepEqual(opening.score, [0, 1])
  for (const [out, expected, events] of [
    [[true, true], 'both-out', [impact]],
    [[true, false], 'self-out', [impact]],
    [[false, false], 'miss', []],
    [[false, false], 'clean', [impact]],
  ] as const) {
    const state = scoreShot(match, { ...result, out: [...out], events: [...events] })
    assert.equal(state.verdict, expected)
    assert.deepEqual(state.score, expected === 'clean' ? [0, 0] : [0, 1])
    assert.equal(state.turn, 1)
  }
})

test('a legal knock-out awards five points, resets the board and can win the game', () => {
  const start = { ...newMatch(), openingShots: 0, score: [16, 12] as [number, number] }
  const score = scoreShot(start, { ...result, out: [false, true], events: [impact] })
  assert.equal(score.verdict, 'knockout')
  assert.deepEqual(score.score, [21, 12])
  assert.equal(score.winner, 0)
  assert.deepEqual(score.table, matchBoard.initial)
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
