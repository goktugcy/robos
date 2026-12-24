import { expect, test, vi } from 'vitest'
import { createServer as http } from 'node:http'
import { once } from 'node:events'
import { type AddressInfo } from 'node:net'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from '@robos/api'
import { pairRobot } from '../robot'
import { Rules, savedRules } from '../../apps/api/src/rules'
import type { State, Action, Measurements, RuleStatus } from '@robos/protocol'

// The part of the state the rules read, with a paired mBot2 reporting these values.
const robot = (time: number, readings: Measurements = {}, online = true) =>
  ({
    time,
    mode: 'balanced',
    recording: null,
    vision: null,
    robot: { rtt: null },
    hardware: { source: 'mbot2', online, lastSeen: time, capabilities: [], readings },
  }) as unknown as State

test('edge triggers, multiple actions, mode condition, delay and cooldown', async () => {
  const applied: Action[] = []
  const rules = new Rules(
    [
      {
        id: randomUUID(),
        trigger: 'battery',
        mode: 'balanced',
        enabled: true,
        cooldown: 60,
        delay: 2,
        value: 20,
        actions: ['notify', 'stop'],
      },
    ],
    (a) => {
      applied.push(a)
      return true
    },
    () => {},
  )
  const start = Date.now()
  let mode: State['mode'] = 'balanced'
  const tick = (t: number, battery: number) =>
    rules.tick({ ...robot(start + t * 1000, { battery }), mode })
  await tick(0, 19)
  await tick(1, 18)
  expect(applied).toEqual([])
  await tick(2, 18)
  await tick(3, 18)
  await tick(4, 100)
  await tick(5, 10)
  await tick(7, 10)
  expect(applied).toEqual(['notify', 'stop'])
  await tick(66, 100)
  await tick(67, 10)
  mode = 'eco'
  await tick(69, 10)
  expect(applied).toEqual(['notify', 'stop'])
})
test('Ollama-compatible stub cannot issue motion and a suggestion requires confirmation', async () => {
  let suggestion = 'drive'
  const fixture = http((req, res) => {
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify(
        req.url === '/api/tags'
          ? { models: [{ name: 'test' }] }
          : { message: { content: JSON.stringify({ answer: 'test', suggest: suggestion }) } },
      ),
    )
  })
  fixture.listen(0, '127.0.0.1')
  await once(fixture, 'listening')
  vi.stubEnv('OLLAMA_URL', 'http://127.0.0.1:' + (fixture.address() as AddressInfo).port)
  vi.stubEnv('OLLAMA_MODEL', 'test')
  const data = mkdtempSync(join(tmpdir(), 'robos-ai-'))
  const app = await createServer({ data, quiet: true })
  try {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 })
    let cookie = ''
    const post = (path: string, payload: unknown) =>
      fetch(origin + '/api/v1/' + path, {
        method: 'POST',
        headers: { cookie, origin, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
    const user = await post('auth/register', { name: 'local', password: randomUUID() })
    cookie = user.headers.get('set-cookie')!.split(';')[0]
    expect(await (await post('ai', { enabled: true })).json()).toEqual({ ai: true })
    const query = { question: 'Change power profile', language: 'en' }
    expect((await post('ai', query)).status).toBe(400)
    expect((await post('ai/confirm', 'drive')).status).toBe(400)
    suggestion = 'eco'
    expect((await post('ai', query)).status).toBe(200)
    const status = () => fetch(origin + '/api/v1/robots', { headers: { cookie } }).then((r) => r.json())
    expect(await status()).toMatchObject({ mode: 'balanced', owner: null })
    expect((await post('ai/confirm', suggestion)).status).toBe(200)
    expect(await status()).toMatchObject({ mode: 'eco', owner: null })
  } finally {
    await app.close()
    fixture.close()
    vi.unstubAllEnvs()
    rmSync(data, { recursive: true, force: true })
  }
})

test('a recording rule passes its trigger, timer and quality to the recorder', async () => {
  const perform = vi.fn(() => true)
  const recording = { quality: 'high' as const, seconds: 60 }
  const rule = {
    id: randomUUID(),
    trigger: 'distance' as const,
    value: 40,
    actions: ['record' as const],
    recording,
    cooldown: 10,
    delay: 0,
    enabled: true,
  }
  const rules = new Rules([rule], perform, () => {})
  await rules.tick(robot(Date.now(), { distance: 25 }))
  await rules.tick(robot(Date.now(), { distance: 23 }))
  expect(perform).toHaveBeenCalledExactlyOnceWith('record', 'distance', recording)
})

const intervalRule = {
  id: randomUUID(),
  trigger: 'interval' as const,
  value: 10,
  actions: ['notify' as const],
  enabled: true,
  cooldown: 15,
  delay: 2,
}
const initialTime = 1780000000000
const sample = (sec: number, readings?: Measurements, online?: boolean) =>
  robot(initialTime + sec * 1000, readings, online)

test('schedules intervals without drift or catch-up and restores cooldowns and future jobs', async () => {
  const dispatch = vi.fn(() => true)
  let snapshot: unknown = [intervalRule]
  async function start(sec: number) {
    const { rows, clocks } = savedRules.parse(snapshot)
    const engine = new Rules(
      rows,
      dispatch,
      () => {},
      async (value) => {
        snapshot = structuredClone(value)
      },
    )
    const skipped = await engine.restore(clocks, sample(sec).time)
    return { engine, skipped }
  }
  let { engine } = await start(0)
  const status = () => engine.status()[intervalRule.id]
  expect(status().next).toBe(sample(10).time)
  await engine.tick(sample(9))
  expect(status().due).toBe(0)
  await engine.tick(sample(10.3))
  expect(status()).toMatchObject({ due: sample(12.3).time, next: sample(20).time })
  ;({ engine } = await start(11))
  await Promise.all([engine.tick(sample(12.3)), engine.tick(sample(12.3))])
  expect(dispatch).toHaveBeenCalledTimes(1)
  ;({ engine } = await start(13))
  await engine.tick(sample(20))
  expect(status().due).toBe(0)
  await engine.tick(sample(30))
  expect(status().due).toBe(sample(32).time)
  const restart = await start(101)
  expect(restart.skipped).toBe(1)
  engine = restart.engine
  expect(status()).toMatchObject({ due: 0, next: sample(110).time })
  await engine.tick(sample(102))
  expect(dispatch).toHaveBeenCalledTimes(1)
  await engine.tick(sample(110))
  await engine.tick(sample(112))
  expect(dispatch).toHaveBeenCalledTimes(2)
})

test('edits cancel old jobs and preserve timelines of unchanged rules', async () => {
  const dispatch = vi.fn(() => true)
  const second = { ...intervalRule, id: randomUUID() }
  const engine = new Rules([], dispatch, () => {})
  await engine.replace([intervalRule, second], initialTime)
  await engine.tick(sample(10))
  await engine.replace([{ ...intervalRule, value: 20 }, second], sample(11).time)
  expect(engine.status()[second.id].due).toBe(sample(12).time)
  expect(engine.status()[intervalRule.id]).toMatchObject({ due: 0, next: sample(31).time })
  await engine.tick(sample(12))
  expect(dispatch).toHaveBeenCalledTimes(1)
  await engine.tick(sample(31))
  await engine.replace([{ ...intervalRule, enabled: false }], sample(32).time)
  expect(engine.status()).toEqual({})
  await engine.tick(sample(35))
  expect(dispatch).toHaveBeenCalledTimes(1)
})

test('ambient light requires fresh readings and a failed clock write prevents dispatch', async () => {
  const rule = { ...intervalRule, trigger: 'light' as const, delay: 0, value: 65 }
  const dispatch = vi.fn(() => true)
  const save = vi.fn(async () => {})
  const engine = new Rules([rule], dispatch, () => {}, save)
  await engine.restore({}, initialTime)
  await engine.tick(sample(1))
  await engine.tick({ ...sample(2, { light: 10 }), hardware: null })
  await engine.tick(sample(3, { light: 10 }, false))
  await engine.tick(sample(4, { light: 80 }))
  save.mockRejectedValueOnce(Error('write failed'))
  await expect(engine.tick(sample(5, { light: 40 }))).rejects.toThrow('write failed')
  expect(dispatch).not.toHaveBeenCalled()
  expect(engine.status()[rule.id].last).toBe(0)
  await engine.tick(sample(6, { light: 40 }))
  await engine.tick(sample(27, { light: 40 }))
  expect(dispatch).toHaveBeenCalledTimes(1)
})

test('authenticated schedule status survives a real API restart and disabling clears the pending job', async () => {
  const data = mkdtempSync(join(tmpdir(), 'robos-schedule-'))
  const options = { data, quiet: true, robot: { host: '127.0.0.1', port: 0 } }
  let app = await createServer(options)
  let origin = await app.listen({ port: 0, host: '127.0.0.1' })
  let cookie = ''
  let device: Awaited<ReturnType<typeof pairRobot>> | undefined
  const api = (path: string, body?: unknown) =>
    fetch(origin + '/api/v1/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { cookie, origin, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
  const id = intervalRule.id
  const status = async () => (await (await api('automations/status')).json()) as RuleStatus
  try {
    expect((await api('automations/status')).status).toBe(401)
    const account = await api('auth/register', { name: 'Owner', password: randomUUID() })
    cookie = account.headers.get('set-cookie')!.split(';')[0]
    for (const invalid of [
      [intervalRule, intervalRule],
      [{ ...intervalRule, value: 4 }],
      [{ ...intervalRule, value: 86401 }],
      [{ ...intervalRule, trigger: 'light', value: 101 }],
      [{ ...intervalRule, trigger: 'time', value: 1440 }],
    ])
      expect((await api('automations', invalid)).status).toBe(400)
    device = await pairRobot((path, body) => api(path.slice(1), body).then((r) => r.json()))
    const rule = { ...intervalRule, trigger: 'light', value: 100, delay: 120 }
    expect((await api('automations', [rule])).status).toBe(200)
    await expect.poll(async () => (await status())[id]?.due, { timeout: 4000 }).toBeGreaterThan(0)
    const pending = await status()
    await app.close()
    app = await createServer(options)
    origin = await app.listen({ port: 0, host: '127.0.0.1' })
    expect(await status()).toEqual(pending)
    expect((await api('automations', [{ ...rule, enabled: false }])).status).toBe(200)
    expect(await status()).toEqual({})
  } finally {
    device?.close()
    await app.close()
    rmSync(data, { recursive: true, force: true })
  }
})
test('sensor rules follow a paired CyberPi and its loss, and rest while nothing is paired', async () => {
  const near = { ...intervalRule, id: randomUUID(), trigger: 'distance' as const, delay: 0, value: 20 }
  const lost = {
    ...intervalRule,
    id: randomUUID(),
    trigger: 'offline' as const,
    delay: 0,
    value: 0,
    actions: ['lightsOff' as const],
  }
  const dispatch = vi.fn((action: Action) => !!action)
  const engine = new Rules(
    [near, lost],
    dispatch,
    () => {},
    vi.fn(async () => {}),
  )
  await engine.restore({}, initialTime)
  // Without a device there is no range and no connection to lose.
  await engine.tick({ ...sample(0), hardware: null })
  const cyberpi = (sec: number, online: boolean, distance?: number): State => ({
    ...sample(sec),
    hardware: {
      source: 'cyberpi',
      online,
      lastSeen: initialTime,
      capabilities: ['distance'],
      readings: distance === undefined ? {} : { distance },
    },
  })
  await engine.tick(cyberpi(1, true, 50))
  expect(dispatch).not.toHaveBeenCalled()
  await engine.tick(cyberpi(2, true, 12))
  await engine.tick(cyberpi(3, false))
  expect(dispatch.mock.calls.map(([action]) => action)).toEqual(['notify', 'lightsOff'])
})
