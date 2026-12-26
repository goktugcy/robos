import { describe, expect, it } from 'vitest'
import type { Detection, TaskResult } from '@robos/protocol'
import { Autopilot } from '../../apps/api/src/autopilot'
import type { PhysicalRobotAdapter } from '../../apps/api/src/physical'
import { until } from '../robot'

// A pretend room for the assistant's tasks: a robot that turns and drives, one object in it, a
// distance sensor and a camera that see only what is in front. Nothing real moves.
class Room {
  heading = 0
  bearing = 100
  away = 150
  there = true
  analysis = true
  measures = true
  driven = [0, 0]
  pushes: number[][] = []
  private last = 0
  private get offset() {
    return ((this.bearing - this.heading + 540) % 360) - 180
  }
  autopilot = new Autopilot(
    {
      lease: 'x',
      threshold: 20,
      impact: null,
      halt: () => (this.last = 0),
      push: (left: number, right: number) => {
        this.pushes.push([left, right])
        const seconds = this.last ? (Date.now() - this.last) / 1000 : 0
        this.last = Date.now()
        const cm = Math.sign(left) * 60 * seconds
        if (left === right) {
          if (this.there && Math.abs(this.offset) < 20) this.away -= cm
          this.driven = this.driven.map((angle) => angle + (cm / (6.4 * Math.PI)) * 360)
        } else this.heading += Math.sign(left) * 240 * seconds
        return true
      },
      latest: () => ({
        readings: {
          distance: !this.measures
            ? undefined
            : this.there && Math.abs(this.offset) < 15
              ? this.away
              : 'outOfRange',
          orientation: [0, 0, ((((this.heading + 180) % 360) + 360) % 360) - 180],
          encoderAngles: this.driven,
        },
      }),
    } as unknown as PhysicalRobotAdapter,
    (result) => this.results.push(result),
    () =>
      this.analysis
        ? {
            time: Date.now(),
            objects:
              this.there && Math.abs(this.offset) < 30
                ? [{ label: 'Cup', x: 0.45 + this.offset / 60, w: 0.1, h: 0.2 } as Detection]
                : [],
          }
        : null,
  )
  results: TaskResult[] = []
  private timer = setInterval(() => this.autopilot.tick(Date.now()), 20)
  async ended(ms = 20000) {
    await until(async () => !!this.results.length, ms)
    clearInterval(this.timer)
    return this.results[0]
  }
}

describe.concurrent('what the robot goes on with by itself', () => {
  it.each(['time', 'permission', 'blind'])('ends exploring: %s', async (why) => {
    const room = new Room()
    room.there = false
    room.autopilot.allow(why === 'permission' ? 0.02 : 1)
    expect(room.autopilot.explore(why === 'time' ? 0.02 : undefined)).toBe(true)
    // One task at a time.
    expect(room.autopilot.approach('cup', false)).toBe(false)
    if (why === 'blind') room.measures = false
    expect(await room.ended()).toMatchObject({
      task: 'explore',
      end: why === 'blind' ? 'blind' : 'time',
    })
    expect(room.pushes.length).toBeGreaterThan(5)
    expect(!!room.autopilot.permission).toBe(why !== 'permission')
    // Without a distance it does not even start.
    room.measures = false
    room.autopilot.allow(1)
    expect(room.autopilot.explore()).toBe(false)
  })
  it('searches for something, turns to it and stops before it', async () => {
    const room = new Room()
    expect(room.autopilot.approach('cup', false)).toBe(false)
    room.autopilot.allow(5)
    expect(room.autopilot.approach('cup', false)).toBe(true)
    expect(await room.ended()).toMatchObject({ task: 'approach', end: 'reached' })
    expect(room.away).toBeGreaterThan(20)
    expect(room.away).toBeLessThan(45)
  }, 25000)
  it('follows it until stopped', async () => {
    const room = new Room()
    room.bearing = 0
    room.away = 60
    room.autopilot.allow(5)
    room.autopilot.approach('cup', true)
    await until(async () => room.away < 42)
    room.bearing = 40
    room.away = 100
    await until(async () => room.away < 60, 15000)
    expect(room.results).toEqual([])
    room.autopilot.cancel()
    expect((await room.ended()).end).toBe('stopped')
    const { length } = room.pushes
    await new Promise((done) => setTimeout(done, 800))
    expect(room.pushes).toHaveLength(length)
  }, 25000)
  it('gives up without the object or the analysis', async () => {
    const [empty, dark] = [new Room(), new Room()]
    empty.there = dark.analysis = false
    for (const { autopilot } of [empty, dark]) {
      autopilot.allow(5)
      autopilot.approach('cup', false)
    }
    expect((await dark.ended()).end).toBe('blind')
    expect(dark.pushes).toEqual([])
    expect((await empty.ended(60000)).end).toBe('lost')
  }, 65000)
})
