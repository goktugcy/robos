import '../setup'
import { test, expect } from '@playwright/test'
import { createServer } from '@robos/api'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer as http } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TestCamera } from '../camera'
import { closeTestServer } from './closeTestServer'
import { pair } from './pair'

test('choosing an assistant, talking to it and letting it drive', async ({ page }) => {
  // Stands in for Ollama: moves or photographs when told to, and then says so.
  const model = http(async (req, res) => {
    let raw = ''
    for await (const part of req) raw += part
    res.setHeader('content-type', 'application/json')
    const send = (body: object) => res.end(JSON.stringify(body))
    if (req.url === '/api/tags')
      return send({ models: [{ name: 'small:4b' }, { name: 'big:cloud', remote_host: 'https://x' }] })
    // On Linux the search for model servers asks this one too.
    if (req.method !== 'POST') return res.writeHead(404).end()
    if (req.url === '/api/show') return send({ capabilities: ['completion', 'tools'] })
    const last = JSON.parse(raw).messages.at(-1)
    const tool = (name: string, args: object) =>
      send({ message: { content: '', tool_calls: [{ function: { name, arguments: args } }] } })
    if (last.role === 'tool')
      return send({ message: { content: last.content.includes('Not allowed') ? 'May I?' : 'Done.' } })
    if (last.content.includes('photo')) return tool('take_photo', {})
    if (last.content.includes('around')) return tool('explore', {})
    return tool('move', { direction: 'forward', centimeters: 50 })
  }).listen(0, '127.0.0.1')
  await once(model, 'listening')
  process.env.OLLAMA_URL = 'http://127.0.0.1:' + (model.address() as AddressInfo).port
  const dir = mkdtempSync(join(tmpdir(), 'robos-assistant-'))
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
    robot = await pair(page)
    const go = (path: string) => page.locator('nav a[href="/' + path + '"]').click()
    await go('assistant')
    const log = page.getByRole('log')
    await expect(log).toContainText('Choose an assistant')
    await expect(page.getByLabel('Assistant on')).toBeDisabled()
    await expect(page.locator('.aiModels label', { hasText: 'big:cloud' })).toContainText('Cloud')
    await page.getByRole('radio', { name: 'small:4b' }).click()
    await expect(page.getByRole('radio', { name: 'small:4b' })).toBeChecked()
    await expect(page.getByLabel('May look at the camera picture')).not.toBeChecked()
    await page.getByLabel('Assistant on').click()
    await expect(page.getByLabel('Assistant on')).toBeChecked()
    const say = async (text: string) => {
      await page.getByLabel('Message to the assistant').fill(text)
      await page.keyboard.press('Enter')
    }
    await say('Take a photo')
    await expect(log.locator('.say.assistant')).toHaveText('Done.')
    await expect(log.getByRole('status')).toHaveCount(0)
    await expect(log.locator('.step')).toHaveText(/Took a photo/)
    // Without the permission it cannot move.
    await say('Come here')
    await expect(log.locator('.step.amber')).toContainText('Drove Forward 50 cm')
    await expect(log.locator('.say.assistant').last()).toHaveText('May I?')
    await page.getByRole('button', { name: 'Start driving' }).click()
    const dock = page.locator('.driveDock')
    await dock.getByRole('button', { name: '1 min', exact: true }).click()
    await expect(dock.locator('.delegate')).toContainText('The assistant may drive')
    await expect(dock.locator('.delegate b')).toHaveText(/^(1:00|0:5\d)$/)
    // Looking at another window does not end it.
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    for (const width of [1440, 768, 375, 320]) {
      await page.setViewportSize({ width, height: 960 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.screenshot({
        path: test.info().outputPath('assistant-' + width + '.png'),
        fullPage: true,
      })
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    // Exploring goes on after the answer, until the user ends it.
    await say('Drive around')
    await expect(log.locator('.say.assistant').last()).toHaveText('Done.')
    await expect(dock.locator('.delegate')).toContainText('The assistant is exploring')
    await expect.poll(() => robot!.motors[0]).toBeGreaterThan(0)
    await dock.getByRole('button', { name: 'End permission' }).click()
    await expect(log.locator('.step').last()).toHaveText(/Finished: Exploring · [\d.]+ m · stopped/)
    await expect.poll(() => robot!.motors.join()).toBe('0,0')
    await dock.getByRole('button', { name: '1 min', exact: true }).click()
    await say('Come here')
    await expect(dock.locator('.delegate')).toContainText('The assistant is driving')
    await expect.poll(() => robot!.motors[0]).toBeGreaterThan(0)
    // Any key of the driver takes over.
    await page.locator('h1').click()
    await page.keyboard.down('ArrowLeft')
    await expect.poll(() => robot!.motors[0]).toBeLessThan(0)
    await page.keyboard.up('ArrowLeft')
    await expect(dock.locator('.delegate')).toContainText('Let the assistant drive')
    await expect.poll(() => robot!.motors.join()).toBe('0,0')
    await expect(log.locator('.step.amber')).toHaveCount(2)
    await dock.getByRole('button', { name: 'End driving' }).click()
    // The photo is in the gallery.
    await go('camera')
    const photos = page.getByRole('region', { name: /^Photos/ })
    await expect(photos.getByRole('img')).toHaveCount(1)
    await photos.getByRole('button', { name: 'Take a photo' }).click()
    await expect(photos.getByRole('img')).toHaveCount(2)
    page.on('dialog', (dialog) => void dialog.accept())
    await photos
      .getByRole('button', { name: /^Delete/ })
      .first()
      .click()
    await expect(photos.getByRole('img')).toHaveCount(1)
    await page.screenshot({ path: test.info().outputPath('photos.png'), fullPage: true })
    // Hermes gets a command with a one-time code.
    await page.evaluate(() => {
      localStorage.lang = 'tr'
    })
    await page.goto(origin + '/assistant')
    await page.getByRole('button', { name: "Hermes'i bağla" }).click()
    await expect(page.locator('.command')).toHaveText(
      new RegExp(
        '^curl -fsS ' + origin + '/api/v1/ai/hermes/connect.sh \\| bash -s -- ' + origin + ' \\S+$',
      ),
    )
    await expect(page.getByRole('log')).toContainText('Fotoğraf çekti')
    await page.getByRole('button', { name: 'Sohbeti temizle' }).click()
    await expect(page.getByRole('log')).toContainText('Robotu sorun')
    for (const width of [1440, 375]) {
      await page.setViewportSize({ width, height: 960 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.screenshot({ path: test.info().outputPath('tr-' + width + '.png'), fullPage: true })
    }
    expect(errors).toEqual([])
  } finally {
    delete process.env.OLLAMA_URL
    robot?.close()
    await closeTestServer(page, app)
    model.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
