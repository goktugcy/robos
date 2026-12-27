import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Detection, TaskResult } from '@robos/protocol'
import { Autopilot } from '../../apps/api/src/autopilot'
import type { PhysicalRobotAdapter } from '../../apps/api/src/physical'

// A pretend room for the assistant's tasks, in centimetres: walls, things in it and a robot that is
// moved by its wheels. As the real one it reports five times a second, brakes by itself and shakes
// while it drives, and its camera shows what was there a moment ago. Time is pretended as well.
type Thing = { x: number; y: number; radius: number; label?: string; hidden?: boolean }
const threshold = 20
const radians = Math.PI / 180
class Room {
  x = 60
  y = 60
  heading = 0
  width = 300
  height = 250
  things: Thing[] = []
  analysis = true
  measures = true
  reports = true
  // Milliseconds between two reports.
  every = 200
  held = false
  slips = false
  angles = [0, 0]
  // Where it has been, how often the wheels stood still, and the fastest wheel.
  cells = new Set<string>()
  path = 0
  stops = 0
  fastest = 0
  touched = 0
  pushes: [number, number][] = []
  results: TaskResult[] = []
  private wheels = [0, 0]
  private deadline = 0
  private knocks = 0
  private report = { time: 0, readings: {} as Record<string, unknown> }
  private pictures: { time: number; objects: Detection[] }[] = []
  // The nearest thing within the beam. The sensor does not see what is hidden, too low for it.
  private range() {
    let nearest = 300
    for (let beam = -10; beam <= 10; beam += 5) {
      const dx = Math.cos((this.heading + beam) * radians),
        dy = Math.sin((this.heading + beam) * radians)
      nearest = Math.min(
        nearest,
        dx > 0 ? (this.width - this.x) / dx : dx < 0 ? -this.x / dx : 300,
        dy > 0 ? (this.height - this.y) / dy : dy < 0 ? -this.y / dy : 300,
      )
      for (const thing of this.things) {
        if (thing.hidden) continue
        const along = (thing.x - this.x) * dx + (thing.y - this.y) * dy,
          aside = Math.abs((thing.x - this.x) * dy - (thing.y - this.y) * dx)
        if (along > 0 && aside < thing.radius) nearest = Math.min(nearest, along - thing.radius)
      }
    }
    return nearest
  }
  bearing(thing: Thing) {
    const angle = Math.atan2(thing.y - this.y, thing.x - this.x) / radians - this.heading
    return ((((angle + 180) % 360) + 360) % 360) - 180
  }
  away = (thing: Thing) => Math.hypot(thing.x - this.x, thing.y - this.y) - thing.radius
  // What the camera sees right in front of the robot, at the lower edge of the picture.
  below: string | null = null
  private see() {
    if (this.below)
      return [{ label: this.below, score: 0.9, trackId: 'b', x: 0.2, y: 0.7, w: 0.6, h: 0.3 }]
    return this.things.flatMap((thing): Detection[] => {
      const angle = this.bearing(thing)
      if (!thing.label || Math.abs(angle) > 30) return []
      const w = Math.min(1, (thing.radius * 2) / this.away(thing))
      const x = Math.max(0, 0.5 + angle / 60 - w / 2)
      return [{ label: thing.label, score: 0.9, trackId: 'a', x, y: 0.4, w, h: 0.2 }]
    })
  }
  // The pretend brake of the server and the robot's own.
  private blocked = () => (this.report.readings.distance as number) <= threshold
  private robot = {
    lease: 'x' as string | null,
    threshold,
    impact: null as { id: number; kind: string } | null,
    halt: () => {
      if (this.wheels[0] || this.wheels[1]) this.stops++
      this.wheels = [0, 0]
    },
    push: (left: number, right: number, now: number) => {
      if (left + right > 0 && this.blocked()) return false
      this.pushes.push([left, right])
      this.fastest = Math.max(this.fastest, Math.abs(left), Math.abs(right))
      this.wheels = [left, right]
      this.deadline = now + 300
      return true
    },
    latest: () => this.report,
  }
  autopilot = new Autopilot(
    this.robot as unknown as PhysicalRobotAdapter,
    (result) => this.results.push(result),
    // Analysing takes a while, so the newest result shows the past.
    () => (this.analysis && this.pictures.findLast(({ time }) => time <= Date.now() - 150)) || null,
  )
  constructor() {
    this.sense()
  }
  private sense() {
    const distance = this.range()
    this.report = {
      time: Date.now(),
      readings: {
        distance: this.measures ? (distance >= 300 ? 'outOfRange' : distance) : undefined,
        orientation: [0, 0, ((((this.heading + 180) % 360) + 360) % 360) - 180],
        encoderAngles: this.angles.map(Math.round),
      },
    }
  }
  private move(seconds: number) {
    if (Date.now() > this.deadline) this.wheels = [0, 0]
    if (this.held) return
    // Below a little power the wheels stand.
    const [left, right] = this.wheels.map((v) => (Math.abs(v) < 0.02 ? 0 : Math.sign(v) * 8 + v * 60))
    const ahead = ((left + right) / 2) * seconds
    const x = this.x + ahead * Math.cos(this.heading * radians),
      y = this.y + ahead * Math.sin(this.heading * radians)
    const inside = x > 6 && y > 6 && x < this.width - 6 && y < this.height - 6
    const hits = this.things.some((t) => Math.hypot(t.x - x, t.y - y) < t.radius + 6)
    if (inside && !hits) {
      this.path += Math.abs(ahead)
      ;[this.x, this.y] = [x, y]
    } else {
      this.touched++
      if (!this.slips) return
    }
    this.angles = [left, right].map((v, i) => this.angles[i] + ((v * seconds) / (6.4 * Math.PI)) * 360)
    if (!hits) this.heading += (((left - right) * seconds) / 12) * (180 / Math.PI)
    this.cells.add(Math.floor(this.x / 50) + ':' + Math.floor(this.y / 50))
  }
  // Lets time pass until something is true. False when it does not come true.
  run(seconds: number, done = () => this.results.length > 0) {
    for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
      vi.setSystemTime(Date.now() + 25)
      const now = Date.now()
      this.move(0.025)
      if (this.reports && now % this.every < 25) {
        this.sense()
        if (this.wheels[0] || this.wheels[1]) this.robot.impact = { id: ++this.knocks, kind: 'bump' }
      }
      if (now % 125 < 25) this.pictures.push({ time: now, objects: this.see() })
      this.autopilot.tick(now)
      if (done()) return true
    }
    return false
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: 1_800_000_000_000 })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})
// Every run is another drive, so each rule holds for many of them.
const drives = Array.from({ length: 20 }, (_, i) => i + 1)
function chance(seed: number) {
  vi.spyOn(Math, 'random').mockImplementation(() => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  })
}

describe('driving around', () => {
  it.each(drives)(
    'covers a furnished room without a stop for minutes, shaken all the way: %i',
    (seed) => {
      chance(seed * 7919)
      const room = new Room()
      room.things = [
        { x: 150, y: 120, radius: 18 },
        { x: 240, y: 60, radius: 12 },
      ]
      room.autopilot.allow(5)
      expect(room.autopilot.explore()).toBe(true)
      // One task at a time.
      expect(room.autopilot.approach('cup', false)).toBe(false)
      expect(room.run(290)).toBe(false)
      expect(room.path).toBeGreaterThan(2500)
      expect(room.cells.size).toBeGreaterThan(14)
      expect(room.fastest).toBeGreaterThan(0.45)
      expect(room.fastest).toBeLessThanOrEqual(0.5)
      expect(room.run(15)).toBe(true)
      expect(room.results).toEqual([{ task: 'explore', meters: expect.any(Number), end: 'time' }])
      expect(room.results[0].meters).toBeGreaterThan(20)
      expect(room.autopilot.permission).toBeNull()
    },
  )
  it('drives long ways in one go', () => {
    chance(5)
    const room = new Room()
    room.width = 5000
    room.height = 5000
    ;[room.x, room.y] = [2500, 2500]
    room.autopilot.allow(1)
    room.autopilot.explore()
    room.run(30)
    expect(room.stops).toBe(0)
    expect(room.path).toBeGreaterThan(600)
  })
  it.each([
    ['carpet', false],
    ['cat', true],
  ])('goes around what is close ahead, but drives over a carpet: %s', (below, around) => {
    chance(5)
    const room = new Room()
    room.width = 5000
    room.height = 5000
    ;[room.x, room.y] = [2500, 2500]
    room.below = below
    room.autopilot.allow(1)
    room.autopilot.explore()
    room.run(30)
    expect(room.path < 600).toBe(around)
  })
  it('ends after the given time and keeps the permission', () => {
    const room = new Room()
    room.autopilot.allow(5)
    room.autopilot.explore(0.5)
    expect(room.run(32)).toBe(true)
    expect(room.results[0].end).toBe('time')
    expect(room.autopilot.permission).toMatchObject({ task: null, moving: false })
  })
  it.each([false, true])('gets away from what the sensor does not see, wheels slipping: %s', (slips) => {
    for (const seed of drives) {
      chance(seed * 104729)
      const room = new Room()
      room.slips = slips
      room.things = [{ x: 150, y: 60, radius: 15, hidden: true }]
      room.autopilot.allow(5)
      room.autopilot.explore()
      expect(room.run(20, () => room.touched > 0)).toBe(true)
      expect(
        room.run(slips ? 15 : 3, () => room.pushes.at(-1)![0] < 0 && room.pushes.at(-1)![1] < 0),
      ).toBe(true)
      room.run(8, () => false)
      expect(room.away(room.things[0])).toBeGreaterThan(8)
      expect(room.results).toEqual([])
    }
  })
  it('gives up when something holds it, and never pushes for long', () => {
    const room = new Room()
    room.held = true
    room.autopilot.allow(5)
    room.autopilot.explore()
    expect(room.run(40)).toBe(true)
    expect(room.results[0]).toEqual({ task: 'explore', meters: 0, end: 'stuck' })
  })
  it('gives up where there is no room', () => {
    const room = new Room()
    room.width = room.height = 30
    ;[room.x, room.y] = [15, 15]
    room.run(0.5)
    room.autopilot.allow(5)
    room.autopilot.explore()
    expect(room.run(90)).toBe(true)
    expect(room.results[0].end).toBe('stuck')
    expect(room.pushes.every(([left, right]) => left + right <= 0)).toBe(true)
  })
  it('stands while no reports come, and ends without a distance', () => {
    const room = new Room()
    room.autopilot.allow(5)
    room.autopilot.explore()
    room.run(2)
    room.reports = false
    room.run(0.8)
    const { length } = room.pushes
    room.run(0.5)
    expect(room.pushes).toHaveLength(length)
    room.reports = true
    room.run(1)
    expect(room.pushes.length).toBeGreaterThan(length)
    room.measures = false
    expect(room.run(3)).toBe(true)
    expect(room.results[0].end).toBe('blind')
    // Without a distance it does not even start.
    expect(room.autopilot.explore()).toBe(false)
  })
  it('bends away from a thing that only the camera sees', () => {
    const room = new Room()
    room.width = room.height = 5000
    ;[room.x, room.y] = [2500, 2500]
    vi.spyOn(room as unknown as { see: () => Detection[] }, 'see').mockReturnValue([
      { label: 'chair', score: 0.9, trackId: 'a', x: 0.45, y: 0.3, w: 0.4, h: 0.65 },
    ])
    room.autopilot.allow(5)
    room.autopilot.explore()
    room.run(3)
    const [left, right] = room.pushes.at(-1)!
    expect(left).toBeLessThan(right)
    expect(right).toBeLessThan(0.4)
  })
})

describe('going to something', () => {
  const cup = (x: number, y: number): Thing => ({ x, y, radius: 5, label: 'Cup' })
  it.each(drives)('finds it, drives there and stops before it: %i', (seed) => {
    chance(seed * 7919)
    const room = new Room()
    expect(room.autopilot.approach('cup', false)).toBe(false)
    room.heading = seed * 18
    room.things = [cup(200, 170)]
    room.autopilot.allow(5)
    expect(room.autopilot.approach('cup', false)).toBe(true)
    expect(room.run(60)).toBe(true)
    expect(room.results[0]).toMatchObject({ task: 'approach', end: 'reached' })
    expect(room.away(room.things[0])).toBeGreaterThan(15)
    expect(room.away(room.things[0])).toBeLessThan(45)
    expect(room.touched).toBe(0)
  })
  it.each(drives)('follows it while it walks around, until stopped: %i', (seed) => {
    chance(seed * 7919)
    const room = new Room()
    // Every third time the network holds the reports back.
    if (seed % 3 === 0) room.every = 400
    room.width = room.height = 1000
    ;[room.x, room.y] = [500, 100]
    room.heading = 60
    const person = { ...cup(500, 200), radius: 12, label: 'person' }
    room.things = [person]
    room.autopilot.allow(5)
    room.autopilot.approach('person', true)
    // About 20 cm a second around a circle.
    const start = Date.now()
    let farthest = 0
    room.run(80, () => {
      const angle = ((Date.now() - start) / 1000) * 0.08 * (seed % 2 ? 1 : -1)
      person.x = 500 + 250 * Math.sin(angle)
      person.y = 450 - 250 * Math.cos(angle)
      if (Date.now() - start > 10000) farthest = Math.max(farthest, room.away(person))
      return room.results.length > 0
    })
    expect(room.results).toEqual([])
    expect(farthest).toBeLessThan(150)
    expect(room.touched).toBe(0)
    room.autopilot.cancel()
    expect(room.results[0].end).toBe('stopped')
    const { length } = room.pushes
    room.run(2, () => false)
    expect(room.pushes).toHaveLength(length)
  })
  it('gives up without the object or the analysis', () => {
    const room = new Room()
    room.autopilot.allow(15)
    room.autopilot.approach('cup', false)
    expect(room.run(240)).toBe(true)
    expect(room.results[0].end).toBe('lost')
    const dark = new Room()
    dark.analysis = false
    dark.autopilot.allow(5)
    dark.autopilot.approach('cup', false)
    expect(dark.run(5)).toBe(true)
    expect(dark.results[0].end).toBe('blind')
    expect(dark.pushes).toEqual([])
  })
})

describe('a single movement', () => {
  it('goes on although the robot shakes, and ends when the wheels are held', async () => {
    const room = new Room()
    room.autopilot.allow(1)
    const done = room.autopilot.run({ direction: 'forward', amount: 40 })!
    room.run(4, () => !room.autopilot.permission!.moving)
    expect(await done).toMatchObject({ end: 'done' })
    room.held = true
    const held = room.autopilot.run({ direction: 'left', amount: 90 })!
    room.run(4, () => !room.autopilot.permission!.moving)
    expect(await held).toMatchObject({ end: 'stuck' })
  })
})
