import { expect, test } from '@playwright/test'

test('four browser clients can arrange seats, confirm placement and watch the same boss turn', async ({ browser }) => {
  test.setTimeout(125_000)
  const contexts = await Promise.all(Array.from({ length: 4 }, () => browser.newContext({
    reducedMotion: 'reduce',
    viewport: { width: 800, height: 600 },
  })))
  try {
    const errors: string[] = []
    const views = await Promise.all(contexts.map(async context => {
      const page = await context.newPage()
      page.on('pageerror', error => errors.push(error.message))
      return page
    }))
    const [host, demon, warrior2, warrior3] = views
    await host.goto('/')
    await host.locator('#boss-mode').click()
    await host.locator('#boss-online-play').click()
    await host.locator('#boss-create').click()
    await expect(host.locator('#boss-active-room')).toHaveText(/^[0-9A-Z]{6}$/)
    const code = await host.locator('#boss-active-room').textContent()
    for (const guest of [demon, warrior2, warrior3]) {
      await guest.goto('/?room=' + code + '&mode=demon')
      await expect(guest.locator('#boss-mode')).toBeEnabled({ timeout: 20_000 })
      await expect(guest.locator('#boss-active-room')).toHaveText(code!, { timeout: 10_000 })
    }
    await expect(host.locator('#boss-seats')).not.toContainText('空位')
    await host.locator('#boss-demon-seat').selectOption('1')
    await expect(demon.locator('#boss-you')).toHaveText('你的身份：魔王')
    await expect(host.locator('#boss-you')).toHaveText('你的身份：勇士 1')
    await warrior2.getByRole('button', { name: '勇士 2 前移' }).click()
    await expect(warrior2.locator('#boss-you')).toHaveText('你的身份：勇士 1')
    await expect(host.locator('#boss-you')).toHaveText('你的身份：勇士 2')
    for (const view of views) await expect(view.locator('#stage')).toBeHidden()
    for (const view of views) await view.locator('#boss-ready').click()
    await expect(demon.locator('#boss-confirm')).toBeVisible()
    await expect(host.locator('#boss-confirm')).toBeHidden()
    await demon.locator('#boss-formation').selectOption('box')
    await demon.locator('#boss-confirm').click()
    await expect(host.locator('#boss-role')).toHaveText('魔王 · 2 弹')
    for (const nextRole of ['魔王 · 1 弹', '勇士 1 · 1 弹']) {
      await expect(host.locator('#aim')).toBeDisabled()
      await demon.locator('#aim').click()
      await expect(demon.locator('#charge')).toBeEnabled()
      await demon.keyboard.press('Space')
      for (const view of views) await expect(view.locator('#boss-role')).toHaveText(nextRole, { timeout: 12_000 })
    }
    await expect(warrior2.locator('#aim')).toBeEnabled()
    await expect(demon.locator('#aim')).toBeDisabled()
    await warrior2.reload()
    await expect(warrior2.locator('#stage')).toBeVisible({ timeout: 15_000 })
    await expect(warrior2.locator('#boss-role')).toHaveText('勇士 1 · 1 弹', { timeout: 20_000 })
    await expect(warrior2.locator('#aim')).toBeEnabled({ timeout: 15_000 })
    expect(errors).toEqual([])
  } finally {
    await Promise.all(contexts.map(context => context.close()))
  }
})
