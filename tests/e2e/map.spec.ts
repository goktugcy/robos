import '../setup'
import { test, expect } from '@playwright/test'
import { createServer } from '@robos/api'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TestCamera } from '../camera'
import { fixture } from '../vision-fixture'
import { closeTestServer } from './closeTestServer'
import { pair } from './pair'

test('making a map of the home, naming a room and erasing it', async ({ page }) => {
  const worker = await fixture()
  process.env.ROBOS_VISION_URL = worker.url
  process.env.VISION_SECRET = worker.secret
  const dir = mkdtempSync(join(tmpdir(), 'robos-map-'))
  const app = await createServer({
    data: dir,
    quiet: true,
    camera: new TestCamera(),
    robot: { host: '127.0.0.1', port: 0 },
  })
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  let robot: Awaited<ReturnType<typeof pair>> | undefined
  try {
    await page.goto(origin)
    await page.getByLabel('Username').fill('Lab')
    await page.getByLabel('Password').fill(randomUUID())
    await page.getByRole('button', { name: 'Create administrator' }).click()
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
    robot = await pair(page, undefined, true)
    await page.locator('nav a[href="/map"]').click()
    await expect(page.getByText('There is no map yet.')).toBeVisible()
    await page.getByRole('button', { name: 'Start mapping' }).click()
    const roam = page.getByRole('button', { name: 'Let it roam by itself' })
    await expect(roam).toBeDisabled()
    await page.getByRole('button', { name: 'Start driving' }).click()
    const dock = page.locator('.driveDock')
    await dock.getByRole('button', { name: '1 min', exact: true }).click()
    await roam.click()
    await expect(dock.locator('.delegate')).toContainText('The assistant is exploring')
    await expect(page.locator('.mapRobot')).toBeVisible()
    await expect(page.getByText(/Spots: [3-9]/)).toBeVisible({ timeout: 20000 })
    await dock.getByRole('button', { name: 'End permission' }).click()
    await expect.poll(() => robot!.motors.join()).toBe('0,0')
    await page.getByLabel('Name, such as Kitchen').fill('Kitchen')
    await page.keyboard.press('Enter')
    await expect(page.locator('.mapPlace')).toHaveText('Kitchen')
    await dock.getByRole('button', { name: 'End driving' }).click()
    // Someone's own words are only text.
    page.once('dialog', (dialog) => void dialog.accept('<b>Hall</b>'))
    await page.getByRole('button', { name: 'New name: Kitchen' }).click()
    await expect(page.locator('.mapPlace')).toHaveText('<b>Hall</b>')
    await page.getByRole('button', { name: 'Stop mapping' }).click()
    await expect(page.getByRole('button', { name: 'Continue mapping' })).toBeVisible()
    for (const width of [1440, 768, 375, 320]) {
      await page.setViewportSize({ width, height: 960 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.screenshot({ path: test.info().outputPath('map-' + width + '.png'), fullPage: true })
    }
    page.once('dialog', (dialog) => void dialog.accept())
    await page.getByRole('button', { name: 'Erase the map' }).click()
    await expect(page.getByText('There is no map yet.')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    robot?.close()
    await closeTestServer(page, app)
    worker.close()
    delete process.env.ROBOS_VISION_URL
    delete process.env.VISION_SECRET
    rmSync(dir, { recursive: true, force: true })
  }
})
