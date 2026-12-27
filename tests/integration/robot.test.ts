import { test, expect } from 'vitest'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { Battery } from '../../apps/api/src/battery'
import { PhysicalRobotAdapter } from '../../apps/api/src/physical'
import { RobotSettings } from '../../apps/api/src/settings'
import { Recorder } from '@robos/recorder'
import { robotId, TTL, command, type Drive } from '@robos/protocol'
const now = Date.now()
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
// A session that keeps the last motion frame.
function link(readings: object = { distance: 120, battery: 84 }) {
  const session = {
    closed: false,
    program: 28,
    late: (time: number, limit: number, now = Date.now()) => now - time > limit,
    battery: new Battery(),
    rtt: 5,
    hits: [],
    sent: [] as number[],
    latest: { time: Date.now(), readings, motors: [0, 0], state: 'ok' },
    drive: (...frame: number[]) => {
      session.sent = frame
      return true
    },
    stop: () => {
      session.sent = []
      return true
    },
  }
  return session
}
test('drives only under its lease, once per command and no longer than the command lasts', () => {
  const session = link()
  const robot = new PhysicalRobotAdapter(() => session as never, new RobotSettings())
  expect(robot.drive(drive, now)).toBe(false)
  expect(robot.arm(lease)).toBe(true)
  expect(robot.arm(randomUUID())).toBe(false)
  expect(robot.drive(drive, now)).toBe(true)
  expect(session.sent).toEqual([38, 60, TTL])
  // Repeated and expired commands move nothing.
  expect(robot.drive(drive, now + 70)).toBe(false)
  robot.tick(now + TTL)
  expect(robot.moving).toBe(false)
  expect(session.sent).toEqual([])
  expect(robot.drive({ ...drive, sequence: 2 }, now + TTL)).toBe(false)
})
test('brakes for an obstacle, backs away from it and shows nothing invented without a robot', () => {
  const session = link({ distance: 12, battery: 84 })
  let current: typeof session | null = session
  const robot = new PhysicalRobotAdapter(() => current as never, new RobotSettings())
  robot.arm(lease)
  expect(robot.drive(drive, now)).toBe(false)
  const back = { ...drive, sequence: 2, payload: { left: -0.5, right: -0.5, lease } }
  expect(robot.drive(back, now)).toBe(true)
  current = null
  expect(robot.ready).toBe(false)
  expect(robot.sample(now)).toMatchObject({
    online: false,
    capabilities: [],
    battery: null,
    distance: null,
    speed: null,
    left: null,
    latency: null,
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
