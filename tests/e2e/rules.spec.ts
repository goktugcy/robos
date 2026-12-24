import '../setup'
import { test, expect } from '@playwright/test'
import { createServer } from '@robos/api'
import { closeTestServer } from './closeTestServer'
import { pair } from './pair'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

test('administrator schedules, edits, suspends and deletes rules', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'robos-rules-'))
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
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('Create administrator').click()
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
    robot = await pair(page)
    await page.locator('nav a[href="/automations"]').click()
    const trigger = page.getByRole('combobox', { name: 'When' })
    const rows = page.locator('.ruleRow')
    await trigger.selectOption('interval')
    await page.getByLabel('Interval (s)').fill('5')
    await page.getByLabel('Cooldown (s)').fill('15')
    await page.getByRole('checkbox', { name: 'Eco', exact: true }).uncheck()
    await page.getByRole('checkbox', { name: 'Notify' }).check()
    await button('Add').click()
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('Next interval')
    await expect(rows).toContainText('Last attempt', { timeout: 10000 })
    const events = await (await page.request.get(origin + '/api/v1/events')).json()
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ event: 'notification' })]))
    await button('Edit rule').click()
    await expect(page.getByLabel('Interval (s)')).toHaveValue('5')
    await page.getByLabel('Interval (s)').fill('300')
    await button('Save').click()
    await expect(rows).toContainText('Repeat every 300 s')
    await expect(rows).not.toContainText('Last attempt')
    await trigger.selectOption('light')
    await page.getByLabel('≤ %').fill('100')
    await page.getByLabel('Delay (s)').fill('120')
    await button('Add').click()
    await expect(rows).toHaveCount(2)
    await expect(rows.last()).toContainText('Action pending')
    await page.reload()
    await expect(rows.last()).toContainText('Action pending')
    for (const width of [1440, 1024, 375]) {
      await page.setViewportSize({ width, height: 960 })
      await page.evaluate(() => window.scrollTo(0, 0))
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.screenshot({ path: test.info().outputPath('rules-' + width + '.png'), fullPage: true })
    }
    await rows.last().getByLabel('Enabled').click()
    await expect(rows.last().getByLabel('Enabled')).not.toBeChecked()
    await expect(rows.last()).not.toContainText('Action pending')
    await page.evaluate(() => {
      localStorage.lang = 'tr'
    })
    await page.reload()
    await expect(rows.last().getByLabel('Açık')).not.toBeChecked()
    await expect(rows.first()).toContainText('Sonraki aralık')
    await rows.first().getByRole('button', { name: 'Kuralı düzenle' }).click()
    await expect(page.getByLabel('Aralık (sn)')).toHaveValue('300')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await button('İptal').click()
    page.once('dialog', (d) => void d.accept())
    await rows.last().getByRole('button', { name: 'Sil', exact: true }).click()
    await expect(rows).toHaveCount(1)
    expect(errors).toEqual([])
  } finally {
    robot?.close()
    await closeTestServer(page, app)
    rmSync(dir, { recursive: true, force: true })
  }
})
