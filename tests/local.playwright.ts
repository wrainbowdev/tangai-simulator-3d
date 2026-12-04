import { expect, test } from '@playwright/test'
import { WebSocket } from 'ws'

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
    await expect(host.locator('#turn')).toContainText('轮到你')
    await expect(guest.locator('#aim')).toBeDisabled()
    await host.locator('#aim').click()
    await expect(host.locator('#charge')).toBeEnabled()
    await host.keyboard.press('Space')
    await expect(guest.locator('#score-orange')).toHaveText('1', { timeout: 15_000 })
    await expect(guest.locator('#turn')).toContainText('轮到你', { timeout: 10_000 })
    await guest.reload()
    await expect(guest.locator('#turn')).toContainText('轮到你', { timeout: 15_000 })
    await expect(guest.locator('#score-orange')).toHaveText('1')
    await guest.locator('#aim').click()
    await expect(guest.locator('#charge')).toBeEnabled()
    await guest.keyboard.press('Space')
    await expect(host.locator('#score-green')).toHaveText('1', { timeout: 15_000 })
    await expect(guest.locator('#score-green')).toHaveText('1')
  } finally {
    await Promise.all([hostSession.close(), guestSession.close()])
  }
})
