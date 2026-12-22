import '../setup'
import { test, expect } from '@playwright/test'
import { createServer } from '@robos/api'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

test('controller badge, local notices and the live diagram work before taking control', async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), 'robos-pad-'))
  const app = await createServer({ data: dir, quiet: true })
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  try {
    await page.addInitScript(() => {
      const pad = {
        id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',
        mapping: 'standard',
        index: 1,
        connected: false,
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 19 }, () => ({ value: 0, pressed: false })),
      }
      Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [null, pad] })
    })
    const connect = async (connected: boolean) =>
      page.evaluate((connected) => {
        Object.assign(navigator.getGamepads()[1]!, { connected })
        window.dispatchEvent(new Event(connected ? 'gamepadconnected' : 'gamepaddisconnected'))
      }, connected)
    const fit = async (width: number) => {
      await page.setViewportSize({ width, height: 900 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      const rect = await page.locator('header .estop').boundingBox()
      expect(rect!.x + rect!.width).toBeLessThanOrEqual(width)
    }
    const missing = await page.request.get(origin + '/assets/removed-build.js')
    expect(missing.status()).toBe(404)
    await page.goto(origin)
    await page.getByLabel('Username').fill('Simulator')
    await page.getByLabel('Password').fill(randomUUID())
    await page.getByRole('button', { name: 'Create administrator' }).click()
    const chip = page.locator('header .padBadge')
    const popup = page.locator('.padPopover')
    const toast = page.locator('.padToast')
    await expect(chip).toHaveAccessibleName('No controller detected')
    await chip.click()
    await expect(popup).toContainText('press a button')
    for (const width of [1440, 1024, 768, 375, 320]) await fit(width)
    await fit(1440)
    await connect(true)
    await expect(chip).toHaveText('DualSense Wireless Controller')
    await expect(toast).toContainText('Controller connected')
    await expect(toast).toContainText('DualSense Wireless Controller')
    await expect(popup.getByRole('img')).toBeVisible()
    await page.evaluate(() => {
      const pad = navigator.getGamepads()[1]!
      Object.assign(pad.axes, { 0: 0.75, 1: -0.25, 2: -0.8, 3: 0.4 })
      for (const index of [0, 3, 4, 6, 7, 11, 14, 18])
        Object.assign(pad.buttons[index], {
          pressed: true,
          value: index === 6 ? 0.35 : index === 7 ? 0.9 : 1,
        })
    })
    await expect(popup.locator('.padPressed')).toContainText('× + △ + L1 + L2 + R2 + R3 + ← + B18')
    await expect(popup.locator('[data-pad-button="0"]')).toHaveAttribute('data-down', 'true')
    await expect(popup.locator('[data-pad-button="10"]')).toHaveAttribute('transform', 'translate(9 -3)')
    await expect(popup.locator('[data-pad-button="11"]')).not.toHaveAttribute(
      'transform',
      'translate(0 0)',
    )
    await expect(popup.locator('.padTriggers b')).toHaveText(['35%', '90%'])
    await expect(popup.locator('.padAxes b')).toHaveText(['0.75', '-0.25', '-0.80', '0.40'])
    for (const width of [1440, 1024, 768, 375, 320]) {
      await fit(width)
      await page.screenshot({ path: test.info().outputPath('pad-' + width + '.png') })
    }
    await page.keyboard.press('Escape')
    await expect(popup).toBeHidden()
    await fit(1440)
    await page.getByRole('button', { name: 'Notifications' }).click()
    await expect(page.locator('.notices')).toContainText('Controller connected')
    await page.keyboard.press('Escape')
    await page.locator('nav a[href="/pilot"]').click()
    const monitor = page.locator('.padPilot')
    await expect(monitor).toContainText('DualSense Wireless Controller')
    await expect(monitor.locator('.padPressed')).toContainText('B18')
    await expect(page.getByRole('button', { name: 'Take control' })).toBeVisible()
    await expect(page.getByTestId('left')).toHaveText('0.00 m/s')
    await page.screenshot({ path: test.info().outputPath('pilot-1440.png'), fullPage: true })
    await page.evaluate(() => {
      const pad = navigator.getGamepads()[1]!
      for (const button of pad.buttons) Object.assign(button, { pressed: false, value: 0 })
      Object.assign(pad.axes, { 0: 0, 1: 0, 2: 0, 3: 0 })
    })
    await expect(monitor.locator('[data-down="true"]')).toHaveCount(0)
    await expect(monitor.locator('.padPressed strong')).toHaveText('—')
    await page.evaluate(() => {
      for (const b of navigator.getGamepads()[1]!.buttons) Object.assign(b, { pressed: true, value: 1 })
    })
    await expect(monitor.locator('[data-down="true"]')).toHaveCount(18)
    await expect(monitor.locator('.padPressed strong')).toContainText('B17 + B18')
    await connect(false)
    await expect(toast).toContainText('Controller disconnected')
    await expect(monitor.getByRole('img')).toHaveCount(0)
    await expect(chip).toHaveAccessibleName('No controller detected')
    await connect(true)
    await expect(monitor.locator('.padDrawing')).toHaveCount(1)
    await expect(page.getByTestId('padReady')).toHaveCount(0)
    await page.evaluate(() => {
      localStorage.lang = 'tr'
    })
    await page.reload()
    await expect(chip).toHaveAccessibleName('Kumanda algılanmadı')
    await connect(true)
    await expect(toast).toContainText('Kumanda bağlandı')
    await expect(chip).toHaveAccessibleName(/DualSense Wireless Controller · Bağlı/)
    await fit(375)
    await page.screenshot({ path: test.info().outputPath('pilot-tr-375.png'), fullPage: true })
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'getGamepads', {
        value: () => {
          throw new DOMException('Blocked', 'SecurityError')
        },
      })
    })
    await expect(monitor).toContainText('erişimi engelledi')
    await expect(chip).toHaveAccessibleName('Kumanda algılanmadı')
    expect(errors).toEqual([])
  } finally {
    await page.close()
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
