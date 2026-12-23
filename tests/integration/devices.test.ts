import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createServer } from '@robos/api'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { SimulatedCameraAdapter, SimulatedRobotAdapter } from '@robos/simulator'
import { samplePoint, sensorView, staleMs } from '@robos/protocol'
import type { Invitation, Inventory, DeviceModel, Registration, State } from '@robos/protocol'

const data = mkdtempSync(join(tmpdir(), 'robos-pairing-'))
let app: Awaited<ReturnType<typeof createServer>>
let origin: string, admin: string, viewer: string
const password = randomUUID()
async function start() {
  app = await createServer({ data, quiet: true })
  origin = await app.listen({ port: 0, host: '127.0.0.1' })
}
const api = (path: string) => origin + '/api/v1/' + path
function ui(path: string, body?: unknown, method = body ? 'POST' : 'GET', cookie = admin) {
  return fetch(api(path), {
    method,
    headers: { origin, cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
}
function send(path: string, token: string, body: unknown, stream = '', sequence = 1, time = Date.now()) {
  const jpeg = Buffer.isBuffer(body)
  return fetch(api('gateway/' + path), {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + token,
      'content-type': jpeg ? 'image/jpeg' : 'application/json',
      'x-robos-stream': stream,
      'x-robos-sequence': String(sequence),
      'x-robos-time': String(time),
    },
    body: jpeg ? new Uint8Array(body) : JSON.stringify(body),
  })
}
const status = async () => (await (await ui('devices/registry')).json()) as Inventory
async function issue(model: DeviceModel) {
  const r = await ui('devices/invitations', { model })
  expect(r.status).toBe(201)
  return r.json() as Promise<Invitation>
}
const session = (r: Response) => r.headers.get('set-cookie')!.split(';')[0]
const revoke = (id: string) => ui('devices/registry/' + id, undefined, 'DELETE')
async function connect(token: string) {
  const r = await send('connect', token, { protocolVersion: 1 })
  expect(r.status).toBe(200)
  return ((await r.json()) as { stream: string }).stream
}
beforeAll(async () => {
  await start()
  admin = session(await ui('auth/register', { name: 'owner', password }, 'POST', ''))
  await ui('auth/users', { name: 'guest', password, role: 'viewer' })
  viewer = session(await ui('auth/login', { name: 'guest', password }))
})
afterAll(async () => {
  await app.close()
  rmSync(data, { recursive: true, force: true })
})
it('reserves pairing, frame and archive access for administrators and separates device auth', async () => {
  expect((await ui('devices/registry', undefined, 'GET', '')).status).toBe(401)
  for (const path of [
    'devices/registry',
    'devices/recordings',
    'devices/storage',
    'devices/registry/' + randomUUID() + '/frame',
  ]) {
    expect((await ui(path, undefined, 'GET', viewer)).status).toBe(403)
  }
  expect((await ui('devices/invitations', { model: 'cams3' }, 'POST', viewer)).status).toBe(403)
  expect((await ui('gateway/register', {})).status).toBe(401)
  expect((await send('connect', '0'.repeat(64), { protocolVersion: 1 })).status).toBe(401)
  expect((await ui('devices/invitations', { model: 'unknown' })).status).toBe(400)
})
it('checks slot identity and expiry, cancellation, and atomically consumes a ticket once', async () => {
  const info: Registration = {
    model: 'testController',
    firmware: 'fixture-1',
    protocolVersion: 1,
    capabilities: ['battery', 'distance'],
  }
  const expired = await issue('testController')
  const future = vi.spyOn(Date, 'now').mockReturnValue(expired.expires)
  try {
    expect((await send('register', expired.token, info)).status).toBe(401)
    expect((await status()).devices).toHaveLength(0)
  } finally {
    future.mockRestore()
  }
  await revoke(expired.id)
  const cancelled = await issue('testController')
  expect((await revoke(cancelled.id)).status).toBe(200)
  expect((await send('register', cancelled.token, info)).status).toBe(401)
  const ticket = await issue('testController')
  expect(ticket.expires - Date.now()).toBeGreaterThan(290000)
  expect((await ui('devices/invitations', { model: 'cyberpi' })).status).toBe(409)
  expect((await send('register', ticket.token, { ...info, model: 'cyberpi' })).status).toBe(401)
  expect((await send('register', ticket.token, { ...info, capabilities: ['drive'] })).status).toBe(400)
  const responses = await Promise.all([
    send('register', ticket.token, info),
    send('register', ticket.token, info),
  ])
  expect(responses.map((r) => r.status).sort()).toEqual([201, 401])
  const { token } = (await responses.find((r) => r.ok)!.json()) as { token: string }
  expect(JSON.stringify(await status())).not.toContain(ticket.token)
  expect(JSON.stringify(await status())).not.toContain(token)
  expect((await send('connect', ticket.token, { protocolVersion: 1 })).status).toBe(401)
  const stream = await connect(token)
  expect((await send('telemetry', token, { battery: 52, distance: 12 }, stream)).status).toBe(200)
  expect((await send('telemetry', token, { battery: 14 }, stream)).status).toBe(409)
  expect((await send('telemetry', token, { battery: 7 }, stream, 2, Date.now() - 11000)).status).toBe(
    409,
  )
  expect((await send('telemetry', token, { battery: 150 }, stream, 3)).status).toBe(400)
  expect((await send('telemetry', token, { light: 38 }, stream, 4)).status).toBe(422)
  expect((await send('frame', token, Buffer.from('bad'), stream, 5)).status).toBe(403)
  expect((await status()).devices[0]).toMatchObject({
    online: true,
    readings: { battery: 52, distance: 12 },
  })
  expect(await (await ui('robots')).json()).toMatchObject({ simulated: true, speed: 0, owner: null })
  await app.close()
  await start()
  expect((await status()).devices[0]).toMatchObject({ online: false, readings: {} })
  expect((await send('telemetry', token, { battery: 13 }, stream, 6)).status).toBe(401)
  const next = await connect(token)
  expect((await send('telemetry', token, { battery: 71 }, next)).status).toBe(200)
  await revoke(ticket.id)
  expect((await send('telemetry', token, { battery: 4 }, next, 2)).status).toBe(401)
  expect((await send('connect', token, { protocolVersion: 1 })).status).toBe(401)
})
it('isolates uploaded JPEGs and recordings, clears stream and rejects stale keys on unpair', async () => {
  const ticket = await issue('testCamera')
  const response = await send('register', ticket.token, {
    protocolVersion: 1,
    model: 'testCamera',
    firmware: 'fixture-1',
    capabilities: ['jpeg'],
  })
  const { token } = (await response.json()) as { token: string }
  const old = await connect(token),
    stream = await connect(token)
  const snapshot = 'devices/registry/' + ticket.id + '/frame'
  const jpeg = await new SimulatedCameraAdapter().frame(new SimulatedRobotAdapter().sample(Date.now()))
  expect((await send('frame', token, jpeg, old)).status).toBe(401)
  expect((await send('frame', token, Buffer.from([255, 216, 255, 0]), stream)).status).toBe(422)
  expect((await send('frame', token, Buffer.alloc(350000), stream, 2)).status).toBe(413)
  expect((await ui(snapshot)).status).toBe(503)
  expect((await send('frame', token, jpeg, stream, 3)).status).toBe(200)
  expect((await status()).devices[0].frame).toMatchObject({ width: 1280, height: 720 })
  expect((await ui(snapshot)).headers.get('content-type')).toBe('image/jpeg')
  expect((await ui('devices/recordings', { start: true, id: ticket.id })).status).toBe(200)
  await sleep(1250)
  await revoke(ticket.id)
  expect((await ui(snapshot)).status).toBe(503)
  await expect.poll(async () => (await status()).recording).toBeNull()
  const clips = (await (await ui('devices/recordings')).json()) as { id: string; source: string }[]
  expect(clips[0]?.source).toBe('testCamera')
  expect(await (await ui('devices/storage')).json()).toMatchObject({
    limit: 1024 * 1024 ** 2,
    used: expect.any(Number),
  })
  expect(await (await ui('diagnostics')).json()).toMatchObject({ used: 0 })
  const path = 'devices/recordings/' + clips[0].id
  expect((await ui(path)).status).toBe(200)
  expect((await ui(path, undefined, 'GET', viewer)).status).toBe(403)
  expect((await ui('recordings/' + clips[0].id)).status).toBe(400)
  expect((await ui(path, undefined, 'DELETE')).status).toBe(200)
})
it('stops when frames go stale even with fresh camera telemetry, and waits for a manual restart', async () => {
  const ticket = await issue('testCamera')
  const r = await send('register', ticket.token, {
    protocolVersion: 1,
    model: 'testCamera',
    firmware: 'test',
    capabilities: ['signal', 'jpeg'],
  })
  const { token } = (await r.json()) as { token: string }
  const stream = await connect(token)
  const jpeg = await new SimulatedCameraAdapter().frame(new SimulatedRobotAdapter().sample(Date.now()))
  const path = 'devices/recordings'
  const start = { start: true, id: ticket.id }
  expect((await ui(path, start)).status).toBe(409)
  expect((await send('frame', token, jpeg, stream)).status).toBe(200)
  expect((await ui(path, { ...start, profile: { seconds: -1, quality: 'standard' } })).status).toBe(400)
  expect((await ui(path, start)).status).toBe(200)
  await sleep(1250)
  expect((await send('telemetry', token, { signal: -50 }, stream, 2)).status).toBe(200)
  await expect.poll(async () => (await status()).recording, { timeout: 6000 }).toBeNull()
  expect((await status()).devices[0]).toMatchObject({
    online: true,
    frame: null,
    readings: { signal: -50 },
  })
  const [clip] = (await (await ui(path)).json()) as { id: string; info: object }[]
  expect(clip.info).toMatchObject({ thumbnail: true, trigger: 'manual', interrupted: true })
  const thumbnail = path + '/' + clip.id + '/thumbnail'
  expect((await ui(thumbnail, undefined, 'GET', viewer)).status).toBe(403)
  const image = await ui(thumbnail)
  expect(image.headers.get('content-type')).toBe('image/jpeg')
  expect(new Uint8Array(await image.arrayBuffer()).slice(0, 2)).toEqual(new Uint8Array([255, 216]))
  expect((await send('frame', token, jpeg, stream, 3)).status).toBe(200)
  expect((await status()).recording).toBeNull()
  await revoke(ticket.id)
  expect((await ui(path + '/' + clip.id, undefined, 'DELETE')).status).toBe(200)
  expect((await ui(thumbnail)).status).toBe(404)
  expect(await (await ui('devices/storage')).json()).toMatchObject({ used: 0 })
})
it('feeds a paired CyberPi into the shared robot state without falling back to the simulator', async () => {
  const robot = async () => (await (await ui('robots', undefined, 'GET', viewer)).json()) as State
  const ticket = await issue('cyberpi')
  const response = await send('register', ticket.token, {
    model: 'cyberpi',
    firmware: '44.01.011',
    protocolVersion: 1,
    capabilities: ['battery', 'distance', 'light', 'line'],
  })
  expect(response.status).toBe(201)
  const { token } = (await response.json()) as { token: string }
  expect((await robot()).hardware).toBeNull()
  const stream = await connect(token)
  const reading = { battery: 64, distance: 'outOfRange', light: 9, line: [true, false, false, true] }
  expect((await send('telemetry', token, reading, stream)).status).toBe(200)
  const live = await robot()
  expect(live).toMatchObject({ simulated: true, hardware: { online: true, readings: reading } })
  expect(sensorView(live)).toEqual({
    source: 'cyberpi',
    live: true,
    battery: 64,
    distance: null,
    outOfRange: true,
    light: 9,
    latency: null,
    signal: null,
  })
  expect(samplePoint(live)).toMatchObject({ source: 'cyberpi', battery: 64, speed: null, latency: null })
  const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + staleMs)
  try {
    expect(sensorView(await robot())).toMatchObject({ source: 'cyberpi', live: false, battery: null })
  } finally {
    later.mockRestore()
  }
  await revoke(ticket.id)
  const after = await robot()
  expect(after.hardware).toBeNull()
  expect(sensorView(after).source).toBe('simulation')
})
