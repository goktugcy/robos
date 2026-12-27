import '../setup'
import { test, expect } from '@playwright/test'
import { createServer } from '@robos/api'
import { database } from '../../packages/database/index'
import { closeTestServer } from './closeTestServer'
import { pair } from './pair'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

// A drive and a charge of yesterday, as the server would have kept them.
async function yesterday(dir: string) {
  const store = await database(join(dir, 'robos.sqlite'))
  const from = Date.now() - 86400000
  const facts = { who: null, battery: null, meters: 0, top: null, nearest: null, impacts: 0 }
  async function add(kind: 'drive' | 'charge', start: number, seconds: number, more: object) {
    for (let i = 0; i <= seconds; i += 2)
      await store.sample(start + i * 1000, {
        time: start + i * 1000,
        source: 'mbot2',
        battery: 80 - Math.round(i / 30),
        distance: kind === 'drive' ? Math.round(70 + 50 * Math.sin(i / 12)) : null,
        speed: kind === 'drive' ? 0.2 + 0.1 * Math.sin(i / 5) : null,
        light: 40,
        latency: 12,
      })
    const end = start + seconds * 1000
    await store.saveActivity({ id: null, kind, start, end, ...facts, ...more })
  }
  const drive = { who: 'Lab', battery: [80, 74], meters: 34.2, top: 0.3, nearest: 20, impacts: 2 }
  await add('drive', from, 180, drive)
  await add('charge', from + 600000, 300, { battery: [74, 80] })
  store.close()
}

test('past telemetry is sorted by activity, shows its charts and can be deleted', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'robos-past-'))
  await yesterday(dir)
  const app = await createServer({ data: dir, quiet: true, robot: { host: '127.0.0.1', port: 0 } })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  let robot: Awaited<ReturnType<typeof pair>> | undefined
  try {
    await page.goto(await app.listen({ host: '127.0.0.1', port: 0 }))
    await page.getByLabel('Username').fill('Lab')
    await page.getByLabel('Password').fill(randomUUID())
    await page.getByRole('button', { name: 'Create administrator' }).click()
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
    robot = await pair(page)
    // The live values stay on the overview.
    await expect(page.getByRole('heading', { name: 'Live telemetry' })).toBeVisible()

    // A drive of now appears by itself.
    await page.locator('nav a[href="/pilot"]').click()
    await page.getByRole('button', { name: 'Start driving' }).click()
    await expect(page.getByRole('button', { name: 'End driving' })).toBeVisible()
    await page.waitForTimeout(3500)
    await page.getByRole('button', { name: 'End driving' }).click()
    await page.locator('nav a[href="/telemetry"]').click()
    const rows = page.locator('.activity')
    await expect(page.locator('.activity.drive')).toHaveCount(2, { timeout: 20000 })
    await expect(page.locator('.telemetryLog h3')).toHaveCount(2)

    await page.getByRole('button', { name: 'Charging', exact: true }).click()
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('74 → 80%')
    await page.getByRole('button', { name: 'Driving', exact: true }).click()
    await expect(rows).toHaveCount(2)
    const old = rows.last()
    await expect(old).toContainText('34.2 m')
    await old.getByRole('button').first().click()
    await expect(old.locator('figure')).toHaveCount(5)
    await expect(old.locator('.recharts-area-curve').first()).toBeVisible()
    await expect(old.locator('figure').first()).toContainText('20 – 120 cm')
    for (const width of [1440, 1024, 375]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.screenshot({ path: test.info().outputPath('telemetry-' + width + '.png') })
    }
    page.on('dialog', (d) => void d.accept())
    await old.getByRole('button', { name: 'Delete' }).click()
    await expect(rows).toHaveCount(1)

    await page.evaluate(() => (localStorage.lang = 'tr'))
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Robotun etkinlikleri' })).toBeVisible()
    await page.getByRole('button', { name: 'Tümünü sil' }).click()
    await expect(rows).toHaveCount(0)

    // Standby says why nothing is measured.
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(new URL('/power', page.url()).href)
    await page.getByRole('button', { name: 'Bekleme', exact: true }).click()
    await expect(page.locator('.banner')).toContainText('sensörler ve kamera kapalı')
    // The stand-in is an older program that cannot switch itself off.
    await expect(page.locator('.profilePanel')).toContainText('USB ile güncelleyin')
    await page.screenshot({ path: test.info().outputPath('standby.png') })
    await page.goto(new URL('/', page.url()).href)
    await expect(page.locator('.lost')).toContainText('Kamera beklemede kapalı')
    await page.screenshot({ path: test.info().outputPath('standby-overview.png') })
    expect(errors).toEqual([])
  } finally {
    robot?.close()
    await closeTestServer(page, app)
    rmSync(dir, { recursive: true, force: true })
  }
})
