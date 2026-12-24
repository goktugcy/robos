import '../setup'
import { test, expect } from '@playwright/test'
import { createServer } from '@robos/api'
import { closeTestServer } from './closeTestServer'
import { pair } from './pair'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

test('administrator applies a custom profile, checks history and returns to balanced', async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), 'robos-power-'))
  const app = await createServer({
    data: dir,
    quiet: true,
    robot: { host: '127.0.0.1', port: 0 },
  })
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const errors: string[] = []
  let robot: Awaited<ReturnType<typeof pair>> | undefined
  page.on('pageerror', (e) => errors.push(e.message))
  try {
    await page.goto(origin)
    await page.getByLabel('Username').fill('Lab')
    await page.getByLabel('Password').fill(randomUUID())
    await page.getByRole('button', { name: 'Create administrator' }).click()
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
    robot = await pair(page)
    await page.locator('nav a[href="/power"]').click()
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await expect(button('Balanced')).toHaveAttribute('aria-pressed', 'true')
    // The charge follows the battery's voltage, and the charger's state shows everywhere.
    const summary = page.locator('.batterySummary')
    await expect(summary.locator('strong')).toHaveText('84%')
    await expect(summary.locator('.chargeState')).toHaveCount(0)
    robot.cell = [3.53, 1]
    await expect(summary.locator('strong')).toHaveText('4%')
    await expect(summary.locator('.chargeState')).toHaveText('Charging')
    await expect(summary).toContainText('3.53 V')
    // Low, but no warning while it charges.
    await expect(page.locator('.banner')).toHaveCount(0)
    await expect(page.locator('.lucide-battery-charging').first()).toBeVisible()
    await page.locator('nav a[href="/"]').click()
    await expect(page.locator('.metrics .metric').first()).toContainText('Charging')
    const activity = page.locator('section', { hasText: 'Recent activity' }).last()
    await expect(activity.getByText('Charging', { exact: true })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('charging.png') })
    robot.cell = [3.53, 0]
    await expect(page.locator('.metrics .metric').first()).toContainText('Battery')
    await expect(activity.getByText('Charging stopped')).toBeVisible()
    robot.cell = [3.98, 1]
    await page.locator('nav a[href="/power"]').click()
    await expect(summary.locator('.chargeState')).toHaveText('Charging')
    await page.getByLabel('Camera frame rate').selectOption('2')
    await page.getByLabel('Sensor interval').selectOption('500')
    await page.getByRole('slider', { name: 'Speed limit' }).press('Home')
    await page.getByLabel('Lighting', { exact: true }).uncheck()
    await button('Save and activate').click()
    await expect(button('Custom')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.profileEntry').first()).toContainText('Custom')
    await button('Standby').click()
    await expect(button('Standby')).toHaveAttribute('aria-pressed', 'true')
    await button('Custom').click()
    await expect(button('Custom')).toHaveAttribute('aria-pressed', 'true')
    await page.reload()
    await expect(page.getByRole('slider', { name: 'Speed limit' })).toHaveValue('10')
    await expect(page.getByLabel('Lighting', { exact: true })).not.toBeChecked()
    await expect(page.locator('.profileEntry')).toHaveCount(3)
    await expect(page.locator('.powerGraph svg').first()).toBeVisible()
    await button('24 h').click()
    await expect(button('24 h')).toHaveAttribute('aria-pressed', 'true')
    for (const width of [1440, 1024, 375]) {
      await page.setViewportSize({ width, height: 960 })
      await page.evaluate(() => window.scrollTo(0, 0))
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.screenshot({ path: test.info().outputPath('power-' + width + '.png') })
    }
    await page.evaluate(() => {
      localStorage.lang = 'tr'
    })
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Özel profil' })).toBeVisible()
    await button('Dengeli').click()
    await expect(button('Dengeli')).toHaveAttribute('aria-pressed', 'true')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    expect(errors).toEqual([])
  } finally {
    robot?.close()
    await closeTestServer(page, app)
    rmSync(dir, { recursive: true, force: true })
  }
})
