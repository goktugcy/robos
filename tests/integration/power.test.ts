import { it, expect } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { database } from '../../packages/database'
import { SimulatedRobotAdapter, SimulatedCameraAdapter } from '@robos/simulator'
import { defaultPower, TTL, robotId, type Drive, type PowerProfile } from '@robos/protocol'

const profile: PowerProfile = {
  ...defaultPower,
  maxSpeedCm: 10,
  brightness: 0,
  sampleMs: 1000,
  lighting: false,
  sound: false,
  vision: false,
  fps: 2,
  jpegQuality: 55,
}
const start = 2058 * 60000
const lease = randomUUID()
const drive: Drive = {
  protocolVersion: 1,
  deviceId: 'cyberpi',
  robotId,
  messageId: randomUUID(),
  messageType: 'drive',
  timestamp: start,
  commandExpiration: start + TTL,
  sequence: 1,
  payload: { left: 1, right: 1, lease },
}

it('keeps obstacle braking independent of slow sensor refresh and drops control on profile edits', () => {
  const bot = new SimulatedRobotAdapter(start)
  bot.apply({ mode: 'custom', custom: profile })
  expect(bot.arm(lease)).toBe(true)
  expect(bot.drive(drive, start)).toBe(true)
  bot.tick(start + 100)
  expect(bot.sample(start + 100)).toMatchObject({
    left: 0.1,
    right: 0.1,
    lights: '#000000',
    display: '',
    volume: 0,
    fps: 2,
  })
  bot.obstacle = true
  bot.tick(start + 125)
  expect(bot.sample(start + 125)).toMatchObject({
    left: 0,
    right: 0,
    distance: expect.any(Number),
    lastHeartbeat: start + 100,
  })
  bot.apply({ obstacle: false, custom: defaultPower })
  expect(bot.lease).toBeNull()
  expect(bot.drive({ ...drive, sequence: 2 }, start + 150)).toBe(false)
})
it('preserves output preferences, hides stale estimates and keeps the independent camera running', () => {
  const bot = new SimulatedRobotAdapter()
  bot.apply({ lights: '#99aa77', display: 'test', volume: 42 })
  const run = bot.sample(start).runtime!
  bot.apply({ mode: 'eco' })
  expect(bot.sample(start).runtime!).toBeGreaterThan(run)
  bot.apply({ mode: 'standby' })
  expect(bot.sample(start)).toMatchObject({ lights: '#000000', volume: 0, display: '', speed: 0 })
  bot.apply({ mode: 'independent' })
  expect(bot.sample(start)).toMatchObject({ online: false, camera: true, runtime: null })
  bot.apply({ mode: 'balanced' })
  expect(bot.sample(start)).toMatchObject({ lights: '#99aa77', display: 'test', volume: 42 })
  bot.apply({ stale: true })
  expect(bot.sample(start).runtime).toBeNull()
})
it('re-encodes simulated frames at profile quality and observes its cache interval', async () => {
  const camera = new SimulatedCameraAdapter(),
    bot = new SimulatedRobotAdapter(start)
  const normal = await camera.frame(bot.sample(start))
  bot.apply({ mode: 'custom', custom: profile })
  const compressed = await camera.frame(bot.sample(start))
  expect(compressed.length).toBeLessThan(normal.length)
  expect(await camera.frame(bot.sample(start + 499))).toBe(compressed)
  expect(await camera.frame(bot.sample(start + 500))).not.toBe(compressed)
})
it('selects the last reading per minute, keeps offline gaps and bounds power history to one day', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'power-history-'))
  const db = await database(join(dir, 'test.sqlite'))
  try {
    await db.sample(start - 86400001, { battery: 98 })
    await db.sample(start - 1000, { battery: 77 })
    await db.sample(start, { battery: 65 })
    await db.sample(start + 1000, { battery: null })
    await db.sample(start + 60000, { battery: 42 })
    await db.log('mode', 'eco', 'info')
    await db.log('started', '', 'info')
    expect(await db.powerHistory(start + 60000)).toMatchObject({
      battery: [
        { time: start - 1000, battery: 77 },
        { time: start + 1000, battery: null },
        { time: start + 60000, battery: 42 },
      ],
      changes: [{ mode: 'eco' }],
    })
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('starts real motion at the power where the mBot2 wheels move and keeps the cap', async () => {
  const { motorPower } = await import('../../apps/api/src/physical')
  expect(motorPower(0, 60)).toBe(0)
  expect(motorPower(0.01, 60)).toBe(0)
  // A full stick at 52 % speed in precision mode with the trigger released.
  expect(motorPower(0.065, 60)).toBe(18)
  expect(motorPower(-0.5, 60)).toBe(-38)
  expect(motorPower(1, 60)).toBe(60)
  expect(motorPower(1, 10)).toBe(10)
})
