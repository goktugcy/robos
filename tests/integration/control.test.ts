import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { on, once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { createServer } from '@robos/api'
import { pairRobot, until, type TestRobot } from '../robot'
import { TestCamera } from '../camera'
import { defaultPower, robotId, TTL, type Kind, type ServerFrame, type State } from '@robos/protocol'
const data = mkdtempSync(join(tmpdir(), 'robos-api-'))
let app: Awaited<ReturnType<typeof createServer>>
let origin: string, cookie: string, viewer: string
let robot: TestRobot
const camera = new TestCamera()
const password = randomUUID()
const api = '/api/v1'
async function post(path: string, body: unknown, token = cookie, source = origin) {
  return fetch(origin + api + path, {
    method: path === '/settings' ? 'PATCH' : 'POST',
    headers: { 'content-type': 'application/json', cookie: token, origin: source },
    body: JSON.stringify(body),
  })
}
const session = (r: Response) => r.headers.get('set-cookie')!.split(';')[0]
const state = () =>
  fetch(origin + api + '/robots', { headers: { cookie } }).then((r) => r.json() as Promise<State>)
// The speed is the robot's own report, so it follows a command a little later. A stop has to
// arrive sooner than the robot's own 300 ms watchdog would act.
const speed = async () => (await state()).speed
const moving = () => expect.poll(speed, { interval: 5 }).toBeGreaterThan(0)
const stopped = (timeout = 200) => expect.poll(speed, { interval: 5, timeout }).toBe(0)
async function start() {
  app = await createServer({ data, quiet: true, camera, robot: { host: '127.0.0.1', port: 0 } })
  origin = await app.listen({ port: 0, host: '127.0.0.1' })
}
const call = (path: string, body?: unknown) =>
  (body ? post(path, body) : fetch(origin + api + path, { headers: { cookie } })).then((r) => r.json())
// The server has taken the robot's current readings.
async function reported() {
  robot.report()
  await until(async () => {
    const { battery, distance } = (await state()).hardware?.readings ?? {}
    return battery === robot.readings.battery && distance === robot.readings.distance
  })
}
async function restart() {
  await app.close()
  await start()
  await robot.connect((await call('/robot/link')).port)
}
beforeAll(async () => {
  await start()
  cookie = session(await post('/auth/register', { name: 'admin', password }, ''))
  await post('/auth/users', { name: 'viewer', password, role: 'viewer' })
  viewer = session(await post('/auth/login', { name: 'viewer', password }, ''))
  robot = await pairRobot(call)
})
afterAll(async () => {
  robot.close()
  await app.close()
  rmSync(data, { recursive: true, force: true })
})
async function connect(token = cookie) {
  const ws = new WebSocket(origin.replace('http', 'ws') + api + '/control', {
    headers: { cookie: token, origin },
  })
  let sequence = 0
  let current: State
  const receive = (raw: Buffer) => {
    const frame: ServerFrame = JSON.parse(raw.toString())
    if (frame.messageType === 'telemetry') current = frame.payload
  }
  ws.on('message', receive)
  await once(ws, 'message')
  async function send(messageType: Kind, offset = 0, lease?: string) {
    const messageId = randomUUID(),
      timestamp = Date.now() + offset
    // Telemetry and replies can arrive in one TCP read. Buffer both before sending.
    const messages = on(ws, 'message', { signal: AbortSignal.timeout(3000), close: ['close'] })
    ws.send(
      JSON.stringify({
        messageId,
        protocolVersion: 1,
        robotId,
        deviceId: 'cyberpi',
        sequence: ++sequence,
        timestamp,
        messageType,
        commandExpiration: messageType === 'drive' ? timestamp + TTL : undefined,
        payload: messageType === 'drive' ? { left: 1, right: 1, lease: lease || current.lease } : {},
      }),
    )
    let acquired = false
    for await (const [raw] of messages) {
      const frame: ServerFrame = JSON.parse(raw.toString())
      if (frame.messageType === 'telemetry') {
        if (acquired && frame.payload.lease) return 'ok'
      } else if (frame.payload.request === messageId) {
        if (messageType !== 'acquire' || frame.payload.reason) return frame.payload.reason || 'ok'
        acquired = true
      }
    }
    throw new Error('WebSocket closed before reply to ' + messageType)
  }
  return { ws, send, state: () => current }
}
describe('access boundary', () => {
  it('requires login for state, video, downloads, API schema and settings', async () => {
    for (const path of [
      '/robots',
      '/power/history',
      '/camera/frame',
      '/recordings/1234567890000.mp4',
      '/docs/json',
      '/diagnostics',
    ]) {
      expect((await fetch(origin + api + path)).status, path).toBe(401)
    }
    expect((await fetch(origin + api + '/docs/json', { headers: { cookie } })).status).toBe(200)
    expect((await post('/settings', { threshold: 5 })).status).toBe(400)
    // Readings and faults come from the robot. Nothing sets them.
    for (const fault of [{ battery: 50 }, { obstacle: true }, { online: false }])
      expect((await post('/settings', fault)).status).toBe(400)
    expect((await post('/settings', { mode: 'eco' }, cookie, 'https://unrelated.invalid')).status).toBe(
      403,
    )
  })
  it('blocks WebSocket upgrades without an authenticated same-origin session', async () => {
    for (const headers of [
      { origin, cookie: '' },
      { origin: 'https://wrong.invalid', cookie },
    ]) {
      const socket = new WebSocket(origin.replace('http', 'ws') + api + '/control', { headers })
      const [error] = await once(socket, 'error')
      expect(error.message).toMatch(/401|403/)
    }
  })
  it('prevents re-registration, and viewers from changing anything or using the assistant', async () => {
    expect((await post('/auth/register', { name: 'user', password })).status).toBe(409)
    expect((await post('/settings', { mode: 'eco' }, viewer)).status).toBe(403)
    for (const path of ['/ai/chat', '/ai/chat/stop', '/ai/hermes', '/ai/assistant/search', '/photos'])
      expect((await post(path, {}, viewer)).status, path).toBe(403)
    expect((await post('/automations', [{ actions: ['drive'] }])).status).toBe(400)
    const c = await connect(viewer)
    expect(await c.send('acquire')).toBe('denied')
    c.ws.close()
  })
})
describe('control and recording lifecycle', () => {
  it('binds the lease to one socket, rejects expired motion and drops disconnections', async () => {
    const a = await connect(),
      b = await connect()
    expect(await a.send('acquire')).toBe('ok')
    expect(await b.send('acquire')).toBe('busy')
    expect(b.state().lease).toBeNull()
    const old = a.state().lease!
    expect(old).toBeTruthy()
    expect(await a.send('drive', -1000)).toBe('expired')
    // A late command moves nothing, but the driver keeps control.
    expect(await state()).toMatchObject({ speed: 0, owner: 'admin' })
    expect(await b.send('acquire')).toBe('busy')
    await a.send('release')
    expect(await b.send('acquire')).toBe('ok')
    expect(await b.send('drive', 0, old)).toBe('lease')
    await b.send('acquire')
    expect(await b.send('drive')).toBe('ok')
    await moving()
    b.ws.terminate()
    await stopped()
    expect((await state()).owner).toBeNull()
    a.ws.close()
  })
  it('names why a move was refused and keeps control near an obstacle', async () => {
    robot.readings.distance = 8
    await reported()
    const c = await connect()
    expect(await c.send('acquire')).toBe('ok')
    expect(await c.send('drive')).toBe('blocked')
    expect((await state()).owner).toBe('admin')
    robot.readings.distance = 120
    await reported()
    expect(await c.send('drive')).toBe('ok')
    await c.send('release')
    c.ws.close()
  })
  it('stops when commands stop and ends control when the driver goes quiet', async () => {
    const c = await connect()
    await c.send('acquire')
    await c.send('drive')
    await moving()
    await stopped(600)
    expect((await state()).owner).toBe('admin')
    expect(await c.send('drive')).toBe('ok')
    await sleep(1400)
    expect(await state()).toMatchObject({ speed: 0, owner: null })
    c.ws.close()
  })
  it('ends control when the robot becomes unavailable and blocks until it is back', async () => {
    const c = await connect()
    const link = await call('/robot/link')
    const faults: [() => unknown, () => unknown][] = [
      [() => robot.close(), () => robot.connect(link.port)],
      [() => (robot.readings.battery = 1), () => (robot.readings.battery = 84)],
      // Button A on the robot.
      [() => (robot.state = 'latch'), () => (robot.state = 'ok')],
      [() => post('/settings', { mode: 'cameraOnly' }), () => post('/settings', { mode: 'balanced' })],
    ]
    for (const [fail, restore] of faults) {
      expect(await c.send('acquire')).toBe('ok')
      await c.send('drive')
      await fail()
      await until(async () => (await state()).owner === null)
      expect(await c.send('acquire')).toBe('busy')
      await restore()
      await until(async () => (await state()).ready)
    }
    expect(robot.motors).toEqual([0, 0])
    c.ws.close()
  })
  it('finalizes a clip after camera loss and retains authenticated range playback', async () => {
    expect((await post('/recordings', { start: true })).status).toBe(200)
    await sleep(1250)
    camera.online = false
    await until(async () => (await state()).recording === null, 8000)
    expect((await state()).camera).toBe(false)
    expect((await post('/recordings', { start: true })).status).toBe(409)
    const clips = (await fetch(origin + api + '/recordings', { headers: { cookie } }).then((r) =>
      r.json(),
    )) as { id: string }[]
    expect(clips).toHaveLength(1)
    const res = await fetch(origin + api + '/recordings/' + clips[0].id, {
      headers: { cookie, range: 'bytes=0-127' },
    })
    expect(res.status).toBe(206)
    expect((await res.arrayBuffer()).byteLength).toBe(128)
    camera.online = true
  })
  it('validates custom power settings, revokes the running lease and keeps recording through standby', async () => {
    const custom = { ...defaultPower, maxSpeedCm: 22, lighting: false }
    for (const invalid of [
      { ...custom, maxSpeedCm: 100 },
      { ...custom, sampleMs: 15000 },
      { ...custom, fps: 75 },
      { ...custom, watchdog: false },
    ]) {
      expect((await post('/settings', { mode: 'custom', custom: invalid })).status).toBe(400)
    }
    expect((await post('/settings', { custom }, viewer)).status).toBe(403)
    const c = await connect()
    expect(await c.send('acquire')).toBe('ok')
    expect(await c.send('drive')).toBe('ok')
    await moving()
    expect((await post('/settings', { mode: 'custom', custom, low: 35 })).status).toBe(200)
    expect(await state()).toMatchObject({ owner: null, mode: 'custom', low: 35, power: custom })
    await stopped()
    expect(await c.send('acquire')).toBe('ok')
    await post('/settings', { custom: { ...custom, fps: 2 } })
    expect((await state()).owner).toBeNull()
    await post('/recordings', { start: true })
    const started = (await state()).recording
    expect(started).toBeTruthy()
    await post('/settings', { mode: 'independent' })
    expect(await state()).toMatchObject({ ready: false, camera: true, recording: started })
    await post('/settings', { mode: 'custom' })
    await post('/recordings', { start: false })
    c.ws.close()
    await restart()
    expect(await state()).toMatchObject({
      mode: 'custom',
      custom: { ...custom, fps: 2 },
      owner: null,
      recording: null,
      low: 35,
    })
    const history = await fetch(origin + api + '/power/history', { headers: { cookie } }).then((r) =>
      r.json(),
    )
    expect(history).toMatchObject({
      changes: expect.arrayContaining([expect.objectContaining({ mode: 'custom' })]),
    })
    robot.readings.battery = 31
    await expect
      .poll(async () => (await state()).events.some((event) => event.event === 'low'), { timeout: 3500 })
      .toBe(true)
    robot.readings.battery = 84
    await post('/settings', { mode: 'balanced', low: 20 })
  })
  it('keeps the stop latch and automation rules across restart, requires admin reset', async () => {
    const rules = [
      {
        id: randomUUID(),
        trigger: 'distance',
        value: 19,
        actions: ['stop'],
        cooldown: 30,
        delay: 0,
        enabled: true,
      },
    ]
    expect((await post('/automations', rules)).status).toBe(200)
    await post('/control/emergency', {})
    await restart()
    const s = await connect()
    expect(s.state().emergency).toBe(true)
    expect(await s.send('acquire')).toBe('busy')
    expect((await post('/control/reset', {}, viewer)).status).toBe(403)
    expect((await post('/control/reset', {})).status).toBe(200)
    expect((await state()).owner).toBeNull()
    expect(
      await fetch(origin + api + '/automations', { headers: { cookie } }).then((r) => r.json()),
    ).toEqual(rules)
    s.ws.close()
  })
  it('revokes sessions and clears control on logout', async () => {
    const c = await connect()
    await c.send('acquire')
    expect((await post('/auth/logout', {})).status).toBe(200)
    expect((await fetch(origin + api + '/robots', { headers: { cookie } })).status).toBe(401)
    expect(
      (
        (await fetch(origin + api + '/robots', { headers: { cookie: viewer } }).then((r) =>
          r.json(),
        )) as State
      ).owner,
    ).toBeNull()
  })
})
