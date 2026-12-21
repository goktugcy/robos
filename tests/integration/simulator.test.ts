import { test, expect } from 'vitest'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { SimulatedRobotAdapter } from '@robos/simulator'
import { Recorder } from '@robos/recorder'
import { robotId, TTL, command, type Drive } from '@robos/protocol'
const now = 10000
const lease = randomUUID()
const drive: Drive = {
  protocolVersion: 1,
  deviceId: 'cyberpi',
  messageType: 'drive',
  messageId: randomUUID(),
  robotId,
  timestamp: now,
  commandExpiration: now + TTL,
  sequence: 1,
  payload: { left: 0.5, right: 1, lease },
}
test('versioned command validation and normalized bounds', () => {
  expect(command.safeParse(drive).success).toBe(true)
  for (const change of [
    { payload: { left: 1.1, right: 0, lease } },
    { protocolVersion: 2 },
    { sequence: -1 },
    { commandExpiration: undefined },
    { command: 'forward' },
  ])
    expect(command.safeParse({ ...drive, ...change }).success).toBe(false)
})
test('independent adapter safety, turn, acceleration and replay protection', () => {
  const robot = new SimulatedRobotAdapter(now)
  expect(robot.drive(drive, now)).toBe(false)
  robot.arm(lease)
  expect(robot.drive(drive, now)).toBe(true)
  robot.tick(now + 60)
  expect(robot.sample(now + 60).left).toBeCloseTo(0.096)
  expect(robot.drive(drive, now + 70)).toBe(false)
  robot.tick(now + 150)
  robot.tick(now + 210)
  expect(robot.sample(now + 210).heading).toBeGreaterThan(180)
  robot.tick(now + TTL)
  expect(robot.moving).toBe(false)
  expect(robot.drive({ ...drive, sequence: 2 }, now + TTL)).toBe(false)
})
test('obstacle blocks advance, loss of telemetry removes readings, camera independence', () => {
  const bot = new SimulatedRobotAdapter(now)
  bot.arm(lease)
  bot.apply({ obstacle: true })
  expect(bot.drive(drive, now)).toBe(false)
  bot.apply({ stale: true })
  expect(bot.sample(now).distance).toBeNull()
  bot.apply({ stale: false, mode: 'independent' })
  expect(bot.sample(now)).toMatchObject({
    lights: '#000000',
    volume: 0,
    online: false,
    camera: true,
    distance: null,
  })
})
test('under-quota storage cannot start a clip, unfinished media is quarantined', () => {
  const path = mkdtempSync(join(tmpdir(), 'clips-'))
  try {
    const partial = join(path, '1234567890000.part')
    writeFileSync(partial, 'unfinished')
    const errors: string[] = []
    const recorder = new Recorder(path, 128, (e) => errors.push(e))
    expect(recorder.list()).toEqual([])
    expect(existsSync(partial + '.interrupted')).toBeTruthy()
    expect(recorder.start(async () => Buffer.alloc(0), 4)).toBe(false)
    expect(errors).toContain('storage')
  } finally {
    rmSync(path, { recursive: true, force: true })
  }
})
