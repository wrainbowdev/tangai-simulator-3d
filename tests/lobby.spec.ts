import { expect, test } from '@playwright/test'

test('lobby gates the table; mobile long hold adjusts and releases once without selection', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  try {
    const page = await context.newPage()
    await page.goto('/?debug')
    await expect(page.getByRole('heading', { name: '弹盖大厅' })).toBeVisible()
    await expect(page.locator('#stage')).toBeHidden()
    await page.locator('#profile-name').fill('浪花')
    await page.locator('#profile-color').selectOption('violet')
    await page.locator('#profile-icon').selectOption('diamond')
    await page.reload()
    await expect(page.locator('#profile-name')).toHaveValue('浪花')
    await expect(page.locator('#profile-preview')).toHaveText('◆')
    await page.locator('#enter-practice').tap()
    await expect(page.locator('#lounge')).toBeHidden()
    await expect(page.locator('#stage')).toBeVisible()
    await expect(page.locator('#cap-tag-0')).toContainText('◆浪花')
    await page.locator('#aim').tap()
    await expect(page.locator('#charge')).toBeEnabled()
    const session = await context.newCDPSession(page)
    const hold = async (selector: string, duration: number, check: () => Promise<void>) => {
      const button = page.locator(selector)
      expect(await button.evaluate(el => getComputedStyle(el).userSelect)).toBe('none')
      const box = (await button.boundingBox())!
      const origin = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [origin] })
      await page.waitForTimeout(duration)
      await check()
      expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('')
      const calloutBlocked = await button.evaluate(el => !el.dispatchEvent(new MouseEvent('contextmenu', { cancelable: true, bubbles: true })))
      expect(calloutBlocked).toBe(true)
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    await hold('[data-adjust="pitchDown"]', 620, async () => {
      await expect(page.locator('#pitch')).not.toHaveText('0.0°')
      await expect(page.locator('#stage')).toHaveAttribute('data-shot', '')
    })
    await hold('#charge', 650, async () => {
      await expect(page.locator('#power-value')).not.toHaveText('0%')
      await expect(page.locator('#stage')).toHaveAttribute('data-shot', '')
    })
    await expect(page.locator('#view-label')).toHaveText('击打回放')
    await expect(page.locator('#stage')).toHaveAttribute('data-shot', /^\{/)
    await page.locator('#back-to-lobby').tap()
    await expect(page.locator('#stage')).toBeHidden()
    await expect(page.locator('#enter-practice')).toBeVisible()
    await expect(page.locator('#profile-name')).toHaveValue('浪花')
  } finally {
    await context.close()
  }
})

test('room peers share updated nicknames and get separate marks even for matching requests', async ({ browser }) => {
  const contexts = await Promise.all([browser.newContext(), browser.newContext()])
  try {
    const [host, guest] = await Promise.all(contexts.map(context => context.newPage()))
    await host.goto('/')
    await host.locator('#room-mode').click()
    await host.locator('#profile-name').fill('小青柠')
    for (const option of [['color', 'violet'], ['icon', 'diamond']]) {
      await host.locator('#profile-' + option[0]).selectOption(option[1])
    }
    await host.locator('#create-room').click()
    await expect(host.locator('#active-room')).toHaveText(/^[A-Z0-9]{6}$/)
    const code = await host.locator('#active-room').textContent()
    await guest.goto('/?room=' + code)
    await expect(guest.locator('#duel-seats')).toContainText('小青柠')
    await guest.locator('#profile-name').fill('<b>同色</b>')
    await guest.locator('#profile-color').selectOption('violet')
    await guest.locator('#profile-icon').selectOption('diamond')
    await expect(host.locator('#duel-seats')).toContainText('<b>同色</b>')
    await expect(host.locator('#duel-seats b')).toHaveCount(0)
    expect(await host.locator('#duel-seats i').allTextContents()).toEqual(['◆', 'Ⅱ'])
    expect(await guest.locator('#duel-seats i').allTextContents()).toEqual(['◆', 'Ⅱ'])
    for (const page of [host, guest]) await expect(page.locator('#stage')).toBeHidden()
    await host.locator('#ready').click()
    await expect(host.locator('#stage')).toBeHidden()
    await guest.locator('#ready').click()
    await expect(host.locator('#stage')).toBeVisible()
    await expect(guest.locator('#stage')).toBeVisible()
    await expect(host.locator('#cap-tag-1')).toContainText('Ⅱ<b>同色</b>')
    await expect(guest.locator('#cap-tag-0')).toContainText('◆小青柠')
    await guest.reload()
    await expect(guest.locator('#cap-tag-0')).toContainText('◆小青柠')
  } finally {
    await Promise.all(contexts.map(context => context.close()))
  }
})
