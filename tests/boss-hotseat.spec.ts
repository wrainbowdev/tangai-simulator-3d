import { expect, test } from '@playwright/test'

test('hotseat Demon starts from a chosen formation and passes to the first warrior after two shots', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/')
  await page.getByRole('button', { name: '魔王模式', exact: true }).click()
  await page.locator('#enter-boss').click()
  await expect(page.locator('#boss-role')).toHaveText('开局布阵')
  await page.locator('#boss-formation').selectOption('box')
  await page.getByRole('button', { name: '确认摆棋' }).click()
  await expect(page.locator('#boss-role')).toContainText('魔王 · 2 弹')
  for (const next of ['魔王 · 1 弹', '勇士 1 · 1 弹']) {
    await page.locator('#aim').click()
    await expect(page.locator('#charge')).toBeEnabled()
    await page.keyboard.press('Space')
    await expect(page.locator('#view-label')).toHaveText('击打回放')
    await expect(page.locator('#boss-role')).toContainText(next, { timeout: 9000 })
  }
  await expect(page.locator('#boss-round')).toContainText('第 1 大回合')
  await page.screenshot({ path: testInfo.outputPath('hotseat-demon.png') })
  expect(errors).toEqual([])
})
