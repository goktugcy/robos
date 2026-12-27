import { afterEach, beforeEach, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from '@robos/api'
import type { ActivityDetail, ActivityPage, State } from '@robos/protocol'
import { doing, Journal } from '../../apps/api/src/journal'
import { database } from '../../packages/database'

const dayMs = 86400000
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'robos-telemetry-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const state = (change: Record<string, unknown> = {}) =>
  ({
    robot: { online: true },
    power: {},
    owner: null,
    autopilot: null,
    charge: 'idle',
    battery: 80,
    distance: 120,
    impact: null,
    ...change,
  }) as unknown as State

test('names what the robot does, the most telling first', () => {
  expect(doing(state({ robot: { online: false }, owner: 'Ada' }))).toBeNull()
  expect(doing(state())).toBe('idle')
  expect(doing(state({ power: { rest: true } }))).toBe('standby')
  expect(doing(state({ power: { rest: true }, charge: 'full' }))).toBe('charge')
  expect(doing(state({ owner: 'Ada', charge: 'charging' }))).toBe('drive')
  expect(doing(state({ owner: 'Ada', autopilot: { until: 1 } }))).toBe('ai')
})

test('divides the time into activities, sums them up and erases them', async () => {
  const store = await database(join(dir, 'test.sqlite'))
  const errors: unknown[] = []
  const journal = new Journal(store, (err) => errors.push(err))
  let now = 1_700_000_000_000
  async function run(
    seconds: number,
    change: Record<string, unknown> = {},
    speed: number | null = null,
  ) {
    for (let i = 0; i < seconds; i++, now += 1000) {
      journal.moved(speed, now)
      journal.tick(state(change), now)
      if (change.robot === undefined) await store.sample(now, { time: now, distance: i })
    }
  }
  try {
    await run(100)
    await run(30, { owner: 'Ada', battery: 80, distance: 60 }, 0.2)
    await run(30, { owner: 'Ada', battery: 78, distance: 14, impact: { id: 5 } }, 0.4)
    // Too short to keep, and the drive after it is one of its own.
    await run(10)
    await run(5, { owner: 'Ada' }, 0)
    // A short loss of the connection does not divide standby.
    await run(70, { power: { rest: true } })
    await run(15, { robot: { online: false } })
    await run(70, { power: { rest: true } })
    await run(40, { robot: { online: false } })
    await journal.stop()
    const { activities, more } = await store.activities(now)
    expect(more).toBe(false)
    expect(activities.map((a) => [a.kind, (a.end - a.start) / 1000])).toEqual([
      ['standby', 154],
      ['drive', 4],
      ['drive', 59],
      ['idle', 99],
    ])
    expect(activities[2]).toMatchObject({
      who: 'Ada',
      battery: [80, 78],
      top: 0.4,
      nearest: 14,
      impacts: 1,
    })
    expect(activities[2]!.meters).toBeGreaterThan(17)
    expect(activities[2]!.meters).toBeLessThan(18.5)
    expect((await store.activities(now, 'idle')).activities).toHaveLength(1)
    expect((await store.activities(activities[1]!.start)).activities).toHaveLength(2)

    const drive = activities[2]!.id
    expect((await store.activity(drive))!.samples).toHaveLength(60)
    await store.eraseActivity(drive)
    expect(await store.activity(drive)).toBeNull()
    expect((await store.activity(activities[3]!.id))!.samples).toHaveLength(100)
    await store.eraseTelemetry()
    expect((await store.activities(now)).activities).toEqual([])
    expect(errors).toEqual([])
  } finally {
    store.close()
  }
})

test('keeps a drive of three looks, also when they come a little early', async () => {
  const kept: string[] = []
  const saveActivity = async ({ id, kind }: { id: number | null; kind: string }) => id ?? kept.push(kind)
  const journal = new Journal({ saveActivity }, () => {})
  for (const ms of [0, 1000, 1999]) journal.tick(state({ owner: 'Ada' }), 1_700_000_000_000 + ms)
  await journal.stop()
  expect(kept).toEqual(['drive'])
  // Two looks are a second of driving, which is not worth a line.
  for (const ms of [5000, 6001]) journal.tick(state({ owner: 'Ada' }), 1_700_000_000_000 + ms)
  await journal.stop()
  expect(kept).toEqual(['drive'])
})

test('thins what is a day old, but not drives, and keeps nothing beyond 90 days', async () => {
  const store = await database(join(dir, 'test.sqlite'))
  const facts = { who: null, battery: null, meters: 0, top: null, nearest: null, impacts: 0 }
  const now = 28_333_334 * 60000
  async function add(kind: 'drive' | 'idle' | null, start: number, minutes: number) {
    for (let t = start; t < start + minutes * 60000; t += 5000) await store.sample(t, { time: t })
    if (!kind) return 0
    return store.saveActivity({ id: null, kind, start, end: start + minutes * 60000 - 1, ...facts })
  }
  const count = async (id: number) => (await store.activity(id))?.samples.length ?? null
  try {
    const ancient = await add('drive', now - 91 * dayMs, 2)
    const old = await add('drive', now - 80 * dayMs, 5)
    const rest = await add('idle', now - 2 * dayMs, 5)
    await add(null, now - 2 * dayMs + 600000, 5)
    const recent = await add('idle', now - 3600000, 5)
    await store.prune(now)
    expect(await count(ancient)).toBeNull()
    expect(await count(old)).toBe(60)
    expect(await count(rest)).toBe(5)
    expect(await count(recent)).toBe(60)
    expect(await store.history()).toHaveLength(125)
    // A day later the recent one follows, and nothing is looked at twice.
    await store.prune(now + dayMs)
    expect(await count(rest)).toBe(5)
    expect(await count(recent)).toBe(5)
  } finally {
    store.close()
  }
})

test('everyone reads the past, only administrators erase it', async () => {
  const seed = await database(join(dir, 'robos.sqlite'))
  const start = Date.now() - 3600000
  for (let i = 0; i < 2000; i++)
    await seed.sample(start + i * 1000, { time: start + i * 1000, battery: 50 })
  const facts = { who: 'Ada', battery: null, meters: 3, top: 0.3, nearest: 20, impacts: 0 }
  const id = await seed.saveActivity({ id: null, kind: 'drive', start, end: start + 1999000, ...facts })
  seed.close()
  const app = await createServer({ data: dir, quiet: true })
  try {
    const origin = await app.listen({ port: 0, host: '127.0.0.1' })
    const call = (method: string, path: string, cookie = '', body?: unknown) =>
      fetch(origin + '/api/v1' + path, {
        method,
        headers: { ...(body !== undefined && { 'content-type': 'application/json' }), cookie, origin },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    const cookieOf = (r: Response) => r.headers.get('set-cookie')!.split(';')[0]
    const password = randomUUID()
    const admin = cookieOf(await call('POST', '/auth/register', '', { name: 'admin', password }))
    await call('POST', '/auth/users', admin, { name: 'guest', password, role: 'viewer' })
    const viewer = cookieOf(await call('POST', '/auth/login', '', { name: 'guest', password }))

    expect((await call('GET', '/telemetry')).status).toBe(401)
    const page = (await (await call('GET', '/telemetry', viewer)).json()) as ActivityPage
    expect(page).toMatchObject({ more: false, activities: [{ id, kind: 'drive', who: 'Ada' }] })
    const detail = (await (await call('GET', '/telemetry/' + id, viewer)).json()) as ActivityDetail
    expect(detail.samples.length).toBeGreaterThan(400)
    expect(detail.samples.length).toBeLessThan(700)
    expect((await call('GET', '/telemetry?kind=flying', viewer)).status).toBe(400)
    expect((await call('DELETE', '/telemetry/' + id, viewer)).status).toBe(403)
    expect((await call('DELETE', '/telemetry', viewer)).status).toBe(403)
    expect((await call('DELETE', '/telemetry/' + id, admin)).status).toBe(200)
    expect((await call('GET', '/telemetry/' + id, admin)).status).toBe(404)
    expect((await call('DELETE', '/telemetry', admin)).status).toBe(200)
    expect(await (await call('GET', '/sensors', admin)).json()).toEqual([])
  } finally {
    await app.close()
  }
})
