import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import type { ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from '@robos/api'
import { defaultPower, type CameraLook, type RobotInvitation, type State } from '@robos/protocol'
import { jpegSize, LinkCamera } from '../../apps/api/src/camera'
import { TestCamera } from '../camera'
import { buildCamera, startCamera } from '../film'

// The connection code of firmware/cams3, built for this computer, against the real server. Its
// pictures are drawn; the unit's sensor and Wi-Fi are not tested.
const data = mkdtempSync(join(tmpdir(), 'robos-camera-'))
const binary = join(data, 'host')
const children: ChildProcess[] = []
let app: Awaited<ReturnType<typeof createServer>>
let origin: string, cookie: string, viewer: string, picture: Buffer

const call = (method: string, path: string, body?: unknown, session = cookie) =>
  fetch(origin + '/api/v1' + path, {
    method,
    headers: {
      ...(body !== undefined && { 'content-type': 'application/json' }),
      cookie: session,
      origin,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const state = () => call('GET', '/robots').then((r) => r.json() as Promise<State>)
const online = (on = true) => expect.poll(async () => (await state()).camera, { timeout: 6000 }).toBe(on)
beforeAll(async () => {
  buildCamera(binary)
  picture = await new TestCamera().frame()
  // As some sensors do: zeros after the end of the picture.
  writeFileSync(join(data, 'picture.jpg'), Buffer.concat([picture, Buffer.alloc(9)]))
  app = await createServer({
    data: join(data, 'server'),
    quiet: true,
    robot: { host: '127.0.0.1', port: 0 },
  })
  origin = await app.listen({ port: 0, host: '127.0.0.1' })
  const session = (r: Response) => r.headers.get('set-cookie')!.split(';')[0]
  const account = { name: 'admin', password: randomUUID() }
  cookie = session(await call('POST', '/auth/register', account, ''))
  const other = { name: 'guest', password: randomUUID(), role: 'viewer' }
  expect((await call('POST', '/auth/users', other)).ok).toBe(true)
  viewer = session(await call('POST', '/auth/login', { name: 'guest', password: other.password }, ''))
}, 60000)
afterAll(async () => {
  for (const child of children) child.kill()
  await app?.close()
  rmSync(data, { recursive: true, force: true })
})
function camera(invite: RobotInvitation) {
  const started = startCamera(binary, invite, join(data, 'key'), join(data, 'picture.jpg'))
  children.push(started.child)
  return started
}
const invite = async () =>
  (await call('POST', '/camera/invitations', {})).json() as Promise<RobotInvitation>
const frame = (after?: string, session = cookie) =>
  call('GET', '/camera/frame' + (after === undefined ? '' : '?after=' + after), undefined, session)

test('reads the size of a JPEG and refuses anything torn', () => {
  expect(jpegSize(picture)).toEqual({ width: 1280, height: 720, end: picture.length })
  expect(jpegSize(picture.subarray(0, picture.length - 40))).toBeNull()
  expect(jpegSize(Buffer.alloc(400))).toBeNull()
  expect(jpegSize(Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(200, 0xff)]))).toBeNull()
})

test('analysis alone asks the camera for its own few pictures, a viewer for all', async () => {
  const camera = new LinkCamera(() => ({ ...defaultPower, fps: 15 }))
  const lines: string[] = []
  const write = (line: string) => lines.push(line)
  const clock = vi.spyOn(Date, 'now')
  const rate = (time: number) => {
    clock.mockReturnValue(time)
    camera.receive(Buffer.concat([Buffer.from([73, 0, 0, 1]), Buffer.from('-')]))
    camera.tick()
    return Number(lines.at(-1)!.trim().split('|').at(-1))
  }
  try {
    clock.mockReturnValue(100000)
    camera.attach({ write, destroyed: false } as unknown as Socket, 'test')
    expect(rate(102000)).toBe(1)
    await camera.sample(4).catch(() => {})
    expect(rate(104000)).toBe(4)
    await camera.frame().catch(() => {})
    expect(rate(106000)).toBe(15)
    await camera.sample(0.5).catch(() => {})
    expect(rate(110000)).toBe(1)
  } finally {
    clock.mockRestore()
  }
})

test('the camera firmware pairs, shows its picture, follows the settings and stays revoked', async () => {
  expect((await frame()).status).toBe(503)
  expect(await state()).toMatchObject({ camera: false, cam: { paired: false, online: false } })
  expect((await state()).capabilities).not.toContain('camera')
  expect((await call('POST', '/camera/invitations', {}, viewer)).status).toBe(403)

  const ticket = await invite()
  // The bench gateway does not take the main camera's invitation.
  const stolen = await fetch(origin + '/api/v1/gateway/register', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + ticket.token, 'content-type': 'application/json' },
    body: '{"protocolVersion":1,"model":"cams3","firmware":"x-1","capabilities":["jpeg"]}',
  })
  expect(stolen.status).toBe(401)
  const first = camera(ticket)
  await online()
  expect(await state()).toMatchObject({
    capabilities: expect.arrayContaining(['camera', 'snapshot', 'record']),
    cam: { paired: true, online: true, firmware: 'cams3-rasta.5', width: 1280, height: 720 },
    robot: { paired: false },
  })
  await expect.poll(async () => (await state()).cam.signal).toBe(-58)
  expect((await call('POST', '/camera/invitations', {})).status).toBe(409)

  // Every signed-in user sees the picture, and nobody else.
  expect((await frame(undefined, '')).status).toBe(401)
  const seen = await frame(undefined, viewer)
  expect(seen.headers.get('content-type')).toBe('image/jpeg')
  expect(Buffer.from(await seen.arrayBuffer()).equals(picture)).toBe(true)

  // A viewer who asks for the next picture gets each one once, at the power mode's pace.
  let last = '0'
  const numbers: number[] = []
  const start = Date.now()
  while (numbers.length < 9) {
    const next = await frame(last)
    expect(next.status).toBe(200)
    last = next.headers.get('x-robos-frame')!
    numbers.push(Number(last))
    await next.arrayBuffer()
  }
  expect(new Set(numbers).size).toBe(9)
  expect(Date.now() - start).toBeGreaterThan(400)
  expect(Date.now() - start).toBeLessThan(3500)

  const look = (body: CameraLook, session = cookie) => call('PUT', '/camera/settings', body, session)
  expect((await look({ size: 'vga', flip: true, light: 'dim' }, viewer)).status).toBe(403)
  expect((await look({ size: 'vga', flip: true, light: 'dim' })).status).toBe(200)
  await expect.poll(() => first.events).toContain('show vga 1 3')
  // One recording keeps one size.
  expect((await call('POST', '/recordings', { start: true })).status).toBe(200)
  expect((await look({ size: 'hd', flip: true, light: 'dim' })).status).toBe(409)
  expect((await look({ size: 'vga', flip: false, light: 'dim' })).status).toBe(200)
  expect((await call('POST', '/recordings', { start: false })).status).toBe(200)
  // The largest size is slower by itself.
  await expect.poll(async () => (await state()).recording).toBeNull()
  expect((await look({ size: 'fhd', flip: false, light: 'dim' })).status).toBe(200)
  await expect.poll(() => first.events).toContain('show fhd 0 2')

  // In standby its sensor is off, but it stays connected and is back at once.
  const mode = (mode: string) => call('PATCH', '/settings', { mode })
  expect((await call('POST', '/recordings', { start: true })).status).toBe(200)
  expect((await mode('standby')).status).toBe(200)
  await online(false)
  await expect.poll(async () => (await state()).recording).toBeNull()
  expect((await frame()).status).toBe(503)
  expect((await call('POST', '/recordings', { start: true })).status).toBe(409)
  await expect.poll(() => first.events).toContain('standby')
  // Longer than a silence that would end the connection of a camera that is awake.
  await new Promise((done) => setTimeout(done, 9000))
  expect((await state()).cam).toMatchObject({ connected: true, online: false, card: null })
  expect(first.events.filter((event) => event.startsWith('offline'))).toEqual([])
  const heard = (await state()).events.map((event) => event.event)
  expect(heard).not.toContain('cameraDisconnected')
  const woken = first.events.length
  const asked = Date.now()
  expect((await mode('balanced')).status).toBe(200)
  await online()
  expect(Date.now() - asked).toBeLessThan(1500)
  expect(first.events.slice(woken)).toContain('awake')

  // The stored key brings it back without the invitation.
  first.child.kill()
  await online(false)
  expect((await frame()).status).toBe(503)
  const second = camera(ticket)
  await online()

  expect((await call('DELETE', '/camera', undefined, viewer)).status).toBe(403)
  expect((await call('DELETE', '/camera')).status).toBe(200)
  await online(false)
  await expect.poll(() => second.events).toContain('refused denied')
  expect((await state()).cam).toMatchObject({ paired: false, connected: false, address: null })
  second.child.kill()
}, 30000)

test('a wrong proof and broken packets are refused', async () => {
  const ticket = await invite()
  const talk = (lines: string[]) =>
    new Promise<string>((resolve) => {
      let heard = ''
      const socket = connect(ticket.port, '127.0.0.1', () => socket.write(lines.shift()! + '\n'))
      socket.on('data', (part) => {
        heard += part
        const line = lines.shift()
        if (line) socket.write(line + '\n')
      })
      socket.on('close', () => resolve(heard))
    })
  const hello = (name: string) => ['CAMNEW', '2', ticket.id, 'ab'.repeat(16), name].join('|')
  expect(await talk([hello('cams3-x'), 'PROOF|' + '0'.repeat(64)])).toMatch(
    /^CHAL\|\w{32}\nNO\|denied\n$/,
  )
  expect(await talk([hello('robot31-x')])).toBe('NO|invalid\n')
  expect((await state()).cam).toMatchObject({ paired: false, pending: true })
})
