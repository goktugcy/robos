import '../setup'
import { test, expect } from '@playwright/test'
import { createServer } from '@robos/api'
import { closeTestServer } from './closeTestServer'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'

test('admin pairs a synthetic camera and controller, monitors both and revokes them', async ({
  page,
}) => {
  const root = mkdtempSync(join(tmpdir(), 'robos-pair-ui-'))
  const app = await createServer({ quiet: true, data: root })
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const children: ChildProcess[] = []
  const errors: string[] = []
  const env = { ...process.env }
  delete env.FORCE_COLOR
  page.on('pageerror', (e) => errors.push(e.message))
  try {
    await page.goto(origin)
    await page.getByLabel('Username').fill('Lab')
    await page.getByLabel('Password').fill(randomUUID())
    await page.getByRole('button', { name: 'Create administrator' }).click()
    await page.locator('nav a[href="/hardware"]').click()
    await page.getByRole('link', { name: /Manage devices/ }).click()
    await expect(page.getByText('Bench-01', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Start pilot' })).toHaveCount(0)
    for (const model of ['testController', 'testCamera']) {
      const slot = page.getByRole('region', {
        name: model === 'testCamera' ? 'Camera' : 'Controller',
        exact: true,
      })
      await slot.getByRole('button', { name: 'Create pairing code' }).click()
      const ticket = await slot.getByLabel('Pairing code', { exact: true }).inputValue()
      const child = spawn(
        process.execPath,
        ['--import', 'tsx', 'scripts/device-demo.ts', model, origin],
        { stdio: 'pipe', env },
      )
      children.push(child)
      child.stderr.on('data', (e) => errors.push(String(e)))
      child.stdin.end(ticket + '\n')
      await expect(slot.getByText('Online', { exact: true })).toBeVisible({ timeout: 12000 })
      await expect(slot.getByLabel('Pairing code', { exact: true })).toHaveCount(0)
    }
    await expect(page.getByText('84%', { exact: true })).toBeVisible()
    await expect
      .poll(() =>
        page.getByAltText('Paired camera').evaluate((img: HTMLImageElement) => img.naturalWidth),
      )
      .toBe(1280)
    await page.locator('.library summary').click()
    await page.getByLabel('Stop after').selectOption('60')
    await page.getByLabel('Video quality').selectOption('compact')
    const capture = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Snapshot', exact: true }).click()
    expect((await capture).suggestedFilename()).toMatch(/^bench-\d+\.jpg$/)
    await page.getByRole('button', { name: 'Start recording' }).click()
    await expect(page.getByRole('button', { name: 'Stop recording' })).toBeVisible()
    for (const width of [1440, 375]) {
      await page.setViewportSize({ width, height: 900 })
      await page.evaluate(() => window.scrollTo(0, 0))
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.screenshot({ path: test.info().outputPath('bench-' + width + '.png'), fullPage: false })
    }
    await page.reload()
    await expect(page.getByRole('button', { name: 'Stop recording' })).toBeVisible()
    page.on('dialog', (d) => void d.accept())
    await page
      .getByRole('region', { name: 'Camera', exact: true })
      .getByRole('button', { name: 'Unpair device' })
      .click()
    await expect(page.getByAltText('Paired camera')).toHaveCount(0)
    await expect(page.locator('video')).toBeVisible({ timeout: 8000 })
    await expect(page.locator('video')).toHaveAttribute('poster', /\/thumbnail$/)
    await expect(page.locator('.library summary')).toContainText('00:01:00')
    await expect(page.locator('.library summary')).toContainText('Small file')
    await page.getByRole('combobox', { name: 'Event', exact: true }).selectOption('interrupted')
    await expect(page.locator('video')).toBeVisible()
    await page.getByLabel('Date', { exact: true }).fill('2001-01-01')
    await expect(page.locator('video')).toHaveCount(0)
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await expect(page.locator('video')).toBeVisible()
    await page.locator('.library').scrollIntoViewIfNeeded()
    await page.screenshot({ path: test.info().outputPath('library.png') })
    await page.getByRole('button', { name: 'Unpair device' }).click()
    await expect(page.getByText('Not paired', { exact: true })).toHaveCount(2)
    await page.evaluate(() => {
      localStorage.lang = 'tr'
    })
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Cihazlar', exact: true })).toBeVisible()
    await expect(page.getByText('Yalnızca izleme', { exact: true }).first()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await expect.poll(() => children.map((c) => c.exitCode)).toEqual([0, 0])
    expect(errors).toEqual([])
  } finally {
    for (const child of children) child.kill()
    await closeTestServer(page, app)
    rmSync(root, { recursive: true, force: true })
  }
})

test('CyberPi upload file and read-only bridge reach the admin panel with emulated sensors', async ({
  page,
}) => {
  const root = mkdtempSync(join(tmpdir(), 'robos-cyber-'))
  const app = await createServer({ quiet: true, data: root })
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  try {
    await page.goto(origin)
    await page.getByLabel('Username').fill('Lab')
    await page.getByLabel('Password').fill(randomUUID())
    await page.getByRole('button', { name: 'Create administrator' }).click()
    await page.locator('nav a[href="/hardware"]').click()
    await page.getByRole('link', { name: /Manage devices/ }).click()
    const slot = page.getByRole('region', { name: 'Controller', exact: true })
    await slot.getByRole('combobox').selectOption('cyberpi')
    await expect(slot.getByText('Hardware untested')).toBeVisible()
    const file = page.waitForEvent('download')
    await slot.getByRole('button', { name: 'sensors.py' }).click()
    const script = await file
    expect(script.suggestedFilename()).toBe('sensors.py')
    expect(readFileSync(await script.path(), 'utf8')).toBe(
      readFileSync('firmware/cyberpi/sensors.py', 'utf8'),
    )
    await slot.getByRole('button', { name: 'Create pairing code' }).click()
    await expect(slot.locator('code')).toHaveText('uv run firmware/cyberpi/bridge.py ' + origin)
    const code = await slot.getByLabel('Pairing code', { exact: true }).inputValue()
    const fixture = spawn('python3', ['-c', 'from test_bridge import loopback; loopback()', origin], {
      cwd: 'firmware/cyberpi',
      stdio: 'pipe',
    })
    fixture.stdin.end(code + '\n')
    expect(await new Promise((resolve, reject) => fixture.on('error', reject).on('exit', resolve))).toBe(
      0,
    )
    await expect(slot.getByText('Out of range')).toBeVisible()
    await expect(slot.getByText('31%')).toBeVisible()
    await expect(slot.getByText('11 / 11')).toBeVisible()
    await expect(slot.getByText('Online', { exact: true })).toBeVisible()
    await expect(slot.locator('[data-on=true]')).toHaveCount(4)
    await expect(slot.getByLabel('Pairing code', { exact: true })).toHaveCount(0)
    // The main sensor views switch to the paired CyberPi.
    await page.goto(origin + '/sensors')
    const live = page.locator('.liveSensors')
    await expect(live.getByRole('heading', { name: 'Sensors · CyberPi' })).toBeVisible()
    await expect(live.getByText('CyberPi · Online')).toBeVisible()
    await expect(live.getByText('31%')).toBeVisible()
    await expect(live.getByText('Out of range')).toBeVisible()
    await page.goto(origin + '/devices')
    await expect(slot.getByText('11 / 11')).toBeVisible()
    await page.screenshot({ path: test.info().outputPath('cyber-desktop.png'), fullPage: true })
    await page.evaluate(() => {
      localStorage.lang = 'tr'
    })
    await page.setViewportSize({ width: 375, height: 830 })
    await page.reload()
    await expect(page.getByText('Menzil dışı', { exact: true })).toBeVisible()
    await expect(page.getByText('Bağıl dönüş', { exact: false })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await page.screenshot({ path: test.info().outputPath('cyber-mobile.png'), fullPage: true })
    await expect(page.getByText('0 / 11')).toBeVisible({ timeout: 11000 })
    await expect(page.getByText('31%')).toHaveCount(0)
    await expect(page.locator('[data-on=true]')).toHaveCount(0)
    // A silent CyberPi leaves the overview empty instead of showing simulated values.
    await page.goto(origin + '/')
    const battery = page.locator('.metrics .metric').first()
    await expect(battery.getByText('CyberPi · Çevrimdışı')).toBeVisible()
    await expect(battery.locator('strong')).toHaveText('—%')
  } finally {
    await closeTestServer(page, app)
    rmSync(root, { recursive: true, force: true })
  }
})
