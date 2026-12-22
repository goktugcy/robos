import { expect, it } from 'vitest'
import { measurements, registration, staleMs } from '@robos/protocol'
import { CyberPiAdapter } from '../../apps/api/src/adapters'

it('accepts bounded device readings and rejects malformed groups or a camera claiming controller sensors', () => {
  for (const invalid of [
    { orientation: [91, 0, 0] },
    { acceleration: [1, 2] },
    { gyro: [0, 0, 501] },
    { inputs: [true, true, 1, false, false, false, false] },
    { encoderSpeeds: [0, Infinity] },
    { encoderAngles: [0, 0, 0] },
    { loudness: -1 },
    { motor: true },
    { distance: 'unknown' },
  ])
    expect(measurements.safeParse(invalid).success).toBe(false)
  const info = {
    protocolVersion: 1,
    firmware: 'test',
    model: 'cyberpi',
    capabilities: measurements.keyof().options,
  }
  expect(registration.safeParse(info).success).toBe(true)
  expect(registration.safeParse({ ...info, capabilities: ['gyro', 'gyro'] }).success).toBe(false)
  expect(
    registration.safeParse({ ...info, model: 'cams3', capabilities: ['jpeg', 'gyro'] }).success,
  ).toBe(false)
})

it('tracks actual arrival times, limits history and clears missing and stale data', () => {
  const device = new CyberPiAdapter('fixture', 'cyberpi', ['light', 'distance'])
  const now = 100000
  expect(device.report({ distance: 300 }, now)).toBe(false)
  expect(device.report({ gyro: [0, 0, 0] }, now)).toBe(false)
  for (let i = 0; i < 250; i++) {
    expect(device.report({ light: 0, distance: 21 }, now + i * 250 - 20, now + i * 250)).toBe(true)
  }
  const end = now + 62500
  expect(device.report({ distance: 'outOfRange' }, end)).toBe(true)
  const state = device.status(end)
  expect(state.monitor?.hz).toBe(4)
  expect(state.monitor?.history).toHaveLength(60)
  expect(state.readings).toEqual({ distance: 'outOfRange' })
  expect(device.status(end + staleMs)).toMatchObject({
    online: false,
    readings: {},
    monitor: { hz: null },
  })
  expect(device.status(end + 60000).monitor?.history).toEqual([])
})
