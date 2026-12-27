import '../setup'
import { test, expect } from '@playwright/test'
import { createServer } from '@robos/api'
import { closeTestServer } from './closeTestServer'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createServer as http } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fixture } from '../vision-fixture'
import { TestCamera } from '../camera'

test('vision settings filter overlays, archive and object rules', async ({ page }) => {
  const worker = await fixture()
  const oldSecret = process.env.VISION_SECRET
  process.env.ROBOS_VISION_URL = worker.url
  process.env.VISION_SECRET = worker.secret
  const dir = mkdtempSync(join(tmpdir(), 'robos-vision-'))
  // Stands in for the site the wide model comes from, slow enough to watch.
  const model = randomBytes(300000)
  const site = http((_, res) => {
    res.write(model.subarray(0, 150000))
    setTimeout(() => res.end(model.subarray(150000)), 4000)
  }).listen(0, '127.0.0.1')
  await new Promise((done) => site.once('listening', done))
  const wide = {
    url: `http://127.0.0.1:${(site.address() as AddressInfo).port}/`,
    sha256: createHash('sha256').update(model).digest('hex'),
    bytes: model.length,
  }
  const app = await createServer({ data: dir, quiet: true, camera: new TestCamera(), wide })
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  try {
    await page.goto(origin)
    await page.getByLabel('Username').fill('Lab')
    await page.getByLabel('Password').fill(randomUUID())
    await page.getByRole('button', { name: 'Create administrator' }).click()
    const go = (path: string) => page.locator('nav a[href="/' + path + '"]').click()
    await go('assistant')
    await page.getByLabel('Camera analysis', { exact: true }).check()
    await page.getByLabel('Minimum confidence (%)').fill('80')
    await page.getByLabel('Objects to report').fill('cup')
    await page.getByRole('button', { name: 'Save analysis settings' }).click()
    await expect(page.locator('.visionObjects b')).toHaveText('cup')
    await expect(page.locator('.visionEvents strong')).toHaveCount(2, { timeout: 8000 })
    await page.getByRole('combobox', { name: 'Event', exact: true }).selectOption('label:cup')
    await expect(page.locator('.visionEvents strong')).toHaveText('cup')
    for (const width of [1440, 375]) {
      await page.setViewportSize({ width, height: 960 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.screenshot({ path: test.info().outputPath('vision-' + width + '.png'), fullPage: true })
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await go('camera')
    await expect(page.locator('.boxes b')).toHaveText(/cup · #[0-9a-f]{6} · 91%/)
    await go('automations')
    await page.getByRole('combobox', { name: 'When' }).selectOption('object')
    await page.getByLabel('Object', { exact: true }).fill('cup')
    await page.getByRole('checkbox', { name: 'Eco', exact: true }).uncheck()
    await page.getByRole('checkbox', { name: 'Notify', exact: true }).check()
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(page.getByText(/Object detected cup/)).toBeVisible()
    await go('assistant')
    const models = page.locator('select[name=model]')
    await expect(models.locator('option')).toHaveText(['Fast', 'Balanced', 'Accurate'])
    await page.getByText('Wide model: 365 kinds of objects').click()
    const download = page.getByRole('button', { name: 'Download the model' })
    await expect(download).toBeDisabled()
    await page.setViewportSize({ width: 375, height: 960 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await page.locator('.wideModel').screenshot({ path: test.info().outputPath('wide-terms-375.png') })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByLabel('I have read this and accept the terms').check()
    await download.click()
    await expect(page.getByText('Wide model: 365 kinds of objects · 50%')).toBeVisible()
    await expect(models.locator('option')).toHaveCount(4, { timeout: 10000 })
    await models.selectOption('wide')
    await page.getByRole('button', { name: 'Save analysis settings' }).click()
    await expect.poll(() => worker.requests.at(-1)?.model, { timeout: 8000 }).toBe('wide')
    await expect(page.getByText('What it recognises · 3')).toBeVisible({ timeout: 10000 })
    await page.locator('.visionLayout').screenshot({ path: test.info().outputPath('wide-ready.png') })
    await page.getByRole('button', { name: 'Delete the model' }).click()
    await expect(models).toHaveValue('balanced')
    await expect(models.locator('option')).toHaveCount(3)
    page.on('dialog', (dialog) => void dialog.accept())
    await page.getByRole('button', { name: 'Clear detection history' }).click()
    await expect(page.getByText('No detections for this selection.')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await closeTestServer(page, app)
    worker.close()
    site.close()
    delete process.env.ROBOS_VISION_URL
    if (oldSecret === undefined) delete process.env.VISION_SECRET
    else process.env.VISION_SECRET = oldSecret
    rmSync(dir, { recursive: true, force: true })
  }
})
