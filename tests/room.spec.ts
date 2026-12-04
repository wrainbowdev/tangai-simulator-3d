import { expect, test } from '@playwright/test'
import type { Page, WebSocketRoute } from '@playwright/test'
import type { ClientMessage, ServerMessage } from '../shared/3d/protocol'

const turn = async (page: Page) => Number(await page.locator('#stage').getAttribute('data-turn-id'))
const score = async (page: Page) => [
  Number(await page.locator('#score-green').textContent()),
  Number(await page.locator('#score-orange').textContent()),
]
const parse = (message: string | Buffer) => JSON.parse(message.toString())

async function shoot(page: Page, pressDown = false) {
  await expect(page.locator('#view-label')).toHaveText('观察视角')
  await expect(page.locator('#aim')).toBeEnabled()
  await page.keyboard.press('f')
  await expect(page.locator('#charge')).toBeEnabled()
  if (pressDown) {
    await page.keyboard.press('s')
    await expect(page.locator('#pitch')).toHaveText('-1.0°')
  }
  await page.keyboard.press('Space')
  await expect(page.locator('#charge')).toBeDisabled()
}

test('two browser sessions preserve opening rules, camera and shot authority across disconnects', async ({ browser }) => {
  test.setTimeout(75_000)
  const [green, orange] = await Promise.all([
    browser.newContext({ reducedMotion: 'reduce' }),
    browser.newContext({ reducedMotion: 'reduce' }),
  ])
  const [host, guest] = await Promise.all([green.newPage(), orange.newPage()])
  await guest.addInitScript(() => { Object.defineProperty(crypto, 'randomUUID', { value: undefined }) })
  try {
    let missBeforeAck = true
    let missBeforeReceipt = false
    let resend = false
    let prescribedPower: number | undefined
    let duplicateAcks = 0
    let hostConnections = 0
    let guestConnections = 0
    let hostRoute: WebSocketRoute | undefined
    let lastShot: ClientMessage | undefined
    const forceClose = (server: WebSocketRoute) =>
      server.close({ code: 4000, reason: 'Regression test disconnect' })
    let guestServer: WebSocketRoute | undefined
    await host.routeWebSocket('**/room-ws', client => {
      const server = client.connectToServer()
      hostRoute = server
      hostConnections++
      client.onMessage(async message => {
        const payload = parse(message) as ClientMessage
        if (payload.type === 'shoot_3d') {
          if (prescribedPower !== undefined) {
            payload.shot.power = prescribedPower
            prescribedPower = undefined
            message = JSON.stringify(payload)
          }
          lastShot = payload
          if (missBeforeReceipt) {
            missBeforeReceipt = false
            await forceClose(server)
            return
          }
        }
        server.send(message)
        if (payload.type === 'shoot_3d' && resend) {
          resend = false
          server.send(message)
        }
      })
      server.onMessage(async message => {
        const payload = parse(message) as ServerMessage
        if (missBeforeAck && payload.type === 'shot_result_3d') {
          missBeforeAck = false
          await forceClose(server)
        } else {
          if (payload.type === 'shot_ack_3d') duplicateAcks++
          client.send(message)
        }
      })
    })
    await guest.routeWebSocket('**/room-ws', client => {
      guestConnections++
      const server = client.connectToServer()
      guestServer = server
      // The first shot leaves the caps close enough for a tap to touch, so aim this test miss away.
      client.onMessage(message => {
        const payload = parse(message) as ClientMessage
        if (payload.type === 'shoot_3d') payload.shot = { yaw: Math.PI, pitch: 0, offset: 0, power: 0.05 }
        server.send(payload.type === 'shoot_3d' ? JSON.stringify(payload) : message)
      })
    })

    await host.goto('/?debug')
    await host.locator('#room-mode').click()
    await host.locator('#create-room').click()
    await expect(host.locator('#active-room')).toHaveText(/^[A-Z0-9]{6}$/)
    const code = (await host.locator('#active-room').textContent())!
    await guest.goto('/?debug&room=' + code)
    await expect(guest.locator('#duel-seats')).toContainText('橙盖（你）', { timeout: 20_000 })
    await expect(host.locator('#stage')).toBeHidden()
    await host.locator('#ready').click()
    await guest.locator('#ready').click()
    await host.locator('#rps-rock').click()
    await guest.locator('#rps-scissors').click()
    await expect(host.locator('#turn')).toContainText('轮到你')
    await expect(guest.locator('#aim')).toBeDisabled()
    await expect.poll(() => turn(host)).toBe(2)
    const firstTurn = await turn(host)

    guestServer!.send(JSON.stringify({
      type: 'shoot_3d', turnId: firstTurn, shotId: 'wrong-seat',
      shot: { yaw: 0, pitch: 0, offset: 0, power: 1 },
    }))
    await expect(guest.locator('#status')).toHaveText('当前不能出手。')
    expect(await turn(guest)).toBe(firstTurn)
    await expect.poll(() => score(host)).toEqual([0, 0])

    hostRoute!.send(JSON.stringify({
      type: 'shoot_3d', turnId: firstTurn, shotId: 'old-angle',
      shot: { yaw: 0, pitch: -Math.PI / 9, offset: 0, power: 0.7 },
    }))
    await expect(host.locator('#status')).toHaveText('出手参数超出范围。')
    await expect.poll(() => score(host)).toEqual([0, 0])

    const guestStage = guest.locator('#stage')
    const canvas = (await guestStage.locator('canvas').boundingBox())!
    await guest.mouse.move(canvas.x + canvas.width * 0.3, canvas.y + canvas.height * 0.5)
    await guest.mouse.down()
    await guest.mouse.move(canvas.x + canvas.width * 0.3 + canvas.height * 0.5, canvas.y + canvas.height * 0.5, { steps: 10 })
    await guest.mouse.up()
    await expect.poll(async () => JSON.parse((await guestStage.getAttribute('data-rails'))!)[0]).toBeLessThan(0.25)
    const guestCamera = async () => JSON.parse((await guestStage.getAttribute('data-camera'))!)
      .flat().map((value: number) => value.toFixed(8))
    const beforeReplay = await guestCamera()

    // The first opening miss is a free retry even if the shooter loses the response.
    await shoot(host, true)
    await expect.poll(async () => {
      const shot = await guestStage.getAttribute('data-shot')
      return shot ? JSON.parse(shot).pitch : 0
    }).toBeLessThan(0)
    expect(await guestCamera()).toEqual(beforeReplay)
    expect(JSON.parse((await guestStage.getAttribute('data-rails'))!)[0]).toBeLessThan(0.25)
    await expect.poll(() => hostConnections).toBe(2)
    await expect.poll(() => turn(host)).toBe(firstTurn + 1)
    await expect(host.locator('#aim')).toBeEnabled()
    await expect(guest.locator('#aim')).toBeDisabled()
    expect(lastShot?.type).toBe('shoot_3d')
    hostRoute!.send(JSON.stringify(lastShot))
    await expect.poll(() => duplicateAcks).toBe(1)
    expect(await score(host)).toEqual([0, 0])

    // A shot lost before reaching the authority does not consume a turn.
    missBeforeReceipt = true
    await shoot(host)
    await expect.poll(() => hostConnections).toBe(3)
    await expect(host.locator('#aim')).toBeEnabled()
    expect(await turn(host)).toBe(firstTurn + 1)
    expect(await score(guest)).toEqual([0, 0])
    resend = true
    prescribedPower = 0.20
    await shoot(host)
    await expect.poll(() => duplicateAcks).toBe(2)

    // The second opening miss is likewise retried, even after disconnecting during replay.
    await expect(guest.locator('#aim')).toBeEnabled()
    await shoot(guest)
    await expect(guest.locator('#view-label')).toHaveText('击打回放')
    await forceClose(guestServer!)
    await expect.poll(() => guestConnections).toBe(2)
    await expect.poll(() => turn(guest)).toBe(firstTurn + 3)
    await expect(guest.locator('#aim')).toBeEnabled()
    await expect(host.locator('#aim')).toBeDisabled()
    expect(await score(guest)).toEqual([0, 0])
  } finally {
    await Promise.all([green.close(), orange.close()])
  }
})
