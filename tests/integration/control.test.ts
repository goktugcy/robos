import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { on, once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { createServer } from '@robos/api'
import { defaultPower, robotId, TTL, type Kind, type ServerFrame, type State } from '@robos/protocol'
const data = mkdtempSync(join(tmpdir(), 'robos-api-'))
let app: Awaited<ReturnType<typeof createServer>>
let origin: string, cookie: string, viewer: string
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
async function start() {
  app = await createServer({ data, quiet: true })
  origin = await app.listen({ port: 0, host: '127.0.0.1' })
}
beforeAll(async () => {
  await start()
  cookie = session(await post('/auth/register', { name: 'admin', password }, ''))
  await post('/auth/users', { name: 'viewer', password, role: 'viewer' })
  viewer = session(await post('/auth/login', { name: 'viewer', password }, ''))
})
afterAll(async () => {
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
    expect((await post('/settings', { battery: -2 })).status).toBe(400)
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
  it('prevents re-registration, viewer changes, and AI motion', async () => {
    expect((await post('/auth/register', { name: 'user', password })).status).toBe(409)
    expect((await post('/settings', { mode: 'eco' }, viewer)).status).toBe(403)
    expect((await post('/ai/confirm', 'drive', viewer)).status).toBe(403)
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
    await sleep(60)
    expect((await state()).speed).toBeGreaterThan(0)
    b.ws.terminate()
    await sleep(60)
    expect(await state()).toMatchObject({ owner: null, speed: 0 })
    a.ws.close()
  })
  it('names why a move was refused and keeps control near an obstacle', async () => {
    // Injecting the fault ends control, so take it with the obstacle already there.
    await post('/settings', { obstacle: true })
    const c = await connect()
    expect(await c.send('acquire')).toBe('ok')
    expect(await c.send('drive')).toBe('blocked')
    expect((await state()).owner).toBe('admin')
    await post('/settings', { obstacle: false })
    expect(await c.send('drive')).toBe('ok')
    await c.send('release')
    c.ws.close()
  })
  it('stops when commands stop and ends control when the driver goes quiet', async () => {
    const c = await connect()
    await c.send('acquire')
    await c.send('drive')
    await sleep(350)
    expect(await state()).toMatchObject({ speed: 0, owner: 'admin' })
    expect(await c.send('drive')).toBe('ok')
    await sleep(1400)
    expect(await state()).toMatchObject({ speed: 0, owner: null })
    c.ws.close()
  })
  it('stops on a simulated fault and blocks until cleared', async () => {
    const c = await connect()
    for (const [key, bad, good] of [
      ['stale', true, false],
      ['online', false, true],
      ['battery', 4, 90],
      ['mode', 'cameraOnly', 'balanced'],
    ] as const) {
      expect(await c.send('acquire')).toBe('ok')
      await c.send('drive')
      await post('/settings', { [key]: bad })
      expect((await state()).owner).toBeNull()
      expect(await c.send('acquire')).toBe('busy')
      await post('/settings', { [key]: good })
    }
    c.ws.close()
  })
  it('finalizes a clip after camera loss and retains authenticated range playback', async () => {
    expect((await post('/recordings', { start: true })).status).toBe(200)
    await sleep(1250)
    await post('/settings', { camera: false })
    await sleep(550)
    const clips = (await fetch(origin + api + '/recordings', { headers: { cookie } }).then((r) =>
      r.json(),
    )) as { id: string }[]
    expect(clips).toHaveLength(1)
    const res = await fetch(origin + api + '/recordings/' + clips[0].id, {
      headers: { cookie, range: 'bytes=0-127' },
    })
    expect(res.status).toBe(206)
    expect((await res.arrayBuffer()).byteLength).toBe(128)
    await post('/settings', { camera: true })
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
    expect((await post('/settings', { mode: 'custom', custom, low: 35 })).status).toBe(200)
    expect(await state()).toMatchObject({
      owner: null,
      mode: 'custom',
      speed: 0,
      low: 35,
      power: custom,
    })
    expect(await c.send('acquire')).toBe('ok')
    await post('/settings', { custom: { ...custom, fps: 2 } })
    expect((await state()).owner).toBeNull()
    await post('/recordings', { start: true })
    const started = (await state()).recording
    expect(started).toBeTruthy()
    await post('/settings', { mode: 'independent' })
    expect(await state()).toMatchObject({
      online: false,
      camera: true,
      runtime: null,
      recording: started,
    })
    await post('/settings', { mode: 'custom' })
    await post('/recordings', { start: false })
    c.ws.close()
    await app.close()
    await start()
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
    await post('/settings', { battery: 30 })
    await expect
      .poll(async () => (await state()).events.some((event) => event.event === 'low'), { timeout: 3500 })
      .toBe(true)
    await post('/settings', { mode: 'balanced', battery: 84, low: 20 })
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
    await app.close()
    await start()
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
