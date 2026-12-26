import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { HomeMap } from '@robos/protocol'
import { createServer } from '@robos/api'
import { TestCamera } from '../camera'
import { pairRobot, until } from '../robot'
import { fixture } from '../vision-fixture'
import { Mapper, compose, from, relax, type Sight } from '../../apps/api/src/map'

// A pretend home for the mapper: two rooms on a corridor, in centimetres, and a robot whose wheels
// and gyro measure a little wrong, as real ones do. Its camera knows a place again when it is near
// and faces the same way, but not every time.
const radians = Math.PI / 180
type Wall = [x1: number, y1: number, x2: number, y2: number]
const walls: Wall[] = [
  [0, 0, 700, 0],
  [700, 0, 700, 450],
  [700, 450, 0, 450],
  [0, 450, 0, 0],
  // The rooms above the corridor, each with a door of 80 cm.
  [0, 300, 130, 300],
  [210, 300, 480, 300],
  [560, 300, 700, 300],
  [350, 0, 350, 300],
]
const route = [
  [170, 380],
  [170, 200],
  [70, 70],
  [270, 70],
  [270, 220],
  [170, 230],
  [170, 380],
  [520, 380],
  [520, 220],
  [420, 80],
  [630, 80],
  [630, 230],
  [520, 230],
  [520, 380],
  [60, 380],
]
class Home {
  x = 60
  y = 380
  heading = 0
  time = 1_800_000_000_000
  angles = [500, 500]
  gyro = 37
  seen = new Map<number, [number, number, number]>()
  views = true
  constructor(
    public mapper: Mapper,
    private seed: number,
    private wheel = 1.04,
    private turn = 1.015,
  ) {}
  chance() {
    this.seed = (this.seed * 16807) % 2147483647
    return this.seed / 2147483647
  }
  private range() {
    const dx = Math.cos(this.heading * radians),
      dy = Math.sin(this.heading * radians)
    let nearest = Infinity
    for (const [x1, y1, x2, y2] of walls) {
      const ex = x2 - x1,
        ey = y2 - y1,
        det = ex * dy - ey * dx
      if (Math.abs(det) < 1e-9) continue
      const along = (ex * (y1 - this.y) - ey * (x1 - this.x)) / det,
        at = (dx * (y1 - this.y) - dy * (x1 - this.x)) / det
      if (along > 0 && at >= 0 && at <= 1) nearest = Math.min(nearest, along)
    }
    return nearest
  }
  sight(): Sight | null {
    if (!this.views) return null
    const matches = [...this.seen]
      .map(([id, [x, y, heading]]) => ({
        id,
        away: Math.hypot(x - this.x, y - this.y),
        turn: ((((this.heading - heading + 180) % 360) + 360) % 360) - 180,
      }))
      .filter((m) => m.away < 45 && Math.abs(m.turn) < 25 && this.chance() < 0.7)
      .sort((a, b) => a.away - b.away)
      .slice(0, 8)
      .map(({ id, turn }) => ({ id, turn: turn + this.chance() * 4 - 2, count: 50, scale: 1 }))
    return { view: 'v', corners: 200, matches }
  }
  // Drives and turns in reports of 200 ms, and looks when the mapper wants to.
  step(cm: number, degrees: number) {
    this.time += 200
    this.heading += degrees
    this.x += cm * Math.cos(this.heading * radians)
    this.y += cm * Math.sin(this.heading * radians)
    const spin = (degrees * radians * 12) / 2
    this.angles = [cm + spin, cm - spin].map(
      (way, i) => this.angles[i] + (Math.abs(way) / (6.4 * Math.PI)) * 360 * this.wheel,
    )
    this.gyro += degrees * this.turn + 0.004
    const distance = this.range()
    this.mapper.report({
      time: this.time,
      angles: this.angles,
      motors: [cm + spin, cm - spin].map((way) => Math.sign(way) * 20),
      heading: ((((this.gyro + 180) % 360) + 360) % 360) - 180,
      distance: distance > 300 ? 'outOfRange' : distance + this.chance() * 2 - 1,
    })
    if (!this.mapper.curious) return
    const id = this.mapper.look(this.time, this.sight(), [])
    if (id !== null) this.seen.set(id, [this.x, this.y, this.heading])
  }
  go(x: number, y: number) {
    for (;;) {
      const away = Math.hypot(x - this.x, y - this.y)
      if (away < 5) return
      const wanted = Math.atan2(y - this.y, x - this.x) / radians
      const turn = ((((wanted - this.heading + 180) % 360) + 360) % 360) - 180
      if (Math.abs(turn) > 12) this.step(0, Math.sign(turn) * 10)
      else this.step(Math.min(5, away), turn)
    }
  }
  round() {
    for (const [x, y] of route) this.go(x, y)
  }
  // How far the map's position is from the true one. The map began at the first place.
  error() {
    const { pose } = this.mapper.state(true)
    return pose ? Math.hypot(pose.x - (this.x - 60), pose.y - (this.y - 380)) : Infinity
  }
}
const started = (home: Home) => {
  home.step(0, 0)
  home.mapper.recording = true
  return home
}

it('puts movements together and apart', () => {
  const a: [number, number, number] = [10, 20, 90]
  const [x, y, heading] = compose(a, [5, 2, 10])
  expect([x, y, heading].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([8, 25, 100])
  from(a, compose(a, [5, 2, 10])).forEach((v, i) => expect(v).toBeCloseTo([5, 2, 10][i]))
})
it('spreads what does not agree over a loop', () => {
  // Three steps of 10 that should end where they began, with a sure link back.
  const steps = [0, 1, 2].map((a) => ({ a, b: a + 1, wanted: 10, weight: 1 }))
  const x = relax([0, 10, 20, 30], [...steps, { a: 0, b: 3, wanted: 0, weight: 1e6 }])
  x.forEach((v) => expect(v).toBeCloseTo(0, 3))
  const [, , , last] = relax([0, 0, 0, 0], [...steps, { a: 0, b: 3, wanted: 24, weight: 1 / 3 }])
  expect(last).toBeCloseTo(27)
})
it.each([1, 2, 3, 4, 5, 6])('keeps the home in shape over many rounds: %i', (seed) => {
  const home = started(new Home(new Mapper(), seed * 7919))
  const blind = started(new Home(new Mapper(), seed * 7919))
  blind.views = false
  for (let i = 0; i < 6; i++) {
    home.round()
    blind.round()
  }
  expect(home.error()).toBeLessThan(60)
  // Without the camera the drift only grows.
  expect(blind.error()).toBeGreaterThan(200)
  const { area, spots, recognised } = home.mapper.state(true)
  expect(recognised).toBeGreaterThan(20)
  // Known places are not mapped over and over.
  expect(spots).toBeLessThan(300)
  const square = (x: number, y: number) =>
    area!.rows[Math.floor((y - 380 - area!.y) / 10)]?.[Math.floor((x - 60 - area!.x) / 10)]
  // Free where it drove, give or take a square.
  for (const [x, y] of route)
    expect([-10, 0, 10].flatMap((a) => [-10, 0, 10].map((b) => square(x + a, y + b)))).toContain(' ')
  // Without walls nobody would need it: some of the outer ones are there, and none is far off.
  expect(area!.rows.join('').split('#').length).toBeGreaterThan(60)
  expect(area!.rows[0].length).toBeLessThan(85)
  expect(area!.rows.length).toBeLessThan(60)
})
it('finds itself again after a restart, and only with two views that agree', () => {
  const home = started(new Home(new Mapper(), 7919))
  home.round()
  expect(home.mapper.name('Kitchen')).toBeGreaterThan(0)
  const kept = JSON.parse(JSON.stringify(home.mapper.kept))
  const mapper = (home.mapper = new Mapper(kept))
  expect(mapper.state(true)).toMatchObject({ lost: true, pose: null, recording: false })
  expect(mapper.name('Nowhere')).toBeNull()
  mapper.recording = true
  home.step(0, 0)
  const { spots } = mapper.state(true)
  // A single look at a place that looks alike.
  mapper.look(home.time, { view: '', corners: 200, matches: [{ id: 1, count: 40, turn: 0, scale: 1 }] })
  expect(mapper.state(true)).toMatchObject({ lost: true, spots })
  home.round()
  expect(mapper.state(true).lost).toBe(false)
  expect(home.error()).toBeLessThan(80)
  expect(mapper.state(true).places).toMatchObject([{ name: 'Kitchen' }])
})
it('knows that the robot was switched off, and starts anew when erased', () => {
  const home = started(new Home(new Mapper(), 7919))
  home.go(170, 380)
  expect(home.mapper.state(true).lost).toBe(false)
  home.angles = [0, 0]
  home.gyro = 0
  home.step(0, 0)
  expect(home.mapper.state(true).lost).toBe(true)
  home.mapper.clear()
  expect(home.mapper.state(true)).toMatchObject({ lost: false, spots: 0, area: null, places: [] })
  // Damaged or older data is no reason to fail.
  expect(new Mapper({ spots: 'x' }).state(true).spots).toBe(0)
})
it('is not moved by one wrong view while it knows where it is', () => {
  const home = started(new Home(new Mapper(), 7919))
  home.round()
  const before = home.error()
  const sight = { view: '', corners: 200, matches: [{ id: 12, count: 90, turn: 0, scale: 1 }] }
  home.mapper.recording = false
  home.mapper.look(home.time, sight)
  expect(home.error()).toBe(before)
})
it('remembers furniture seen more than once, and no people', () => {
  const home = started(new Home(new Mapper(), 7919))
  const box = { x: 0, y: 0, w: 0.5, h: 0.5, trackId: 'a' }
  const seen = [
    { ...box, label: 'couch', score: 0.9 },
    { ...box, label: 'person', score: 0.9 },
    { ...box, label: 'tv', score: 0.4 },
  ]
  home.mapper.look(home.time, home.sight(), seen)
  for (let i = 0; i < 8; i++) home.step(5, 0)
  home.mapper.look(home.time, { view: '', corners: 200, matches: [] }, seen)
  expect(home.mapper.state(true).things).toMatchObject([{ label: 'couch' }])
})
it('maps what a real connection reports, for drivers only, and keeps it over a restart', async () => {
  const worker = await fixture()
  vi.stubEnv('ROBOS_VISION_URL', worker.url)
  vi.stubEnv('VISION_SECRET', worker.secret)
  const data = mkdtempSync(join(tmpdir(), 'robos-map-'))
  const open = () =>
    createServer({
      data,
      quiet: true,
      camera: new TestCamera(),
      robot: { host: '127.0.0.1', port: 0 },
    })
  let app = await open()
  let origin = await app.listen({ host: '127.0.0.1', port: 0 })
  let cookie = ''
  const api = (path: string, body?: unknown, method = body ? 'POST' : 'GET', as = cookie) =>
    fetch(origin + '/api/v1' + path, {
      method,
      body: body ? JSON.stringify(body) : undefined,
      headers: { cookie: as, origin, ...(body ? { 'content-type': 'application/json' } : {}) },
    })
  const map = async () => (await (await api('/map')).json()) as HomeMap
  let robot: Awaited<ReturnType<typeof pairRobot>> | undefined
  try {
    const password = randomUUID()
    const signUp = await api('/auth/register', { name: 'robot', password })
    cookie = signUp.headers.get('set-cookie')!.split(';')[0]
    await api('/auth/users', { name: 'other', password, role: 'viewer' })
    const viewer = (await api('/auth/login', { name: 'other', password })).headers
      .get('set-cookie')!
      .split(';')[0]
    robot = await pairRobot(async (path, body) => (await api(path, body)).json(), undefined, true)
    expect((await api('/map', undefined, 'GET', '')).status).toBe(401)
    expect((await api('/map', undefined, 'GET', viewer)).status).toBe(200)
    expect((await api('/map/record', { on: true }, 'POST', viewer)).status).toBe(403)
    expect((await api('/map', undefined, 'DELETE', viewer)).status).toBe(403)
    expect((await api('/map/places', { name: 'Hall' })).status).toBe(409)
    expect((await api('/map/record', { on: true })).status).toBe(200)
    // It never drives without the permission.
    expect((await api('/map/roam', {})).status).toBe(409)
    // Pushed along: the wheels turn, and the map follows.
    const push = setInterval(() => (robot!.angles = robot!.angles.map((a) => a + 60)), 100)
    await until(async () => (await map()).spots >= 3)
    clearInterval(push)
    await until(async () => worker.views.size === (await map()).spots)
    const before = await map()
    expect(before).toMatchObject({ recording: true, lost: false, sees: true })
    expect(before.pose!.x).toBeGreaterThan(40)
    expect(before.area!.rows.join('')).toContain('#')
    expect((await api('/map/places', { name: 'Hall' })).status).toBe(200)
    expect((await api('/map/places', { name: ' ' })).status).toBe(400)
    const [{ id }] = (await map()).places
    expect((await api('/map/places/' + id, { name: 'Kitchen' }, 'PUT', viewer)).status).toBe(403)
    expect((await api('/map/places/' + id, { name: 'Kitchen' }, 'PUT')).status).toBe(200)
    expect((await api('/map/places/999', undefined, 'DELETE')).status).toBe(404)
    robot.close()
    await app.close()
    app = await open()
    origin = await app.listen({ host: '127.0.0.1', port: 0 })
    expect(await map()).toMatchObject({
      recording: false,
      lost: true,
      pose: null,
      places: [{ id, name: 'Kitchen' }],
    })
    expect((await map()).spots).toBeGreaterThanOrEqual(before.spots)
    expect((await api('/map', undefined, 'DELETE')).status).toBe(200)
    expect(await map()).toMatchObject({ spots: 0, lost: false, area: null, places: [] })
  } finally {
    robot?.close()
    await app.close()
    worker.close()
    vi.unstubAllEnvs()
    rmSync(data, { recursive: true, force: true })
  }
}, 30000)
