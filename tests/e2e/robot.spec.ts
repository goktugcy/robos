import '../setup'
import { test, expect } from '@playwright/test'
import { createServer } from '@robos/api'
import { closeTestServer } from './closeTestServer'
import { spawn, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'

test('administrator creates the robot program, the robot pairs and drives from Pilot', async ({
  page,
}) => {
  const root = mkdtempSync(join(tmpdir(), 'robos-robot-'))
  // The server installs a copy of the robot program one version ahead over the link.
  const current = readFileSync(resolve('firmware/cyberpi/robot.py'), 'utf8')
  const newer = Number(/^VERSION = "(\d+)"$/m.exec(current)![1]) + 1
  const program = join(root, 'robot-next.py')
  writeFileSync(program, current.replace(/^VERSION = "\d+"$/m, 'VERSION = "' + newer + '"'))
  const app = await createServer({
    quiet: true,
    data: root,
    robot: { host: '127.0.0.1', port: 0 },
    program,
  })
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const secret = 'wifi-' + randomUUID()
  const sent: string[] = []
  page.on('request', (r) => sent.push(r.url() + ' ' + (r.postData() || '')))
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  let robot: ChildProcess | undefined
  try {
    await page.goto(origin)
    await page.getByLabel('Username').fill('Lab')
    await page.getByLabel('Password').fill(randomUUID())
    await page.getByRole('button', { name: 'Create administrator' }).click()
    await page.locator('nav a[href="/hardware"]').click()
    const card = page.locator('.robotLink')
    await expect(card.getByRole('heading', { name: 'mBot2 remote driving' })).toBeVisible()
    await expect(card.getByText('Not paired')).toBeVisible()
    await card.getByLabel('Wi-Fi name').fill('Lab ağı')
    await card.getByLabel('Wi-Fi password').fill(secret)
    await card.getByLabel('Server address').fill('127.0.0.1')
    await card.getByRole('button', { name: 'Create robot program' }).click()
    await expect(card.getByText('Waiting for the robot')).toBeVisible()
    const file = page.waitForEvent('download')
    await card.getByRole('button', { name: 'robot.py' }).click()
    const download = await file
    expect(download.suggestedFilename()).toBe('robot.py')
    const program = readFileSync(await download.path(), 'utf8')
    expect(program).toContain('WIFI_SSID = "Lab ağı"')
    expect(program).toContain('WIFI_PASSWORD = "' + secret + '"')
    expect(program).toContain('SERVER_HOST = "127.0.0.1"')
    expect(program).toMatch(/^INVITE_ID = "[0-9a-f-]{36}"$/m)
    // The Wi-Fi password exists only in the browser and in the file.
    expect(sent.filter((line) => line.includes(secret))).toEqual([])

    // The generated file itself, on CPython with fake hardware.
    let events: unknown[][] = []
    const start = (file: string) => {
      robot = spawn('python3', ['test_robot.py', 'interop', file, join(root, 'robot-key')], {
        cwd: resolve('firmware/cyberpi'),
        stdio: ['ignore', 'pipe', 'inherit'],
      })
      const own: unknown[][] = (events = [])
      createInterface({ input: robot.stdout! }).on('line', (l) => own.push(JSON.parse(l)))
    }
    start(await download.path())
    await expect(card.getByText('Online', { exact: true })).toBeVisible()
    await expect(card.getByText(/^robot\d+-test$/)).toBeVisible()
    await expect(card.getByText('127.0.0.1', { exact: true })).toBeVisible()
    await expect(card.getByRole('button', { name: 'Copy program' })).toHaveCount(0)

    // The saved lights reach the robot when it connects, and again when they change.
    await expect.poll(() => events.some((e) => e.join() === 'led,0,186,255')).toBe(true)
    await page.locator('nav a[href="/lighting"]').click()
    const lights = page.getByRole('group', { name: 'mBot2 lights' })
    await lights.getByLabel('Distance sensor eyes').fill('40')
    await lights.getByRole('radio', { name: 'Green' }).click()
    await lights.getByRole('button', { name: 'Save' }).click()
    await expect
      .poll(() => events.some((e) => e[0] === 'eyes' && e[1] === 40 && e[2] === 'all'))
      .toBe(true)
    // The fill light under the robot, which pauses the line readings while it is on.
    await expect.poll(() => events.some((e) => e.join() === 'line,green')).toBe(true)
    await expect(lights.getByRole('radio', { name: 'Green' })).toHaveAttribute('aria-checked', 'true')
    // The CyberPi's own LEDs take the colour chosen above them.
    const leds = page
      .locator('fieldset')
      .filter({ has: page.getByRole('heading', { name: 'CyberPi LEDs' }) })
    await leds.getByLabel(/^Color/).fill('#ff8800')
    await leds.getByRole('button', { name: 'Save' }).click()
    await expect.poll(() => events.some((e) => e.join() === 'led,255,136,0')).toBe(true)
    await page.screenshot({ path: test.info().outputPath('robot-lights.png'), fullPage: true })

    // The CyberPi screen shows the status first, then the chosen text.
    await expect.poll(() => events.some((e) => e.join() === 'screen,RobOS online')).toBe(true)
    await page.locator('nav a[href="/display"]').click()
    await page
      .getByRole('radiogroup', { name: 'The screen shows' })
      .getByRole('radio', { name: 'Text' })
      .click()
    await page.getByLabel('Screen text').fill('Merhaba dünya')
    await page.getByRole('button', { name: 'Save' }).click()
    await expect.poll(() => events.some((e) => e.join() === 'screen,Merhaba dunya')).toBe(true)
    const shows = page.getByRole('radiogroup', { name: 'The screen shows' })
    await expect(shows.getByRole('radio', { name: 'Text' })).toHaveAttribute('aria-checked', 'true')
    await expect(shows.getByRole('radio', { name: 'Connection and battery' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
    await page.screenshot({ path: test.info().outputPath('robot-screen.png'), fullPage: true })

    // The CyberPi's speaker plays the chosen sound and a beep.
    await page.locator('nav a[href="/audio"]').click()
    const speaker = page.getByRole('group', { name: 'mBot2 speaker' })
    await speaker.getByLabel('Sound').selectOption('wow')
    await speaker.getByRole('button', { name: 'Play on mBot2' }).click()
    await expect.poll(() => events.some((e) => e.join() === 'play,wow')).toBe(true)
    await speaker.getByRole('button', { name: 'Beep on mBot2' }).click()
    await expect.poll(() => events.some((e) => e.join() === 'tone,880,0.2')).toBe(true)
    await page.screenshot({ path: test.info().outputPath('robot-speaker.png'), fullPage: true })

    await page.goto(origin + '/sensors')
    const live = page.locator('.liveSensors')
    await expect(live.getByRole('heading', { name: 'Sensors · mBot2' })).toBeVisible()
    await expect(live.getByText('mBot2 · Online')).toBeVisible()
    await expect(live.getByText('76%')).toBeVisible()

    await page.locator('nav a[href="/pilot"]').click()
    const target = page.locator('.targetSwitch')
    await expect(target.getByRole('button', { name: 'Simulation' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await target.getByRole('button', { name: 'mBot2' }).click()
    await expect(target.getByText(/Real motors/)).toBeVisible()
    await expect(page.locator('.sim.realTarget')).toHaveText('mBot2')
    await page.getByRole('button', { name: 'Take control' }).click()
    await expect(page.getByText('You', { exact: true })).toBeVisible()
    await page.keyboard.down('w')
    // Pilot's default half speed: halfway from the 15 % floor to the 60 % cap.
    await expect
      .poll(() => events.some((e) => e[0] === 'power' && e[1] === 38 && e[2] === -38))
      .toBe(true)
    const moving = events.length
    await page.keyboard.up('w')
    await expect.poll(() => events.slice(moving).some((e) => e[0] === 'stop')).toBe(true)
    await page.screenshot({ path: test.info().outputPath('robot-pilot.png'), fullPage: true })
    await target.getByRole('button', { name: 'Simulation' }).click()
    await expect(page.locator('.sim.realTarget')).toHaveCount(0)

    await page.locator('nav a[href="/hardware"]').click()
    // A new program version keeps the pairing: the same identity and no invitation.
    await card.getByRole('button', { name: 'Update robot program' }).click()
    await card.getByLabel('Wi-Fi name').fill('Lab ağı')
    await card.getByLabel('Wi-Fi password').fill(secret)
    await card.getByLabel('Server address').fill('127.0.0.1')
    await card.getByRole('button', { name: 'Update robot program' }).click()
    const next = page.waitForEvent('download')
    await card.getByRole('button', { name: 'robot.py' }).click()
    const updated = await (await next).path()
    const text = readFileSync(updated, 'utf8')
    expect(text).toContain('INVITE = ""')
    expect(text).toContain(program.match(/^INVITE_ID = .*$/m)![0])
    expect(sent.filter((line) => line.includes(secret))).toEqual([])
    robot!.kill()
    await expect(card.getByText('Offline', { exact: true })).toBeVisible()
    await expect(card.getByText(/ reports · /)).toBeVisible()
    await expect(card.getByText('127.0.0.1 · last known')).toBeVisible()
    start(updated)
    await expect(card.getByText('Online', { exact: true })).toBeVisible()
    // Later versions install over Wi-Fi: the robot restarts into the server's program.
    await expect(card.getByText(/choose Install over Wi-Fi$/)).toBeVisible()
    page.once('dialog', (d) => void d.accept())
    await card.getByRole('button', { name: 'Install over Wi-Fi' }).click()
    await expect(card.getByText('v' + newer + ' · Installed')).toBeVisible()
    await expect(card.getByText('Online', { exact: true })).toBeVisible()
    await expect(card.getByText('robot' + newer + '-test')).toBeVisible()
    await expect(card.getByRole('button', { name: 'Install over Wi-Fi' })).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath('robot-update.png'), fullPage: true })
    page.once('dialog', (d) => void d.accept())
    await card.getByRole('button', { name: 'Unpair robot' }).click()
    await expect(card.getByText('Not paired')).toBeVisible()
    await expect.poll(() => events.some((e) => e[0] === 'refused')).toBe(true)
    for (const width of [1024, 375]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
    await page.evaluate(() => {
      localStorage.lang = 'tr'
    })
    await page.reload()
    await expect(card.getByRole('heading', { name: 'mBot2 uzaktan sürüş' })).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    robot?.kill()
    await closeTestServer(page, app)
    rmSync(root, { recursive: true, force: true })
  }
})
