import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyDemonResult, demonFormation, newDemon, placeDemonRevival, placeDemonStart, validDemonSetup } from '../shared/3d/demon'
import { CAP, TABLE } from '../shared/3d/shot'
import type { DemonState } from '../shared/3d/demon'

type Result = Parameters<typeof applyDemonResult>[1]
type Eliminated = [boolean, boolean, boolean, boolean]
const stillIn: Eliminated = [false, false, false, false]
const allWarriorsOut: Eliminated = [false, true, true, true]
const demonOut: Eliminated = [true, false, false, false]

const d = 2 * CAP.radius
const lineX = [-1.5 * d, -0.5 * d, 0.5 * d, 1.5 * d] as const

function opening() {
  const state = placeDemonStart(newDemon(), [...lineX])
  assert.ok(state)
  return state
}

// Drive the rule reducer independently of collision geometry.
function settle(state: DemonState, out = stillIn) {
  const moved = state.table.map((cap, seat) => ({
    ...cap, position: { ...cap.position, y: out[seat] ? -0.1 : cap.position.y },
  })) as DemonState['table']
  return applyDemonResult(state, {
    shooter: state.active, out, final: moved,
  } as Result)
}

test('魔王：第一大回合四人一律禁杀，空弹合法，魔王各有两弹', () => {
  let state = opening()
  for (const seat of [0, 0, 1, 2, 3]) {
    assert.equal(state.bigRound, 1)
    assert.equal(state.active, seat)
    const before = state
    const invalid = settle(state, allWarriorsOut)
    assert.deepEqual(invalid.table, before.table)
    assert.equal(invalid.active, seat)
    assert.equal(invalid.shotsRemaining, before.shotsRemaining)
    assert.equal(invalid.winner, null)
    state = settle(state)
  }
  assert.equal(state.bigRound, 2)
  assert.equal(state.active, 0)
  assert.equal(state.shotsRemaining, 2)
})

test('魔王：勇士3打掉第一条命，复活弹后直接轮到下一轮勇士1', () => {
  let state = opening()
  for (let i = 0; i < 9; i++) state = settle(state)
  assert.equal(state.bigRound, 2)
  assert.equal(state.active, 3)
  state = settle(state, demonOut)
  assert.equal(state.phase, 'revive-place')
  assert.equal(state.lives, 1)
  const revived = placeDemonRevival(state, 0.23, 0)
  assert.ok(revived)
  assert.equal(revived.active, 0)
  assert.equal(revived.shotsRemaining, 1)
  state = settle(revived)
  assert.equal(state.bigRound, 3)
  assert.equal(state.active, 1)
  assert.equal(state.winner, null)
})

test('魔王：首回合后勇士全出局判魔王赢，魔王最后一命用尽时勇士优先胜', () => {
  let state = opening()
  for (let i = 0; i < 5; i++) state = settle(state)
  assert.equal(settle(state, allWarriorsOut).winner, 'demon')
  const lastLife = { ...state, lives: 1, shotsRemaining: 1 }
  assert.equal(settle(lastLife, [true, true, true, true]).winner, 'warriors')
})

test('魔王：勇士第 n+2 大回合从空心白盒复活，没弹出就不消耗机会', () => {
  let state = opening()
  for (let i = 0; i < 5; i++) state = settle(state)
  assert.equal(state.bigRound, 2)
  state = settle(state, [false, true, false, false])
  assert.equal(state.alive[1], false)
  assert.equal(state.reviveAt[1], 4)
  for (let i = 0; i < 16 && !(state.bigRound === 4 && state.active === 1); i++) {
    if (state.bigRound < 4) assert.notEqual(state.active, 1)
    state = settle(state)
  }
  assert.equal(state.bigRound, 4)
  assert.equal(state.active, 1)
  assert.equal(state.revival, 'warrior')
  assert.equal(state.table[1].position.x, 0)
  assert.equal(state.table[1].position.z, 0)
  const stuck = applyDemonResult(state, {
    shooter: state.active, out: stillIn, final: state.table, obstacleRemainedHollow: true,
  } as Result)
  assert.equal(stuck.revival, 'warrior')
  assert.equal(stuck.active, 1)
  assert.equal(stuck.shotsRemaining, 1)
  assert.deepEqual(stuck.table, state.table)
})

test('魔王：复活弹结束后只分开复活棋子，不推走原地的勇士', () => {
  let state = opening()
  for (let i = 0; i < 5; i++) state = settle(state)
  state = settle(state, demonOut)
  const occupied = state.table[1].position
  const revived = placeDemonRevival(state, occupied.x, occupied.z)
  assert.ok(revived)
  const resolved = settle(revived)
  const a = resolved.table[0].position, b = resolved.table[1].position
  assert.deepEqual(b, occupied)
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= d - 1e-8)
})

test('魔王：四种模板均合法，孤立、重叠或离开开放桌沿的阵形不合法', () => {
  for (const name of ['line', 'triangle', 'diamond', 'box'] as const) {
    const table = demonFormation(name)
    assert.ok(validDemonSetup(table), name)
  }
  assert.equal(placeDemonStart(newDemon(), [0, 0, 0, 0]), undefined)
  assert.equal(placeDemonStart(newDemon(), [lineX[0], lineX[1], lineX[2], 0.34]), undefined)
  assert.equal(placeDemonStart(newDemon(), [...lineX], [0.12, 0.12, 0.12, 0.12]), undefined)
})

test('魔王：四种阵形按实物盖径贴近，保留魔王/勇士顺序和开放边间距', () => {
  const offset = d + 0.0008
  const base = TABLE.depth / 2 - CAP.radius - 0.0035
  const h = offset * Math.sqrt(3) / 2
  const positions = (preset: Parameters<typeof demonFormation>[0]) => demonFormation(preset)
    .map(({ position: { x, z } }) => [x, z])
  assert.deepEqual(positions('line'), [[-1.5 * offset, base], [-0.5 * offset, base], [0.5 * offset, base], [1.5 * offset, base]])
  assert.deepEqual(positions('triangle'), [[0, base - offset], [-offset, base], [0, base], [offset, base]])
  assert.deepEqual(positions('diamond'), [[0, base - 2 * h], [-offset / 2, base - h], [offset / 2, base - h], [0, base]])
  assert.deepEqual(positions('box'), [[-offset / 2, base - offset], [offset / 2, base - offset], [-offset / 2, base], [offset / 2, base]])
})
