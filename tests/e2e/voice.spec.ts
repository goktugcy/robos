import '../setup'
import { test, expect } from '@playwright/test'
import { createServer } from '@robos/api'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { closeTestServer } from './closeTestServer'
import { pair } from './pair'
import type { TestRobot } from '../robot'

// Chrome's own test microphone, which beeps once a second.
test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
})

test('a pilot listens to the robot and speaks through it', async ({ page }) => {
  const root = mkdtempSync(join(tmpdir(), 'robos-voice-'))
  const app = await createServer({ quiet: true, data: root, robot: { host: '127.0.0.1', port: 0 } })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  let robot: TestRobot | undefined
  let beat: NodeJS.Timeout | undefined
  try {
    await page.goto(await app.listen({ host: '127.0.0.1', port: 0 }))
    await page.getByLabel('Username').fill('Lab')
    await page.getByLabel('Password').fill(randomUUID())
    await page.getByRole('button', { name: 'Create administrator' }).click()
    const card = page.getByRole('region', { name: 'Two-way sound' })
    const listen = card.getByRole('button', { name: 'Listen to the robot' })
    const talk = card.getByRole('button', { name: 'My microphone' })
    const bars = card.locator('.loudness i')
    const width = (n: number) => bars.nth(n).evaluate((e) => e.getBoundingClientRect().width)
    await page.locator('nav a[href="/sensors"]').click()
    await expect(listen).toBeDisabled()
    await expect(card.getByText('The robot is not online.')).toBeVisible()

    robot = await pair(page, 'robot31-rasta.1')
    beat = setInterval(() => robot?.hear(Buffer.alloc(320, 0x90)), 20)
    await expect(listen).toBeEnabled()
    await listen.click()
    await expect.poll(() => robot!.wanted).toMatch(/^1\|0\|/)
    await expect.poll(() => width(0)).toBeGreaterThan(20)
    expect(robot.spoken).toHaveLength(0)

    // It stays on from one page with the card to the other.
    await page.locator('nav a[href="/pilot"]').click()
    await expect(listen).toHaveAttribute('aria-pressed', 'true')
    await talk.click()
    await expect.poll(() => robot!.wanted).toMatch(/^1\|1\|[1-9]/)
    await expect.poll(() => robot!.spoken.length, { timeout: 10000 }).toBeGreaterThan(3200)
    await expect.poll(() => width(1)).toBeGreaterThan(5)
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    if (process.env.SHOTS) await card.screenshot({ path: join(process.env.SHOTS, 'voice.png') })
    await page.setViewportSize({ width: 1366, height: 900 })
    if (process.env.SHOTS)
      await page.screenshot({ path: join(process.env.SHOTS, 'pilot.png'), fullPage: true })

    await talk.click()
    await expect.poll(() => robot!.wanted).toBe('1|0|0')
    // Leaving for another page closes both.
    await page.locator('nav a[href="/hardware"]').click()
    await expect.poll(() => robot!.wanted).toBe('0|0|0')
    await page.locator('nav a[href="/pilot"]').click()
    await expect(listen).toHaveAttribute('aria-pressed', 'false')
    expect(errors).toEqual([])
  } finally {
    clearInterval(beat)
    robot?.close()
    await closeTestServer(page, app)
    rmSync(root, { recursive: true, force: true })
  }
})
