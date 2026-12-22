import '../setup'
import { test, expect } from '@playwright/test'
import { createServer } from '@robos/api'
import { closeTestServer } from './closeTestServer'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

test('administrator applies a custom simulator profile, checks history and returns to balanced', async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), 'robos-power-'))
  const app = await createServer({ data: dir, quiet: true })
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  try {
    await page.goto(origin)
    await page.getByLabel('Username').fill('Simulator')
    await page.getByLabel('Password').fill(randomUUID())
    await page.getByRole('button', { name: 'Create administrator' }).click()
    await page.locator('nav a[href="/power"]').click()
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await expect(button('Balanced')).toHaveAttribute('aria-pressed', 'true')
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
    await closeTestServer(page, app)
    rmSync(dir, { recursive: true, force: true })
  }
})
