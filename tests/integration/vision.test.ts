import { it, expect, vi } from 'vitest'
import { Tracker, Vision } from '../../apps/api/src/vision'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createServer } from '@robos/api'
import { visionDefaults, type State, type DetectionEvent } from '@robos/protocol'
import { fixture } from '../vision-fixture'
import { TestCamera } from '../camera'
import { database } from '../../packages/database'

it('matches only overlapping same-class detections one to one and expires tracks', () => {
  const tracker = new Tracker()
  const sample = { label: 'ball', x: 0.1, y: 0.1, w: 0.2, h: 0.2, score: 0.9 }
  const initial = tracker.match([sample], 5000)
  const later = tracker.match(
    [
      { ...sample, x: 0.12 },
      { ...sample, x: 0.17 },
      { ...sample, label: 'box' },
    ],
    5500,
  )
  expect(later.objects[0].trackId).toBe(initial.objects[0].trackId)
  expect(later.events).toHaveLength(2)
  expect(new Set(later.objects.map((o) => o.trackId)).size).toBe(3)
  expect(tracker.match([sample], 8500).events).toHaveLength(1)
})
it('logs a person who comes and goes once, and says when the worker is not running', async () => {
  vi.stubEnv('ROBOS_VISION_URL', 'http://127.0.0.1:1')
  vi.stubEnv('VISION_SECRET', randomUUID())
  let objects: object[] = []
  let answer = () => Response.json({ model: true, objects, ms: 20, motion: false })
  vi.stubGlobal('fetch', async () => answer())
  const log = vi.fn()
  const clock = vi.spyOn(Date, 'now')
  try {
    const vision = new Vision({ enabled: true, settings: visionDefaults }, log, () => {})
    const person = { label: 'person', x: 0.1, y: 0.1, w: 0.2, h: 0.5, score: 0.9 }
    const at = async (time: number, seen: boolean) => {
      objects = seen ? [person] : []
      clock.mockReturnValue(time)
      await vision.tick(true, async () => Buffer.of(0))
    }
    await at(100000, true)
    await at(101000, false)
    await at(102000, true)
    expect(log.mock.calls).toEqual([['person']])
    await at(103000, false)
    await at(113000, true)
    expect(log).toHaveBeenCalledTimes(2)
    answer = () => Response.json({ model: null, labels: [] })
    expect(await vision.worker()).toEqual({ model: null, labels: [], models: [] })
    answer = () => new Response('', { status: 502 })
    clock.mockReturnValue(119000)
    expect(await vision.worker()).toBeNull()
  } finally {
    clock.mockRestore()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  }
})
it('knows the bundled model’s objects in both languages', async () => {
  const names = readFileSync('services/ai/coco.txt', 'utf8').trim().split('\n')
  vi.stubGlobal('localStorage', { lang: 'tr' })
  vi.stubGlobal('document', { documentElement: {} })
  try {
    const { labelName, labelOf } = await import('../../apps/web/src/labels')
    expect(names).toHaveLength(80)
    expect(new Set(names.map(labelName)).size).toBe(80)
    for (const name of names) {
      if (!['zebra', 'pizza', 'donut'].includes(name)) expect(labelName(name)).not.toBe(name)
      expect(labelOf(labelName(name))).toBe(name)
      expect(labelOf(' ' + labelName(name).toLocaleUpperCase('tr') + ' ')).toBe(name)
      expect(labelOf(name.toUpperCase())).toBe(name)
    }
    expect(labelName('constructor')).toBe('constructor')
    expect(labelOf('Robot arm')).toBe('robot arm')
  } finally {
    vi.unstubAllGlobals()
  }
})
it('has a Turkish name for everything the wide model knows', async () => {
  const names = readFileSync('services/ai/objects365.txt', 'utf8').trim().split('\n')
  vi.stubGlobal('localStorage', { lang: 'tr' })
  vi.stubGlobal('document', { documentElement: {} })
  try {
    const { labelName, labelOf } = await import('../../apps/web/src/labels')
    expect(new Set(names).size).toBe(365)
    expect(new Set(names.map(labelName)).size).toBe(365)
    for (const name of names) expect(labelOf(labelName(name))).toBe(name)
    expect(labelName('trash can')).toBe('çöp kutusu')
  } finally {
    vi.unstubAllGlobals()
  }
})
it('drops stale detections and cancels in-flight inference on suspension', async () => {
  vi.stubEnv('ROBOS_VISION_URL', 'http://127.0.0.1:1')
  vi.stubEnv('VISION_SECRET', randomUUID())
  const detect = vi.fn(async () => Response.json({ model: true, objects: [], ms: 20, motion: true }))
  vi.stubGlobal('fetch', detect)
  const record = vi.fn()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(10000)
  try {
    const vision = new Vision({ enabled: true, settings: visionDefaults }, () => {}, record)
    await vision.tick(true, async () => Buffer.of(0))
    expect(vision.read()?.motion).toBe(true)
    clock.mockReturnValue(10100)
    await vision.tick(true, async () => Buffer.of(0))
    expect(detect).toHaveBeenCalledTimes(1)
    clock.mockReturnValue(14000)
    expect(vision.read()).toBeNull()
    const work = vision.tick(true, async () => Buffer.of(0))
    vision.clear()
    await work
    expect(detect).toHaveBeenCalledTimes(1)
    expect(vision.read()).toBeNull()
    expect(record).toHaveBeenCalledTimes(1)
  } finally {
    clock.mockRestore()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  }
})
it('excludes expired detections and keeps the latest 500 events', async () => {
  const data = mkdtempSync(join(tmpdir(), 'vision-retention-'))
  const store = await database(join(data, 'robos.sqlite'))
  const now = Date.now()
  const make = (time: number): DetectionEvent => ({
    id: randomUUID(),
    time,
    kind: 'motion',
    label: null,
    score: null,
  })
  try {
    const current = make(now)
    await store.saveDetections([make(now - 86400001), current])
    expect(await store.detectionHistory()).toEqual([current])
    await store.prune()
    for (let i = 0; i < 16; i++)
      await store.saveDetections(Array.from({ length: 32 }, (_, j) => make(now - i * 32 - j - 1)))
    const history = await store.detectionHistory()
    expect(history).toHaveLength(500)
    expect(history[0]).toEqual(current)
    expect(history.at(-1)?.time).toBe(now - 499)
  } finally {
    store.close()
    rmSync(data, { recursive: true, force: true })
  }
})
it('filters worker labels and confidence, triggers a rule and persists only event metadata', async () => {
  const worker = await fixture()
  vi.stubEnv('ROBOS_VISION_URL', worker.url)
  vi.stubEnv('VISION_SECRET', worker.secret)
  const data = mkdtempSync(join(tmpdir(), 'vision-history-'))
  const start = async () => {
    const app = await createServer({ quiet: true, data, camera: new TestCamera() })
    const origin = await app.listen({ host: '127.0.0.1', port: 0 })
    return { app, origin }
  }
  let { app, origin } = await start()
  let cookie = ''
  const api = (path: string, body?: unknown, method = body ? 'POST' : 'GET', user = cookie) =>
    fetch(origin + '/api/v1/' + path, {
      method,
      headers: { cookie: user, origin, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
  const history = async () => (await (await api('ai/vision/history')).json()) as DetectionEvent[]
  const state = async () => (await (await api('robots')).json()) as State
  try {
    const password = randomUUID()
    const register = await api('auth/register', { name: 'robot', password })
    cookie = register.headers.get('set-cookie')!.split(';')[0]
    await api('auth/users', { name: 'other', password, role: 'viewer' })
    const viewer = (await api('auth/login', { name: 'other', password })).headers
      .get('set-cookie')!
      .split(';')[0]
    const settings = { model: 'accurate', fps: 2, confidence: 0.8, classes: ['CUP'] }
    expect((await api('ai/vision/history', undefined, 'GET', '')).status).toBe(401)
    expect((await api('ai/vision/history', undefined, 'DELETE', viewer)).status).toBe(403)
    expect((await api('ai/vision', { enabled: true }, 'POST', viewer)).status).toBe(403)
    for (const invalid of [{ fps: 30 }, { confidence: 0.02 }, { classes: [''] }, { model: 'huge' }])
      expect((await api('ai/vision', { settings: { ...settings, ...invalid } })).status).toBe(400)
    const rule = {
      id: randomUUID(),
      trigger: 'object',
      value: 0,
      enabled: true,
      cooldown: 30,
      delay: 0,
      actions: ['notify'],
    }
    expect((await api('automations', [rule])).status).toBe(400)
    expect((await api('automations', [{ ...rule, label: 'cup' }])).status).toBe(200)
    expect((await api('ai/vision', { enabled: true, settings })).status).toBe(200)
    await expect.poll(() => worker.requests.length, { timeout: 5000 }).toBeGreaterThan(1)
    const result = (await state()).vision!
    expect(result.objects).toHaveLength(1)
    expect(worker.requests[0]).toMatchObject({ confidence: '0.8', model: 'accurate' })
    expect(worker.requests[1].time - worker.requests[0].time).toBeGreaterThan(350)
    await expect
      .poll(async () => (await state()).events.some((e) => e.event === 'notification'))
      .toBe(true)
    const rows = await history()
    expect(rows).toHaveLength(2)
    expect(rows.find((e) => e.kind === 'object')).toEqual({
      id: result.objects[0].trackId,
      time: expect.any(Number),
      kind: 'object',
      label: 'cup',
      score: 0.91,
    })
    expect(rows.filter((e) => e.kind === 'motion')).toHaveLength(1)
    expect((await api('ai/vision', { enabled: true, settings })).status).toBe(200)
    await expect.poll(async () => (await state()).vision?.time || 0).toBeGreaterThan(result.time)
    expect((await state()).vision?.objects[0].trackId).toBe(result.objects[0].trackId)
    expect(await history()).toEqual(rows)
    await api('settings', { mode: 'eco' }, 'PATCH')
    expect((await state()).vision).toBeNull()
    const count = worker.requests.length
    await sleep(650)
    expect(worker.requests.length).toBe(count)
    await app.close()
    ;({ app, origin } = await start())
    expect(await (await api('ai')).json()).toMatchObject({
      settings,
      analyze: true,
      worker: { model: 'Test', labels: ['person', 'cup'] },
    })
    expect(await history()).toEqual(rows)
    expect((await api('ai/vision/history', undefined, 'DELETE')).status).toBe(200)
    expect(await history()).toEqual([])
  } finally {
    await app.close()
    worker.close()
    vi.unstubAllEnvs()
    rmSync(data, { recursive: true, force: true })
  }
})
