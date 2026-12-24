import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import { Battery, chargeOf, chargeOfStep } from '../../apps/api/src/battery'
import { RobotSession } from '../../apps/api/src/link'

test('works the charge out from the voltage instead of the steps of CyberOS', () => {
  expect([3, 3.27, 3.61, 3.84, 4.2, 4.3].map(chargeOf)).toEqual([0, 0, 5, 50, 100, 100])
  // CyberOS says 30 % from 3.51 V, where the battery is nearly empty.
  expect(chargeOfStep(30)).toBe(4)
  expect([100, 90, 50, 10, 1].map(chargeOfStep)).toEqual([96, 84, 7, 2, 0])
  // No step of CyberOS, so left as it is.
  expect(chargeOfStep(84)).toBe(84)
  for (let v = 3.2; v < 4.25; v += 0.01) expect(chargeOf(v + 0.01)).toBeGreaterThanOrEqual(chargeOf(v))
})

test('ignores the voltage under load and trusts the charger about a full battery', () => {
  const battery = new Battery()
  expect(battery.percent).toBeNull()
  battery.read(3.84, 'idle', 0)
  expect(battery).toMatchObject({ percent: 50, charge: 'idle' })
  // The wheels pull the voltage down; it counts again three seconds after they stop.
  battery.motion([30, 30], 1000)
  battery.read(3.5, 'idle', 2000)
  expect(battery.percent).toBe(50)
  battery.motion([0, 0], 2500)
  battery.read(3.8, 'idle', 60000)
  expect(battery.volts).toBeCloseTo(3.8, 2)
  battery.read(4.25, 'charging', 120000)
  expect(battery).toMatchObject({ percent: 99, charge: 'charging' })
  battery.read(4.1, 'full', 180000)
  expect(battery.percent).toBe(100)
  // One missed reading does not end charging, the second one does.
  battery.read(null, 'idle', 181000)
  expect(battery.charge).toBe('full')
  battery.read(null, 'idle', 182000)
  expect(battery.charge).toBe('idle')
})

test('takes battery frames and corrects the percentage of older programs', () => {
  const socket = { destroyed: false, write: () => true }
  const open = (program: number) =>
    new RobotSession(randomUUID(), `robot${program}-test`, ['battery'], socket as never)
  const report = (seq: number, battery: string) =>
    ['T', seq, '-', '-', battery, ...Array(8).fill('-'), '0,0', 'ok', '0'].join('|')
  const old = open(28)
  expect(old.receive(report(1, '30'))).toBe(true)
  expect(old.latest?.readings.battery).toBe(4)
  expect(old.battery.charge).toBeNull()
  const session = open(29)
  expect(session.receive('B|1|3.84|1')).toBe(true)
  expect(session.receive(report(2, '-'))).toBe(true)
  expect(session.latest?.readings.battery).toBe(50)
  expect(session.battery.charge).toBe('charging')
  expect(session.receive('B|3|-|-')).toBe(true)
  expect(session.battery).toMatchObject({ volts: 3.84, charge: 'charging' })
  for (const bad of ['B|4|9.1|1', 'B|4|x|1', 'B|4|3.8|4', 'B|4|3.8']) {
    expect(session.receive(bad), bad).toBe(false)
  }
})
