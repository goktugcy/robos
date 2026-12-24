import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'

// Runs against `pnpm start` itself, as after an installation: no robot and no camera.
test('a new installation shows no invented values and leads to pairing', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Username').fill('Owner')
  await page.getByLabel('Password').fill(randomUUID())
  await page.getByRole('button', { name: 'Create administrator' }).click()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await expect(page.locator('.banner')).toContainText('No mBot2 is paired yet.')
  await expect(page.getByRole('button', { name: 'Start driving' })).toBeDisabled()
  await expect(page.locator('.feed')).toContainText('Camera not connected')
  await expect(page.getByRole('button', { name: 'Start recording' })).toHaveCount(0)
  await expect(page.locator('.metrics strong')).toHaveText(['—%', '— m/s', /^—\s+cm$/, '— ms'])
  await expect(page.locator('.metrics .origin').first()).toHaveText('Not paired')
  await expect(page.locator('body')).not.toContainText(/simulat/i)
  await page.locator('nav a[href="/sensors"]').click()
  await expect(page.getByText('No device is paired yet.', { exact: false })).toBeVisible()
  await expect(page.getByText('No readings to show yet.')).toBeVisible()
  // The simulator's old address leads to the robot.
  await page.goto('/simulator')
  await expect(page).toHaveURL(/\/hardware$/)
  await expect(page.locator('.robotLink')).toContainText('Not paired')
  for (const width of [1024, 375]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/')
    await expect(page.locator('.banner')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.screenshot({ path: test.info().outputPath('fresh-' + width + '.png'), fullPage: true })
  }
})
