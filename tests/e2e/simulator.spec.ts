import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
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
  await page.goto('/')
  await page.getByLabel('Username').fill('Operator')
  await page.getByLabel('Password').fill(randomUUID())
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Create administrator').click()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await expect
    .poll(() => page.getByAltText('Front camera').evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(1280)
  await button('Start recording').click()
  await expect(button('Stop recording')).toBeVisible()
  await button('Start pilot').click()
  await expect(button('Release control')).toBeVisible()
  const wheel = page.getByTestId('left')
  await page.keyboard.down('w')
  await expect(wheel).toHaveText('0.30 m/s')
  await page.keyboard.up('w')
  await expect(wheel).toHaveText('0.00 m/s')
  await button('Right').hover()
  await page.mouse.down()
  await expect(wheel).toHaveText('0.30 m/s')
  await page.mouse.up()
  await expect(wheel).toHaveText('0.00 m/s')
  await expect(page.getByTestId('padReady')).toHaveText('Ready to steer')
  await page.evaluate(() => {
    const pad = navigator.getGamepads()[0]!
    Object.assign(pad.axes, { 1: -1 })
    Object.assign(pad.buttons[4], { pressed: true })
  })
  await expect(wheel).not.toHaveText('0.00 m/s')
  await page.evaluate(() => {
    Object.assign(navigator.getGamepads()[0]!, { connected: false })
    window.dispatchEvent(new Event('gamepaddisconnected'))
  })
  await expect(wheel).toHaveText('0.00 m/s')
  await expect(page.getByTestId('padReady')).toHaveCount(0)
  await page.keyboard.down('ArrowUp')
  await expect(wheel).not.toHaveText('0.00 m/s')
  // Losing focus stops the wheels but keeps control.
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect(wheel).toHaveText('0.00 m/s')
  await page.keyboard.up('ArrowUp')
  await expect(button('Release control')).toBeVisible()
  await page.keyboard.down('ArrowUp')
  await expect(wheel).not.toHaveText('0.00 m/s')
  await page.keyboard.up('ArrowUp')
  await expect(wheel).toHaveText('0.00 m/s')
  await button('Emergency stop').click()
  await expect(button('Reset emergency stop')).toBeVisible()
  await expect(button('Take control')).toBeDisabled()
  await page.reload()
  await button('Reset emergency stop').click()
  await expect(button('Take control')).toBeEnabled()
  await button('Stop recording').click()
  await expect(button('Start recording')).toBeVisible()
  await page.locator('nav a[href="/recordings"]').click()
  await expect(page.locator('video')).toBeVisible()
  await expect
    .poll(() => page.locator('video').evaluate((v: HTMLVideoElement) => v.duration))
    .toBeGreaterThan(0)
  for (const name of [
    'hardware',
    'sensors',
    'camera',
    'assistant',
    'automations',
    'power',
    'lighting',
    'audio',
    'display',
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
  await expect(button('Kontrolü bırak')).toBeVisible()
  await page.keyboard.down('s')
  await expect(wheel).not.toHaveText('0.00 m/s')
  const context = page.context()
  const endpoint = new URL('/api/v1/robots', page.url()).href
  await page.close()
  await expect
    .poll(async () => (await context.request.get(endpoint)).json())
    .toMatchObject({ owner: null, speed: 0, recording: expect.any(Number) })
  const reopened = await context.newPage()
  await reopened.goto('/')
  await reopened.getByRole('button', { name: 'Kaydı durdur' }).click()
  await expect(reopened.getByRole('button', { name: 'Kaydı başlat' })).toBeVisible()
  expect(errors).toEqual([])
})
