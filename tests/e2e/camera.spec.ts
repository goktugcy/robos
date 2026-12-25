import '../setup'
import { test, expect } from '@playwright/test'
import { createServer } from '@robos/api'
import type { ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { TestCamera } from '../camera'
import { TestChip } from '../chip'
import { buildCamera, startCamera } from '../film'
import { plugIn } from '../serial'
import { closeTestServer } from './closeTestServer'

test('an administrator installs the camera over USB, pairs it and sees its picture', async ({
  page,
}) => {
  test.setTimeout(90000)
  const root = mkdtempSync(join(tmpdir(), 'robos-cam-'))
  const built = join(root, 'firmware')
  mkdirSync(built)
  mkdirSync(join(root, 'card'))
  const program = Buffer.concat([randomBytes(300000), Buffer.from('cams3-rasta.3\0')])
  const table = Buffer.concat([Buffer.from([0xaa, 0x50]), randomBytes(0xbfe)])
  const loader = Buffer.concat([Buffer.from([0xe9]), randomBytes(16000)])
  writeFileSync(join(built, 'firmware.bin'), program)
  writeFileSync(join(built, 'partitions.bin'), table)
  writeFileSync(join(built, 'bootloader.bin'), loader)
  const binary = join(root, 'camera')
  buildCamera(binary)
  writeFileSync(join(root, 'picture.jpg'), await new TestCamera().frame())
  process.env.ROBOS_CAMERA_FIRMWARE = built
  const app = await createServer({ quiet: true, data: root, robot: { host: '127.0.0.1', port: 0 } })
  delete process.env.ROBOS_CAMERA_FIRMWARE

  const chip = new TestChip(true)
  chip.flash.write('factory settings', 0x9000)
  chip.jumper = true
  chip.replug()
  const cameras: ChildProcess[] = []
  chip.onStart = () => {
    const { port, id, invite } = chip.settings
    cameras.push(
      startCamera(
        binary,
        { port, id, token: invite },
        join(root, 'key'),
        join(root, 'picture.jpg'),
        join(root, 'card'),
      ).child,
    )
  }
  const unplug = await plugIn(page, chip, 0x303a)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const questions: string[] = []
  page.on('dialog', (d) => {
    questions.push(d.message())
    void d.accept()
  })
  const shot = async (name: string) => {
    if (process.env.SHOTS)
      await page.screenshot({ path: join(process.env.SHOTS, name + '.png'), fullPage: true })
  }
  const fits = async () => {
    for (const width of [1024, 375]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
  }
  try {
    await page.goto(await app.listen({ host: '127.0.0.1', port: 0 }))
    await page.getByLabel('Username').fill('Lab')
    await page.getByLabel('Password').fill(randomUUID())
    await page.getByRole('button', { name: 'Create administrator' }).click()
    await page.locator('nav a[href="/camera"]').click()
    await page.getByRole('link', { name: 'Set up the camera' }).click()
    const setup = page.getByRole('region', { name: 'Camera', exact: true })
    await expect(setup).toContainText('Not paired')
    await expect(setup).toContainText('RobOS Rasta Cam v3')
    const pair = setup.getByRole('button', { name: 'Pair the camera' })
    await expect(pair).toBeDisabled()
    const wifi = page.getByRole('region', { name: 'Robot Wi-Fi' })
    const secret = 'wifi-' + randomUUID()
    await wifi.getByLabel('Wi-Fi name').fill('Lab ağı')
    await wifi.getByLabel('Wi-Fi password').fill(secret)
    await wifi.getByRole('button', { name: 'Save' }).click()
    await expect(pair).toBeEnabled()
    await shot('camera-setup')

    await setup.getByRole('button', { name: 'Install the camera firmware' }).click()
    await expect(setup.getByText(/RobOS is on the camera\./)).toBeVisible({ timeout: 30000 })
    expect(questions[0]).toMatch(/^Install RobOS on the camera\?/)
    expect(chip.flash.subarray(0, loader.length).equals(loader)).toBe(true)
    expect(chip.flash.subarray(0x8000, 0x8000 + table.length).equals(table)).toBe(true)
    expect(chip.flash.subarray(0x10000, 0x10000 + program.length).equals(program)).toBe(true)
    // The old settings are gone.
    expect(chip.flash.subarray(0x9000, 0x10000).every((byte) => byte === 0xff)).toBe(true)

    chip.jumper = false
    chip.replug()
    await pair.click()
    await expect(setup).toContainText('1280 × 720', { timeout: 15000 })
    expect(chip.settings).toMatchObject({ ssid: 'Lab ağı', pass: secret })
    await expect(setup).toContainText('-58 dBm')
    await expect(pair).toHaveCount(0)
    await shot('camera-paired')
    await fits()
    await page.setViewportSize({ width: 1280, height: 900 })

    // The picture, in its real size, moves without a timer of the page.
    await page.locator('nav a[href="/camera"]').click()
    const image = page.getByAltText('Front camera')
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1280)
    await expect(page.locator('.quality')).toContainText(/720p\s+1[1-5] FPS/, { timeout: 10000 })
    await expect(page.getByText(/^1280 × 720 · 1[0-6](\.\d)? FPS$/)).toBeVisible()
    const card = page.getByRole('region', { name: 'SD card' })
    await expect(card).toContainText('Ready')
    await card.getByLabel('When the card is full').selectOption('stop')
    await card.getByRole('button', { name: 'Record to the SD card' }).click()
    await expect(card).toContainText('Card full, stopped', { timeout: 15000 })
    await card.getByLabel('When the card is full').selectOption('delete')
    await expect(card.getByText('Recording', { exact: true })).toBeVisible({ timeout: 15000 })
    await expect(card.getByRole('button', { name: 'Stop recording to the card' })).toBeEnabled()
    const server = page.getByRole('region', { name: 'Continuous recording on the server' })
    await expect(server.getByText('Off', { exact: true })).toBeVisible()
    await server.getByRole('button', { name: 'Record to the server' }).click()
    await expect(server.getByText('Recording', { exact: true })).toBeVisible({ timeout: 10000 })
    await server.getByLabel('When the storage is full').selectOption('stop')
    await expect(server.getByLabel('When the storage is full')).toHaveValue('stop')
    await page.getByLabel('Turn the picture upside down').check()
    await page.getByLabel('Picture size').selectOption('vga')
    await page.getByLabel('Light around the camera').selectOption('dim')
    await expect
      .poll(async () =>
        page.evaluate(() =>
          fetch('/api/v1/robots')
            .then((r) => r.json())
            .then((s) => s.cam),
        ),
      )
      .toMatchObject({ size: 'vga', flip: true, light: 'dim', online: true })
    // The new picture size goes on in a new file.
    await expect(server.getByText('Recording', { exact: true })).toBeVisible({ timeout: 10000 })
    await shot('camera-page')
    await fits()
    await page.setViewportSize({ width: 1280, height: 900 })
    await server.getByRole('button', { name: 'Stop recording to the server' }).click()
    await expect(server.getByText('Off', { exact: true })).toBeVisible()

    // An update finds the running program without the wire, and keeps the settings.
    chip.flash.write('kept', 0x9000)
    await page.locator('nav a[href="/hardware"]').click()
    await setup.getByRole('button', { name: 'Update over USB' }).click()
    await expect(setup.getByText(/The new version is on the camera\./)).toBeVisible({ timeout: 30000 })
    expect(chip.flash.toString('latin1', 0x9000, 0x9004)).toBe('kept')

    await setup.getByRole('button', { name: 'Unpair camera' }).click()
    await expect(setup).toContainText('Not paired')
    await page.locator('nav a[href="/"]').click()
    await expect(page.locator('.feed')).toContainText('Camera not connected')
    expect(errors).toEqual([])
  } finally {
    for (const child of cameras) child.kill()
    unplug()
    await closeTestServer(page, app)
    rmSync(root, { recursive: true, force: true })
  }
})
