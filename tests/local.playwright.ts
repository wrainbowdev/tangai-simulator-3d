import { expect, test } from '@playwright/test'
import { WebSocket } from 'ws'
import type { ClientMessage, ServerMessage } from '../shared/3d/protocol'
import { duelFormation, yawToward } from '../shared/3d/shot'

test('built HTML and assets use the same origin as the room endpoint', async ({ request, baseURL }) => {
  const index = await request.get('/?room=ABC234')
  expect(index.status()).toBe(200)
  expect(index.headers()['content-type']).toContain('text/html')
  const script = (await index.text()).match(/<script[^>]+src="([^"]+)"/)?.[1]
  expect(script).toMatch(/^\/assets\//)
  const js = await request.head(script!)
  expect(js.status()).toBe(200)
  expect(js.headers()['content-type']).toContain('text/javascript')
  expect(Number(js.headers()['content-length'])).toBeGreaterThan(0)
  expect((await request.get('/assets/not-here.js')).status()).toBe(404)
  expect((await request.get('/room-ws')).status()).toBe(426)

  const socketUrl = new URL('/room-ws', baseURL!)
  socketUrl.protocol = 'ws:'
  const rejected = await new Promise<number>((resolve, reject) => {
    const socket = new WebSocket(socketUrl, { origin: 'https://example.test' })
    socket.once('unexpected-response', (_request, response) => { response.resume(); resolve(response.statusCode ?? 0) })
    socket.once('error', reject)
    socket.once('open', () => { socket.close(); reject(new Error('Cross-origin upgrade unexpectedly accepted')) })
  })
  expect(rejected).toBe(401)
})

test('two players join by invitation, shoot and resume through the built game UI', async ({ browser, baseURL }) => {
  test.setTimeout(55_000)
  const hostSession = await browser.newContext({ reducedMotion: 'reduce' })
  const guestSession = await browser.newContext({ reducedMotion: 'reduce' })
  try {
    const host = await hostSession.newPage()
    const guest = await guestSession.newPage()
    // LAN HTTP exposes cryptographic random bytes without secure-context randomUUID.
    await guest.addInitScript(() => { Object.defineProperty(crypto, 'randomUUID', { value: undefined }) })
    await host.goto(baseURL!)
    await host.getByRole('button', { name: '私人房间', exact: true }).click()
    await host.getByRole('button', { name: '创建房间', exact: true }).click()
    await expect(host.locator('#active-room')).toHaveText(/^[A-Z0-9]{6}$/)
    const code = await host.locator('#active-room').textContent()
    await guest.goto('/?room=' + code)
    await expect(guest.locator('#duel-seats')).toContainText('橙盖（你）', { timeout: 15_000 })
    await expect(host.locator('#stage')).toBeHidden()
    await host.getByRole('button', { name: '准备', exact: true }).click()
    await guest.getByRole('button', { name: '准备', exact: true }).click()
    await host.locator('#rps-rock').click()
    await guest.locator('#rps-scissors').click()
    await expect(host.locator('#turn')).toContainText('轮到你')
    await expect(guest.locator('#aim')).toBeDisabled()
    await host.locator('#aim').click()
    await expect(host.locator('#charge')).toBeEnabled()
    await host.keyboard.press('Space')
    await expect(host.locator('#aim')).toBeEnabled({ timeout: 15_000 })
    await expect(guest.locator('#score-orange')).toHaveText('0')
    await host.reload()
    await expect(host.locator('#turn')).toContainText('轮到你', { timeout: 15_000 })
    await expect(host.locator('#aim')).toBeEnabled()
    await expect(guest.locator('#aim')).toBeDisabled()
    await expect(host.locator('#score-green')).toHaveText('0')
  } finally {
    await Promise.all([hostSession.close(), guestSession.close()])
  }
})

async function peer(url: URL, origin: string) {
  const socket = new WebSocket(url, { origin })
  const queue: ServerMessage[] = []
  socket.on('message', data => queue.push(JSON.parse(data.toString()) as ServerMessage))
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve)
    socket.once('error', reject)
  })
  return {
    send(action: ClientMessage) { socket.send(JSON.stringify(action)) },
    async take<K extends ServerMessage['type']>(type: K, filter?: (m: Extract<ServerMessage, {type: K}>) => boolean) {
      const find = () => queue.findIndex(m => m.type === type && (!filter || filter(m as Extract<ServerMessage, {type: K}>)))
      await expect.poll(find).toBeGreaterThanOrEqual(0)
      return queue.splice(find(), 1)[0] as Extract<ServerMessage, {type: K}>
    },
    close() { socket.close() },
  }
}

test('packaged authority handles private RPS, foul/restore, 21-point BO rounds and scorer starts', async ({ baseURL }) => {
  test.setTimeout(90_000)
  const url = new URL('/room-ws', baseURL!)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  const clients = await Promise.all([peer(url, new URL(baseURL!).origin), peer(url, new URL(baseURL!).origin)] as const)
  const [host, guest] = clients
  try {
    host.send({ type: 'create_3d' })
    const { code } = await host.take('seat_3d')
    guest.send({ type: 'join_3d', code })
    await guest.take('seat_3d')
    host.send({ type: 'best_of_3d', bestOf: 3 })
    await guest.take('snapshot_3d', ({ state }) => state.match.bestOf === 3)
    for (const client of clients) client.send({ type: 'ready_3d' })
    await host.take('snapshot_3d', ({ state }) => state.phase === 'rps')

    host.send({ type: 'rps_3d', choice: 'rock' })
    const partly = await guest.take('snapshot_3d', ({ state }) => state.rps?.submitted[0] === true)
    expect(partly.state.rps).toEqual({ round: 1, submitted: [true, false], lastResult: null })
    guest.send({ type: 'rps_3d', choice: 'rock' })
    const tied = await host.take('snapshot_3d', ({ state }) => state.rps?.round === 2)
    expect(tied.state.rps?.submitted).toEqual([false, false])
    expect(tied.state.rps?.lastResult).toEqual({ choices: ['rock', 'rock'], winner: null })
    host.send({ type: 'rps_3d', choice: 'scissors' })
    guest.send({ type: 'rps_3d', choice: 'rock' })
    let { state } = await host.take('snapshot_3d', ({ state }) => state.phase === 'playing')
    expect(state.match.turn).toBe(1)
    expect(state.match.table).toEqual(duelFormation())

    async function fire(power: number, aimed = true) {
      const { turnId, turn, table } = state.match
      const shotId = 'tested-' + turnId
      const nextIn = Math.max(0, state.nextAt - Date.now() + 30)
      if (nextIn) await new Promise(resolve => setTimeout(resolve, nextIn))
      clients[turn].send({ type: 'shoot_3d', turnId, shotId,
        shot: { yaw: aimed ? yawToward(table[turn].position, table[1 - turn].position) : Math.PI,
          pitch: 0, offset: 0, power } })
      const [r1, r2] = await Promise.all(clients.map(client =>
        client.take('shot_result_3d', ({ replay }) => replay.shotId === shotId)))
      expect(r1.state.match).toEqual(r2.state.match)
      state = r1.state
    }

    // Two separate mandatory opening touches; after the first succeeds, restore to its result.
    await fire(0.2)
    expect(state.match.openingShots).toBe(1)
    const beforeRetry = state.match.table
    await fire(0.05, false)
    expect(state.match.turn).toBe(0)
    expect(state.match.openingShots).toBe(1)
    expect(state.match.table).toEqual(beforeRetry)
    expect(state.match.score).toEqual([0, 0])
    await fire(0.1)
    expect(state.match.openingShots).toBe(0)

    async function playRound() {
      for (let rack = 0; rack < 8 && state.match.roundWinner === null; rack++) {
        if (state.match.openingShots === 2) await fire(0.2)
        if (state.match.openingShots === 1) await fire(0.1)
        expect(state.match.openingShots).toBe(0)
        const shooter = state.match.turn
        await fire(0.05, false)
        expect(state.match.award).toEqual({ player: 1 - shooter, points: 1 })
        if (state.match.roundWinner !== null) break
        const foulId = state.match.turnId
        expect(state.match.pendingFoul?.fouling).toBe(shooter)
        const nextIn = Math.max(0, state.nextAt - Date.now() + 30)
        if (nextIn) await new Promise(resolve => setTimeout(resolve, nextIn))
        clients[shooter].send({ type: 'foul_decision_3d', turnId: foulId, decision: 'keep' })
        clients[1 - shooter].send({ type: 'foul_decision_3d', turnId: foulId, decision: 'reset' })
        ;({ state } = await host.take('snapshot_3d', ({ state }) => state.match.turnId > foulId))
        expect(state.match.turn).toBe(shooter)
        expect(state.match.inResnooker).toBe(true)
        const retryId = state.match.turnId
        clients[shooter].send({ type: 'forfeit_resnooker_3d', turnId: retryId })
        ;({ state } = await host.take('snapshot_3d', ({ state }) => state.match.turnId > retryId))
        expect(state.match.award).toEqual({ player: 1 - shooter, points: 5 })
        if (state.match.roundWinner === null) {
          expect(state.match.turn).toBe(1 - shooter)
          expect(state.match.openingShots).toBe(2)
          expect(state.match.table).toEqual(duelFormation(state.match.roundNumber, rack + 2))
        }
      }
      expect(state.match.roundWinner).not.toBeNull()
      expect(state.match.score[state.match.roundWinner!]).toBeGreaterThanOrEqual(21)
    }

    await playRound()
    const firstWinner = state.match.roundWinner!
    expect(state.match.winner).toBeNull()
    for (const client of clients) client.send({ type: 'ready_3d' })
    ;({ state } = await host.take('snapshot_3d', ({ state }) => state.match.roundNumber === 2))
    expect(state.match.turn).toBe(firstWinner)
    expect(state.match.score).toEqual([0, 0])
    expect(state.match.table).toEqual(duelFormation(2, 1))
    for (let round = 2; round <= 3; round++) {
      await playRound()
      if (state.match.winner !== null) break
      for (const client of clients) client.send({ type: 'ready_3d' })
      ;({ state } = await host.take('snapshot_3d', ({ state }) => state.match.roundNumber === round + 1))
    }
    const matchWinner = state.match.winner!
    expect(state.phase).toBe('finished')
    expect(state.match.wins[matchWinner]).toBe(2)
    const finishVersion = state.version
    for (const client of clients) client.send({ type: 'ready_3d' })
    ;({ state } = await host.take('snapshot_3d', ({ state }) => state.version > finishVersion && state.phase === 'playing'))
    expect(state.match.turn).toBe(matchWinner)
    expect(state.rps).toBeNull()
    expect(state.match.score).toEqual([0, 0])
    expect(state.match.wins).toEqual([0, 0])
  } finally {
    clients.forEach(client => client.close())
  }
})
