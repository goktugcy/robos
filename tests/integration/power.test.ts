import { Battery } from '../../apps/api/src/battery'
import { it, expect } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { groundSpeed, PhysicalRobotAdapter } from '../../apps/api/src/physical'
import { database } from '../../packages/database'
import { RobotSettings } from '../../apps/api/src/settings'
import {
  canRest,
  staysInRest,
  defaultPower,
  TTL,
  robotId,
  type Drive,
  type PowerProfile,
} from '@robos/protocol'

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

it('sends only firmware that can sleep into the deep standby', () => {
  // Rasta v3 restarts over and over in it.
  expect(['robot31-rasta.2', 'robot32-rasta.3', 'cams3-rasta.3', null].filter(canRest)).toEqual([])
  expect(['robot33-rasta.4', 'cams3-rasta.4', 'cams3-rasta.5'].every(canRest)).toBe(true)
  // Rasta Cam v4 goes away to sleep, later ones stay connected.
  expect(['cams3-rasta.4', 'cams3-rasta.5', 'robot33-rasta.4', null].filter(staysInRest)).toEqual([
    'cams3-rasta.5',
  ])
})

it('keeps the chosen outputs while a power mode holds them back, and stores the choices', () => {
  const settings = new RobotSettings()
  const robot = new PhysicalRobotAdapter(() => null, settings)
  expect(robot.sample(start)).toMatchObject({ eyeLight: 100, lights: '#00baff', impact: null })
  settings.apply({ lights: '#99aa77', eyeLight: 40, lineLight: 'red', display: 'test', volume: 42 })
  settings.apply({ mode: 'standby' })
  const held = { lights: '#000000', eyeLight: 0, lineLight: 'off', display: '', volume: 0 }
  expect(robot.sample(start)).toMatchObject(held)
  settings.apply({ mode: 'custom', custom: profile })
  expect(robot.sample(start)).toMatchObject({ ...held, fps: 2, power: profile })
  const restored = new RobotSettings({ ...settings.stored })
  restored.apply({ mode: 'balanced' })
  expect(new PhysicalRobotAdapter(() => null, restored).sample(start)).toMatchObject({
    lights: '#99aa77',
    eyeLight: 40,
    lineLight: 'red',
    display: 'test',
    volume: 42,
  })
})
it('loads profiles of earlier versions without the values that no longer exist', () => {
  const settings = new RobotSettings({ mode: 'eco', battery: 40, obstacle: true, lineLight: 'white' })
  expect(settings).toMatchObject({ mode: 'eco', lineLight: 'off' })
  expect(settings).not.toHaveProperty('battery')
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

it('vibrates harder and longer for faster and harder impacts', async () => {
  const { rumble } = await import('../../packages/shared')
  expect(rumble({ speed: 0, strength: 0 })).toEqual({ level: 0.2, duration: 144 })
  expect(rumble({ speed: 0.5, strength: 0.5 })).toEqual({ level: 0.7, duration: 304 })
  expect(rumble({ speed: 1, strength: 1 })).toEqual({ level: 1, duration: 400 })
  expect(rumble({ speed: 2, strength: -1 })).toEqual({ level: 0.6, duration: 272 })
})

it('turns obstacle stops and knocks of the real robot into one impact each', async () => {
  // Fresh telemetry is measured against the real clock.
  const start = Date.now()
  const drive: Drive = {
    protocolVersion: 1,
    deviceId: 'cyberpi',
    robotId,
    messageId: randomUUID(),
    messageType: 'drive',
    timestamp: start,
    commandExpiration: start + TTL,
    sequence: 1,
    payload: { left: 0.5, right: 0.5, lease },
  }
  const session = {
    closed: false,
    late: () => false,
    battery: new Battery(),
    rtt: 5,
    hits: [] as { kind: 'obstacle' | 'bump'; power: number; shake: number }[],
    latest: { time: start, readings: { distance: 80 }, motors: [0, 0], state: 'ok' },
    drive: () => true,
    stop: () => true,
  }
  const robot = new PhysicalRobotAdapter(() => session as never, new RobotSettings())
  expect(robot.arm(lease)).toBe(true)
  expect(robot.drive(drive, start)).toBe(true)
  session.latest = { ...session.latest, readings: { distance: 15 } }
  robot.tick(start + 50)
  // Stopped by the server at 38 % power: 0.63 of the 60 % ceiling.
  expect(robot.sample(start + 50).impact).toMatchObject({
    kind: 'obstacle',
    speed: 0.63,
    strength: 0.63,
  })
  const first = robot.sample(start + 50).impact!.id
  // The robot's own report of the same stop, soon after and no harder, adds nothing.
  session.hits.push({ kind: 'obstacle', power: 38, shake: 0 })
  robot.tick(start + 100)
  expect(robot.sample(start + 100).impact!.id).toBe(first)
  // A harder knock does.
  session.hits.push({ kind: 'bump', power: 38, shake: 90 })
  robot.tick(start + 150)
  expect(robot.sample(start + 150).impact).toMatchObject({ kind: 'bump', speed: 0.63, strength: 0.9 })
  expect(session.hits).toEqual([])
  // Later, a light one counts again.
  session.hits.push({ kind: 'bump', power: 15, shake: 30 })
  robot.tick(start + 700)
  expect(robot.sample(start + 700).impact).toMatchObject({ kind: 'bump', speed: 0.25, strength: 0.3 })
})

it('turns encoder readings into ground speed only for programs that read them live', () => {
  // 60 revolutions a minute on a 64 mm tyre, whichever sign the motors report.
  expect(groundSpeed([60, -60], [30, 30])).toBe(0.2)
  expect(groundSpeed([60, 60], [-30, -30])).toBe(0.2)
  // On the spot the wheels cancel out, and one wheel alone moves the middle half as fast.
  expect(groundSpeed([60, 60], [30, -30])).toBe(0)
  expect(groundSpeed([60, 0], [30, 0])).toBe(0.1)
  const speed = (program: number, encoderSpeeds?: number[]) =>
    new PhysicalRobotAdapter(
      () =>
        ({
          closed: false,
          late: () => false,
          program,
          battery: new Battery(),
          latest: { time: 1000, readings: { encoderSpeeds }, motors: [30, 30], state: 'ok' },
        }) as never,
      new RobotSettings(),
    ).sample(1000).speed
  expect(speed(28, [60, -60])).toBe(0.2)
  // Older programs read a wheel only every few seconds, too old to show as live.
  expect(speed(27, [60, -60])).toBeNull()
  expect(speed(28)).toBeNull()
})
