import '../setup'
import { test, expect } from '@playwright/test'
import { createServer } from '@robos/api'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { TestChip } from '../chip'
import { pair } from './pair'
import { plugIn } from '../serial'
import { closeTestServer } from './closeTestServer'

test('an administrator backs up Makeblock, installs RobOS over USB and restores the backup', async ({
  page,
}) => {
  test.setTimeout(90000)
  const root = mkdtempSync(join(tmpdir(), 'robos-usb-'))
  // Pretend builds, large enough for several pieces.
  const built = join(root, 'firmware')
  mkdirSync(built)
  const program = Buffer.concat([randomBytes(400000), Buffer.from('robot31-rasta.1\0')])
  const table = Buffer.concat([Buffer.from([0xaa, 0x50]), randomBytes(0xbfe)])
  writeFileSync(join(built, 'firmware.bin'), program)
  writeFileSync(join(built, 'partitions.bin'), table)
  writeFileSync(join(built, 'bootloader.bin'), Buffer.concat([Buffer.from([0xe9]), randomBytes(16000)]))
  process.env.ROBOS_FIRMWARE = built
  const app = await createServer({ quiet: true, data: root, robot: { host: '127.0.0.1', port: 0 } })
  delete process.env.ROBOS_FIRMWARE

  // Makeblock's firmware: a bootloader, another partition table and some content.
  const chip = new TestChip()
  chip.flash[0x1000] = 0xe9
  chip.flash.set([0xaa, 0x50, 1, 2], 0x8000)
  randomBytes(300000).copy(chip.flash, 0x20000)
  const original = Buffer.from(chip.flash)
  const secret = 'wifi-' + randomUUID()
  original.write(secret, 0x9000)
  chip.flash.write(secret, 0x9000)
  const unplug = await plugIn(page, chip)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const questions: string[] = []
  page.on('dialog', (d) => {
    questions.push(d.message())
    void d.accept()
  })
  try {
    await page.goto(await app.listen({ host: '127.0.0.1', port: 0 }))
    await page.getByLabel('Username').fill('Lab')
    await page.getByLabel('Password').fill(randomUUID())
    await page.getByRole('button', { name: 'Create administrator' }).click()
    await expect(page.locator('nav')).toBeVisible()
    // Another robot is paired. The installed one takes its place.
    const before = await pair(page)
    before.close()
    await page.locator('nav a[href="/hardware"]').click()
    const wifi = page.getByRole('region', { name: 'Robot Wi-Fi' })
    const usb = page.getByRole('region', { name: 'Set up over USB' })
    const backups = page.getByRole('region', { name: 'Makeblock backups' })
    await usb.getByRole('button', { name: 'Connect the CyberPi' }).click()
    await expect(usb.getByText('Makeblock or another firmware')).toBeVisible()
    await expect(usb.getByText('24:6f:28:aa:bb:cc')).toBeVisible()
    await expect(usb.getByText('RobOS Rasta v1')).toBeVisible()
    const install = usb.getByRole('button', { name: 'Back up and install RobOS' })
    await expect(install).toBeDisabled()
    await wifi.getByLabel('Wi-Fi name').fill('Lab ağı')
    await wifi.getByLabel('Wi-Fi password').fill(secret)
    await wifi.getByRole('button', { name: 'Save' }).click()

    // Two bytes get lost on the way, and the backup is right all the same.
    chip.losses = 2
    await install.click()
    await expect(usb.getByText(/Reading the current firmware · \d+%/)).toBeVisible()
    // The work goes on while another page is open.
    await page.locator('nav a[href="/"]').click()
    await page.locator('nav a[href="/hardware"]').click()
    await expect(usb.getByText(/RobOS is installed\. The robot/)).toBeVisible({ timeout: 30000 })
    expect(questions[0]).toMatch(/^Replace the firmware/)
    expect(questions[0]).toContain('is unpaired')
    expect(chip.erased).toBe(1)
    expect(chip.flash.subarray(0x10000, 0x10000 + program.length).equals(program)).toBe(true)
    expect(chip.flash.subarray(0x8000, 0x8000 + table.length).equals(table)).toBe(true)
    // Nothing of the old firmware is left.
    expect(chip.flash.includes(secret)).toBe(false)
    expect(chip.settings).toMatchObject({ ssid: 'Lab ağı', pass: secret })
    expect(chip.settings.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(chip.settings.invite).toMatch(/^[0-9a-f]{64}$/)
    expect(chip.started).toBe(1)
    const state = await page.evaluate(() => fetch('/api/v1/robots').then((r) => r.json()))
    expect(state.robot).toMatchObject({ paired: false, pending: true })
    if (process.env.SHOTS)
      await page.screenshot({ path: join(process.env.SHOTS, 'usb.png'), fullPage: true })

    // On disk the backup is encrypted, and its download is the original.
    const [file] = readdirSync(join(root, 'firmware-backups'))
    expect(readFileSync(join(root, 'firmware-backups', file)).includes(secret)).toBe(false)
    const waiting = page.waitForEvent('download')
    await backups.getByRole('button', { name: 'Download' }).click()
    expect(readFileSync(await (await waiting).path()).equals(original)).toBe(true)

    // An update writes the program and nothing else.
    chip.flash.write('kept', 0x9000)
    await usb.getByRole('button', { name: 'Install this version' }).click()
    await expect(usb.getByText(/The new version is on the robot/)).toBeVisible({ timeout: 30000 })
    expect(chip.flash.toString('latin1', 0x9000, 0x9004)).toBe('kept')
    expect(chip.erased).toBe(1)

    await backups.getByRole('button', { name: 'Restore' }).click()
    await expect(usb.getByText(/The backup is back/)).toBeVisible({ timeout: 30000 })
    expect(questions.at(-1)).toContain('stop working')
    expect(chip.flash.equals(original)).toBe(true)
    // With the backup saved, only the installation is offered.
    await expect(usb.getByRole('button', { name: 'Install RobOS', exact: true })).toBeEnabled()
    for (const width of [1024, 375]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
    if (process.env.SHOTS)
      await page.screenshot({ path: join(process.env.SHOTS, 'usb-phone.png'), fullPage: true })
    await backups.getByRole('button', { name: 'Delete' }).click()
    await expect(backups.getByRole('button', { name: 'Restore' })).toHaveCount(0)
    expect(readdirSync(join(root, 'firmware-backups'))).toEqual([])
    expect(errors).toEqual([])
  } finally {
    unplug()
    await closeTestServer(page, app)
    rmSync(root, { recursive: true, force: true })
  }
})
