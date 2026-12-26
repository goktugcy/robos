import '../setup'
import { test, expect } from '@playwright/test'
import { createServer } from '@robos/api'
import { closeTestServer } from './closeTestServer'
import { pair } from './pair'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

test('controller badge, local notices and the live diagram work before taking control', async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), 'robos-pad-'))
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
    await page.addInitScript(() => {
      // Every vibration the page plays, as [effect, parameters].
      const rumbles: unknown[][] = []
      Object.assign(window, { rumbles })
      const pad = {
        id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',
        mapping: 'standard',
        vibrationActuator: {
          effects: ['dual-rumble', 'trigger-rumble'],
          playEffect: (effect: string, params: unknown) => {
            rumbles.push([effect, params])
            return Promise.resolve('complete')
          },
        },
        index: 1,
        connected: false,
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 19 }, () => ({ value: 0, pressed: false })),
      }
      Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [null, pad] })
    })
    type Rumble = [string, { duration: number; strongMagnitude: number; weakMagnitude: number }]
    const rumbles = () =>
      page.evaluate(() => (window as unknown as { rumbles: Rumble[] }).rumbles.map((r) => r))
    // Sets the given buttons' values and axes; the rest of the controller stays as it is.
    const press = (buttons: Record<number, number>, axes: Record<number, number> = {}) =>
      page.evaluate(
        ([buttons, axes]) => {
          const pad = navigator.getGamepads()[1]!
          for (const [i, value] of Object.entries(buttons))
            Object.assign(pad.buttons[Number(i)], { value, pressed: value > 0.5 })
          Object.assign(pad.axes, axes)
        },
        [buttons, axes],
      )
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
    await page.getByLabel('Username').fill('Lab')
    await page.getByLabel('Password').fill(randomUUID())
    await page.getByRole('button', { name: 'Create administrator' }).click()
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
    robot = await pair(page)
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
      Object.assign(pad.buttons[2], { touched: true })
      for (const index of [0, 3, 4, 6, 7, 11, 14, 18])
        Object.assign(pad.buttons[index], {
          pressed: true,
          value: index === 6 ? 0.35 : index === 7 ? 0.9 : 1,
        })
    })
    await expect(popup.locator('.padPressed').first()).toContainText(
      '× + △ + L1 + L2 + R2 + R3 + ← + B18',
    )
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
    const monitor = page.getByRole('region', { name: /^(Gamepad|Oyun kumandası)$/ })
    await expect(monitor).toContainText('DualSense Wireless Controller')
    await expect(monitor.locator('.padPressed').first()).toContainText('B18')
    await expect(monitor.locator('.padPressed').last()).toContainText('□')
    await expect(monitor.locator('.padSpecs dd')).toHaveText([
      '#1',
      '19',
      '4',
      'Standard',
      'Dual rumble · Trigger rumble',
    ])
    await expect(monitor.locator('.padDuration b')).toHaveText(/^\d{2}:\d{2}:\d{2}$/)
    // Every button has a function to choose, gas and reverse too.
    const assigned = monitor.locator('.padAssign select')
    await expect(assigned).toHaveCount(19)
    for (const [i, name] of ['horn', 'stop', 'photo', 'record', 'precision', 'lights'].entries())
      await expect(assigned.nth(i)).toHaveValue(name)
    await expect(assigned.nth(6)).toHaveValue('reverse')
    await expect(assigned.nth(7)).toHaveValue('gas')
    await expect(monitor.getByLabel('Vibrate on impacts')).toBeChecked()
    await monitor.getByRole('button', { name: 'Test vibration' }).click()
    await expect.poll(async () => (await rumbles()).length).toBe(1)
    const [effect, trial] = (await rumbles())[0]
    expect(effect).toBe('dual-rumble')
    expect(trial.duration).toBe(336)
    expect(trial.strongMagnitude).toBeCloseTo(0.8)
    expect(trial.weakMagnitude).toBeCloseTo(0.86)
    await monitor.getByLabel('Invert steering').check()
    await expect(monitor.getByRole('slider')).toHaveCount(2)
    await monitor.getByText('Technical details').click()
    await expect(monitor.locator('.padIdentifiers dd')).toHaveText([
      '054C',
      '0CE6',
      'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',
    ])
    await monitor.getByText('Live button values').click()
    await expect(monitor.locator('.padMatrix dd')).toHaveCount(19)
    await expect(monitor.locator('.padMatrix dd').nth(6)).toHaveText('35%')
    await expect(monitor.locator('.padMatrix .touched')).toContainText('B2')
    await expect(monitor.locator('.padMatrix .pressed')).toHaveCount(8)
    await monitor.screenshot({ path: test.info().outputPath('card-expanded.png') })
    await monitor.getByText('Live button values').click()
    await monitor.getByText('Technical details').click()
    for (const width of [1440, 1024, 768, 375, 320]) {
      await fit(width)
      await monitor.screenshot({ path: test.info().outputPath('card-' + width + '.png') })
    }
    await fit(1440)
    await expect(page.getByRole('button', { name: 'Start driving' })).toBeVisible()
    await expect(page.getByTestId('left')).toHaveText('0%')
    await page.screenshot({ path: test.info().outputPath('pilot-1440.png'), fullPage: true })
    await page.evaluate(() => {
      const pad = navigator.getGamepads()[1]!
      for (const button of pad.buttons)
        Object.assign(button, { pressed: false, value: 0, touched: false })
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
    await expect(monitor.locator('.padSpecs')).toHaveCount(0)
    await expect(monitor).not.toContainText('DualSense')
    await expect(chip).toHaveAccessibleName('No controller detected')
    await connect(true)
    await expect(monitor.locator('.padDrawing')).toHaveCount(1)
    await expect(page.getByTestId('padReady')).toHaveCount(0)
    // Triggers held when control starts must be let go before they drive.
    const left = page.getByTestId('left'),
      right = page.getByTestId('right')
    await page.getByRole('button', { name: 'Start driving' }).click()
    await expect(page.getByTestId('padReady')).toHaveText('Release the triggers and the left stick')
    await page.waitForTimeout(200)
    await expect(left).toHaveText('0%')
    await page.evaluate(() => {
      for (const b of navigator.getGamepads()[1]!.buttons) Object.assign(b, { pressed: false, value: 0 })
    })
    await expect(page.getByTestId('padReady')).toHaveText('Ready to drive')
    // R2 alone drives straight ahead, as fast as it is pressed: about half of half speed.
    await press({ 7: 0.52 })
    await expect(left).toHaveText('26%')
    await expect(right).toHaveText('26%')
    await press({ 7: 1 })
    await expect(left).toHaveText('38%')
    // Stopping for an obstacle vibrates the controller: 38 of the 60 % top power.
    robot.readings.distance = 15
    await expect.poll(async () => (await rumbles()).length).toBe(2)
    const [, wall] = (await rumbles())[1]
    expect(wall.strongMagnitude).toBeCloseTo(0.83)
    expect(wall.duration).toBe(346)
    await expect(left).toHaveText('0%')
    // L2 backs away.
    await press({ 7: 0, 6: 1 })
    await expect(left).toHaveText('-38%')
    await expect(right).toHaveText('-38%')
    await press({ 6: 0 })
    await expect(left).toHaveText('0%')
    // The stick alone turns on the spot, here inverted; with throttle it steers in an arc.
    await press({}, { 0: 1 })
    await expect(left).toHaveText('-25%')
    await expect(right).toHaveText('25%')
    await press({ 6: 1 }, { 0: 1 })
    await expect(left).toHaveText('-38%')
    await expect(right).toHaveText('-17%')
    await press({ 6: 0 }, { 0: 0 })
    await expect(left).toHaveText('0%')
    await monitor.getByLabel('Vibrate on impacts').uncheck()
    // A press works once however long it is held: L1 for precision, up for the speed, R1 for the
    // lights and the circle to stop, after which the trigger has to be let go.
    robot.readings.distance = 120
    const precision = page.getByLabel('Precision mode', { exact: true })
    const notice = page.locator('.toast.done')
    // Driving says nothing.
    await expect(notice).toHaveCount(0)
    await press({ 4: 1 })
    await expect(precision).toBeChecked()
    await expect(notice).toHaveText('Precision mode: Enabled')
    await page.waitForTimeout(150)
    await expect(precision).toBeChecked()
    await press({ 4: 0 })
    await page.waitForTimeout(80)
    await press({ 4: 1 })
    await expect(precision).not.toBeChecked()
    await press({ 4: 0, 12: 1 })
    await expect(page.getByRole('slider', { name: 'Speed' })).toHaveValue('60')
    await expect(notice).toHaveText('Speed: 60%')
    const lights = async () =>
      (await (await page.request.get(origin + '/api/v1/robots')).json()).lights as string
    const colour = await lights()
    await press({ 12: 0, 5: 1 })
    await expect.poll(lights).toBe('#000000')
    await expect(notice).toHaveText('CyberPi LEDs: Disabled')
    for (const width of [1440, 375]) {
      await fit(width)
      await page.screenshot({ path: test.info().outputPath('notice-' + width + '.png') })
    }
    await fit(1440)
    await press({ 5: 0 })
    await page.waitForTimeout(80)
    await press({ 5: 1 })
    await expect.poll(lights).toBe(colour)
    await expect(notice).toHaveText('CyberPi LEDs: Enabled')
    // Also over a camera picture that fills the screen.
    await page.locator('h1').click()
    await page.evaluate(() => document.querySelector('.feed')!.requestFullscreen())
    await press({ 5: 0, 12: 1 })
    await expect(notice).toHaveText('Speed: 70%')
    expect(await notice.evaluate((e) => e.matches(':popover-open'))).toBe(true)
    await page.screenshot({ path: test.info().outputPath('notice-full.png') })
    await press({ 12: 0, 13: 1 })
    await expect(notice).toHaveText('Speed: 60%')
    await press({ 13: 0 })
    await page.evaluate(() => document.exitFullscreen())
    // Without a camera there is no photo, and nothing claims so.
    await press({ 5: 0, 2: 1 })
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(notice).toHaveCount(0)
    await press({ 2: 0 })
    await press({ 5: 0, 7: 1 })
    await expect(left).not.toHaveText('0%')
    await press({ 1: 1 })
    await expect(left).toHaveText('0%')
    await expect(notice).toHaveText('Wheels stopped')
    await press({ 1: 0 })
    await page.waitForTimeout(200)
    await expect(left).toHaveText('0%')
    await press({ 7: 0 })
    // Gas on the cross takes it off R2, which then does nothing.
    await assigned.nth(0).selectOption('gas')
    await expect(assigned.nth(7)).toHaveValue('none')
    await press({ 7: 1 })
    await page.waitForTimeout(150)
    await expect(left).toHaveText('0%')
    await press({ 7: 0, 0: 1 })
    await expect(left).not.toHaveText('0%')
    await press({ 0: 0 })
    await expect(left).toHaveText('0%')
    await assigned.nth(0).selectOption('none')
    await expect(monitor).toContainText('No button is assigned to: Gas (forward)')
    await monitor.getByRole('button', { name: 'Defaults' }).click()
    await expect(assigned.nth(7)).toHaveValue('gas')
    await assigned.nth(2).selectOption('emergency')
    await page.getByRole('button', { name: 'End driving' }).click()
    await page.evaluate(() => {
      localStorage.lang = 'tr'
    })
    await page.reload()
    await expect(chip).toHaveAccessibleName('Kumanda algılanmadı')
    await connect(true)
    await expect(toast).toContainText('Kumanda bağlandı')
    await expect(chip).toHaveAccessibleName(/DualSense Wireless Controller · Bağlı/)
    await fit(375)
    await expect(monitor.getByLabel('Çarpmalarda titret')).not.toBeChecked()
    await expect(monitor.getByLabel('Yönü ters çevir')).toBeChecked()
    await expect(assigned.nth(2)).toHaveValue('emergency')
    await monitor.getByText('Teknik ayrıntılar').click()
    await monitor.getByText('Canlı tuş değerleri').click()
    await expect(monitor.getByText('Cihaz bilgileri')).toBeVisible()
    await fit(320)
    await fit(375)
    await page.setViewportSize({ width: 375, height: 2900 })
    await page.evaluate(() => window.scrollTo(0, 0))
    await monitor.screenshot({ path: test.info().outputPath('card-tr.png') })
    await connect(false)
    await page.evaluate(() => {
      Object.assign(navigator.getGamepads()[1]!, {
        id: 'Arcade',
        mapping: '',
        vibrationActuator: null,
        axes: [0, 0],
        buttons: [{ value: 0, pressed: false }],
      })
    })
    await connect(true)
    await expect(monitor.locator('.padSpecs dd')).toHaveText([
      '#1',
      '1',
      '2',
      'Standart dışı',
      'Bildirilmedi',
    ])
    await expect(monitor).toContainText('R2 ve L2 tanınmayabilir')
    await expect(monitor.getByRole('button', { name: 'Titreşimi dene' })).toBeDisabled()
    await expect(monitor.locator('.padIdentifiers')).not.toContainText('054C')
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
    robot?.close()
    await closeTestServer(page, app)
    rmSync(dir, { recursive: true, force: true })
  }
})
