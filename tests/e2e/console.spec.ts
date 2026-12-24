import '../setup'
import { expect, test } from '@playwright/test'
import { createServer } from '@robos/api'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TestCamera } from '../camera'
import type { TestRobot } from '../robot'
import { closeTestServer } from './closeTestServer'
import { pair } from './pair'

let app: Awaited<ReturnType<typeof createServer>>
let origin: string, data: string
let robot: TestRobot | undefined
test.beforeEach(async () => {
  data = mkdtempSync(join(tmpdir(), 'robos-console-'))
  app = await createServer({
    data,
    quiet: true,
    camera: new TestCamera(),
    robot: { host: '127.0.0.1', port: 0 },
  })
  origin = await app.listen({ host: '127.0.0.1', port: 0 })
})
test.afterEach(async ({ page }) => {
  robot?.close()
  await closeTestServer(page, app)
  rmSync(data, { recursive: true, force: true })
})
test('local setup, exclusive pilot, input loss, camera, recording and translation', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    const fake = {
      connected: true,
      id: 'Test controller',
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 8 }, () => ({ pressed: false, value: 0 })),
    }
    Object.defineProperty(navigator, 'getGamepads', { value: () => [fake] })
  })
  await page.goto(origin)
  await page.getByLabel('Username').fill('Operator')
  await page.getByLabel('Password').fill(randomUUID())
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Create administrator').click()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  robot = await pair(page)
  await expect(page.locator('.banner')).toHaveCount(0)
  await expect
    .poll(() => page.getByAltText('Front camera').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(1280)
  await button('Start recording').click()
  await expect(button('Stop recording')).toBeVisible()
  // Driving starts on the page that is open and goes on while the page changes.
  await button('Start driving').click()
  await expect(button('End driving')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  const wheel = page.getByTestId('left')
  const dock = page.getByRole('region', { name: 'Drive controls' })
  await page.keyboard.down('w')
  await expect(wheel).toHaveText('38%')
  await page.locator('nav a[href="/sensors"]').click()
  await expect(page.getByRole('heading', { name: 'Sensors', exact: true })).toBeVisible()
  await expect(wheel).toHaveText('38%')
  await page.keyboard.up('w')
  await expect(wheel).toHaveText('0%')
  await dock.getByRole('button', { name: 'Right' }).hover()
  await page.mouse.down()
  await expect(wheel).toHaveText('38%')
  await page.mouse.up()
  await expect(wheel).toHaveText('0%')
  // Typing never drives, and Escape stops even from a field.
  await page.locator('nav a[href="/settings"]').click()
  await page.getByLabel('Username').fill('')
  await page.keyboard.down('w')
  await page.waitForTimeout(200)
  await expect(wheel).toHaveText('0%')
  await page.keyboard.up('w')
  await expect(page.getByLabel('Username')).toHaveValue('w')
  // The folded dock leaves the keyboard in charge, and the choice survives a page change.
  await button('Show or hide the drive controls').click()
  await expect(dock.getByRole('button', { name: 'Right' })).toHaveCount(0)
  await page.locator('nav a[href="/pilot"]').click()
  await expect(dock.locator('.dockHead')).toHaveCount(0)
  await expect(button('End driving')).toBeVisible()
  await button('Right').hover()
  await page.mouse.down()
  await expect(wheel).toHaveText('38%')
  await page.mouse.up()
  await expect(wheel).toHaveText('0%')
  await expect(page.getByTestId('padReady')).toHaveText('Ready to drive')
  // R2 drives without a held enable button.
  await page.evaluate(() => {
    Object.assign(navigator.getGamepads()[0]!.buttons[7], { pressed: true, value: 1 })
  })
  await expect(wheel).not.toHaveText('0%')
  await page.evaluate(() => {
    Object.assign(navigator.getGamepads()[0]!, { connected: false })
    window.dispatchEvent(new Event('gamepaddisconnected'))
  })
  await expect(wheel).toHaveText('0%')
  await expect(page.getByTestId('padReady')).toHaveCount(0)
  await page.keyboard.down('ArrowUp')
  await expect(wheel).not.toHaveText('0%')
  // Losing focus stops the wheels but keeps control.
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect(wheel).toHaveText('0%')
  await page.keyboard.up('ArrowUp')
  await expect(button('End driving')).toBeVisible()
  await page.keyboard.down('ArrowUp')
  await expect(wheel).not.toHaveText('0%')
  await page.keyboard.up('ArrowUp')
  await expect(wheel).toHaveText('0%')
  await button('Emergency stop').click()
  await expect(button('Reset emergency stop')).toBeVisible()
  await expect(button('Start driving')).toBeDisabled()
  await page.reload()
  await button('Reset emergency stop').click()
  await expect(button('Start driving')).toBeEnabled()
  await button('Stop recording').click()
  await expect(button('Start recording')).toBeVisible()
  await page.goto(origin + '/recordings')
  await expect(page).toHaveURL(/\/camera$/)
  await expect(page.locator('video')).toBeVisible()
  await expect
    .poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.duration))
    .toBeGreaterThan(0)
  for (const name of [
    'hardware',
    'sensors',
    'devices',
    'assistant',
    'automations',
    'power',
    'outputs',
    'diagnostics',
    'settings',
  ]) {
    await page.locator('nav a[href="/' + name + '"]').click()
    await expect(page.locator('article .panel,article .feed').first()).toBeVisible()
  }
  await button('Türkçe').click()
  await expect(page.getByRole('heading', { name: 'Ayarlar' })).toBeVisible()
  await page.locator('nav a[href="/"]').click()
  for (const [width, height] of [
    [375, 812],
    [812, 375],
    [1024, 768],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await expect(page.getByRole('heading', { name: 'Genel bakış' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  }
  await button('Kaydı başlat').click()
  await expect(button('Kaydı durdur')).toBeVisible()
  await button('Sürüşü başlat').click()
  await expect(button('Sürüşü bitir')).toBeVisible()
  await page.keyboard.down('s')
  await expect(wheel).not.toHaveText('0%')
  const context = page.context()
  const endpoint = new URL('/api/v1/robots', page.url()).href
  await page.close()
  await expect
    .poll(async () => (await context.request.get(endpoint)).json())
    .toMatchObject({ owner: null, speed: 0, recording: expect.any(Number) })
  const reopened = await context.newPage()
  await reopened.goto(origin)
  await reopened.getByRole('button', { name: 'Kaydı durdur' }).click()
  await expect(reopened.getByRole('button', { name: 'Kaydı başlat' })).toBeVisible()
  expect(errors).toEqual([])
})
