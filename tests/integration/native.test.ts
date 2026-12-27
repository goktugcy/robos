import { afterAll, beforeAll, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { connect } from 'node:net'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { WebSocket } from 'ws'
import { createServer } from '@robos/api'
import { joinCommit, joinKeys } from '../../apps/api/src/link'
import {
  robotId,
  robotSounds,
  sensorView,
  TTL,
  type Kind,
  type State,
  type RobotLinkInfo,
  type VoiceState,
} from '@robos/protocol'

// The link and safety code of firmware/cyberpi-native, built for this computer, against the
// real server. Its wheels and sensors are stand-ins; the CyberPi's own drivers are not tested.
const data = mkdtempSync(join(tmpdir(), 'robos-native-'))
const source = fileURLToPath(new URL('../../firmware/cyberpi-native/test/host.cpp', import.meta.url))
const binary = join(data, 'host')
const api = '/api/v1'
const password = randomUUID()
const mac = process.platform === 'darwin'
let app: Awaited<ReturnType<typeof createServer>>
let origin: string, cookie: string
const children: ChildProcess[] = []

// Some installations of Apple's command line tools keep the C++ headers only in the SDK.
function headers() {
  if (!mac) return []
  const path = join(execFileSync('xcrun', ['--show-sdk-path']).toString().trim(), 'usr/include/c++/v1')
  return existsSync(path) ? ['-nostdinc++', '-isystem', path] : []
}
const call = (method: string, path: string, body?: unknown) =>
  fetch(origin + api + path, {
    method,
    headers: { ...(body !== undefined && { 'content-type': 'application/json' }), cookie, origin },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const state = () => call('GET', '/robots').then((r) => r.json() as Promise<State>)
async function until<T>(check: () => T | Promise<T>, ms = 5000) {
  const end = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value as Exclude<T, false | null | undefined | ''>
    if (Date.now() > end) throw new Error('Timed out')
    await new Promise((r) => setTimeout(r, 10))
  }
}
beforeAll(async () => {
  const link = mac ? [] : ['-lcrypto', '-pthread']
  execFileSync(process.env.CXX || 'c++', [
    '-std=c++17',
    '-O1',
    ...headers(),
    '-o',
    binary,
    source,
    ...link,
  ])
  app = await createServer({
    data: join(data, 'server'),
    quiet: true,
    robot: { host: '127.0.0.1', port: 0 },
  })
  origin = await app.listen({ port: 0, host: '127.0.0.1' })
  const admin = await call('POST', '/auth/register', { name: 'admin', password })
  cookie = admin.headers.get('set-cookie')!.split(';')[0]
}, 60000)
afterAll(async () => {
  for (const child of children) child.kill()
  await app?.close()
  rmSync(data, { recursive: true, force: true })
})

function robot(port: number, id: string, token: string) {
  const child = spawn(binary, [String(port), id, token, join(data, 'key')], {
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  children.push(child)
  const events: string[] = []
  createInterface({ input: child.stdout! }).on('line', (line) => events.push(line))
  return { child, events, tell: (text: string) => child.stdin!.write(text + '\n') }
}
// A browser's sound connection: what the server said and the robot's blocks.
async function speaker(session = cookie) {
  const ws = new WebSocket(origin.replace('http', 'ws') + api + '/voice', {
    headers: { cookie: session, origin },
  })
  const blocks: Buffer[] = []
  const page = { ws, blocks, code: 0, state: null as VoiceState | null }
  ws.on('message', (raw, binary) => {
    if (binary) blocks.push(raw as Buffer)
    else page.state = JSON.parse(raw.toString())
  })
  ws.on('close', (code) => (page.code = code))
  await once(ws, 'open')
  return { ...page, now: () => page.state, code: () => page.code }
}
function pilot() {
  const ws = new WebSocket(origin.replace('http', 'ws') + api + '/control', {
    headers: { cookie, origin },
  })
  let lease: string | null = null
  let sequence = 0
  const replies: Record<string, string> = {}
  ws.on('message', (raw) => {
    const frame = JSON.parse(raw.toString())
    if (frame.messageType === 'telemetry') lease = frame.payload.lease
    else replies[frame.payload.request] = frame.payload.reason || 'ok'
  })
  function send(messageType: Kind, payload: Record<string, unknown> = {}) {
    const messageId = randomUUID()
    const timestamp = Date.now()
    const drive = messageType === 'drive' && { commandExpiration: timestamp + TTL }
    const head = { protocolVersion: 1, messageId, robotId, deviceId: 'cyberpi', sequence: ++sequence }
    ws.send(JSON.stringify({ ...head, timestamp, messageType, ...drive, payload }))
    return until(() => replies[messageId])
  }
  return { ws, send, lease: () => lease }
}

test('the native firmware keeps its safety rules and frame formats', () => {
  expect(execFileSync(binary).toString()).toContain('self test ok')
  // Every sound the panel offers. An unknown one ends with an error.
  for (const name of robotSounds) execFileSync(binary, [name])
})

test('the native firmware pairs, reports, drives and stops', async () => {
  const { id, token, port } = await (await call('POST', '/robot/invitations', {})).json()
  let r = robot(port, id, token)
  await until(() => r.events.includes('online'))
  const live = await until(async () => {
    const s = await state()
    return s.robot.online && s.volts && s.robot.rtt !== null ? s : null
  })
  expect(live).toMatchObject({ online: true, ready: true, volts: 3.99 })
  expect(live.robot).toMatchObject({
    paired: true,
    firmware: expect.stringMatching(/^robot\d+-rasta\.\d+$/),
    state: 'ok',
  })
  expect(sensorView(live)).toMatchObject({ source: 'mbot2', live: true, distance: 80 })
  expect(live).toMatchObject({ charge: 'charging', heading: 0, line: [true, false, false, true] })
  expect(live.hardware?.readings).toMatchObject({
    light: 40,
    loudness: 25,
    orientation: [0, 0, 0],
    gyro: [0, 0, 0],
  })
  await until(() => r.events.some((e) => e.startsWith('screen status A stop')))
  expect((await call('POST', '/robot/sound', { sound: 'hello' })).status).toBe(202)
  await until(() => r.events.some((e) => /^sound hello \d+$/.test(e)))

  const p = pilot()
  await once(p.ws, 'open')
  const wheels = () =>
    r.events.filter((e) => e.startsWith('wheels')).map((e) => e.split(' ').slice(1, 3).join(' '))
  const drive = async () => {
    expect(await p.send('acquire')).toBe('ok')
    const lease = await until(p.lease)
    expect(await p.send('drive', { left: 0.5, right: 0.5, lease })).toBe('ok')
    await until(() => wheels().at(-1) === '38 38')
  }
  expect(wheels()).toEqual([])
  await drive()
  // No further commands: the wheels stop by themselves.
  await until(() => wheels().at(-1) === '0 0', 1000)

  // Something steps in front of the moving robot.
  await until(async () => (await state()).owner === null)
  await drive()
  r.tell('range 9')
  await until(() => wheels().at(-1) === '0 0', 200)
  await until(async () => (await state()).impact?.kind === 'obstacle')
  r.tell('range 80')

  // Button A holds the robot and shows in the panel.
  r.tell('a')
  await until(async () => (await state()).robot.state === 'latch')
  r.tell('b')
  await until(async () => (await state()).robot.state === 'ok')

  // Standby: no sensor reports and no wheel turns, but the robot stays and tells its battery.
  expect((await call('PATCH', '/settings', { mode: 'standby' })).status).toBe(200)
  await until(() => r.events.includes('standby'))
  const asleep = await until(async () => {
    const s = await state()
    return s.hardware?.readings.distance === undefined ? s : null
  })
  expect(asleep).toMatchObject({ ready: false, online: true, volts: 3.99, charge: 'charging' })
  expect(Object.keys(asleep.hardware!.readings)).toEqual(['battery'])
  expect(await p.send('acquire')).toBe('busy')
  // Longer than a silence that ends the connection of a robot that is awake.
  await new Promise((done) => setTimeout(done, 4500))
  expect((await state()).robot).toMatchObject({ online: true, state: 'ok' })
  expect(r.events.some((e) => e.startsWith('offline'))).toBe(false)
  expect((await call('PATCH', '/settings', { mode: 'balanced' })).status).toBe(200)
  await until(() => r.events.includes('awake'))
  await until(async () => (await state()).hardware?.readings.distance === 80, 1500)
  expect((await state()).robot.online).toBe(true)

  // Sound in both directions, on a connection of its own.
  const a = await speaker()
  const b = await speaker()
  a.ws.send(JSON.stringify({ listen: true, talk: false }))
  await until(() => a.blocks.length > 5)
  expect(a.blocks.every((block) => block.length === 320 && block.every((v) => v === block[0]))).toBe(
    true,
  )
  expect(a.blocks[5]![0]! - a.blocks[0]![0]!).toBe(5)
  expect(b.blocks).toHaveLength(0)
  b.ws.send(Buffer.alloc(320, 9)) // not switched on: not played
  b.ws.send(JSON.stringify({ listen: false, talk: true }))
  await until(() => b.now()?.talk)
  await until(() => r.events.includes('voice on'))
  a.ws.send(JSON.stringify({ listen: true, talk: true }))
  await until(() => a.now()?.talker === 'admin')
  expect(a.now()).toMatchObject({ ready: true, muted: false, listen: true, talk: false })
  a.ws.send(Buffer.alloc(320, 8)) // somebody else is speaking
  b.ws.send(Buffer.alloc(320, 7))
  await until(() => r.events.some((e) => /^voice 7 \d+$/.test(e)))
  expect(r.events.some((e) => /^voice [89] \d+$/.test(e))).toBe(false)
  // Driving works at the same time.
  await until(async () => (await state()).owner === null)
  await drive()
  await until(() => wheels().at(-1) === '0 0', 1000)
  // Closing the pages closes the microphone on the robot.
  b.ws.close()
  a.ws.close()
  await until(() => r.events.includes('voice off'))
  await call('POST', '/auth/users', { name: 'guest', role: 'viewer', password })
  const login = await call('POST', '/auth/login', { name: 'guest', password })
  const guest = await speaker(login.headers.get('set-cookie')!.split(';')[0])
  await until(guest.code)
  expect(guest.code()).toBe(4003)
  const c = await speaker()
  c.ws.send(JSON.stringify({ listen: true, talk: false }))
  await until(() => c.blocks.length > 2)

  // The program restarts and comes back with its stored key, not the used invitation.
  r.child.kill()
  await until(async () => !(await state()).robot.online)
  r = robot(port, id, token)
  await until(async () => (await state()).robot.online)
  // The page that listens hears the robot again.
  const heard = c.blocks.length
  await until(() => c.blocks.length > heard + 2)
  await until(async () => (await state()).owner === null)
  await drive()
  // Losing the server while driving stops the wheels at once.
  expect((await call('DELETE', '/robot')).status).toBe(200)
  await until(() => wheels().at(-1) === '0 0', 500)
  await until(() => r.events.some((e) => e.startsWith('refused')))
  await until(() => c.now()?.ready === false)
  c.ws.close()
  p.ws.close()
}, 30000)

test('an unpaired robot asks to pair and does so once both sides confirm the code', async () => {
  const pairing = async () => ((await (await call('GET', '/robot/link')).json()) as RobotLinkInfo).join
  const { port } = await (await call('POST', '/robot/invitations', {})).json()
  rmSync(join(data, 'key'), { force: true })
  // Its invitation is unknown to the server, as after an unpairing.
  let r = robot(port, randomUUID(), 'old')
  const code = (await until(() => r.events.find((e) => e.startsWith('code ')))).slice(5)
  const waiting = await until(pairing)
  expect(waiting).toMatchObject({ code, confirmed: false })
  // The panel's confirmation alone does nothing, and a wrong code is refused.
  const wrong = code === '000000' ? '000001' : '000000'
  expect((await call('POST', '/robot/join', { code: wrong })).status).toBe(409)
  expect((await call('POST', '/robot/join', { code })).status).toBe(200)
  await new Promise((done) => setTimeout(done, 200))
  expect((await state()).robot.paired).toBe(false)
  r.tell('confirm')
  await until(() => r.events.includes('paired'))
  await until(async () => (await state()).robot.online)
  expect(r.events).toContain('invitation dropped')
  expect(await pairing()).toBeNull()
  // It keeps the key, and nobody else can ask while it is paired.
  r.child.kill()
  await until(async () => !(await state()).robot.online)
  r = robot(port, '', '')
  await until(() => r.events.includes('online'))
  const other = connect(port, '127.0.0.1')
  other.write('JOIN|2|' + 'a'.repeat(64) + '|robot31-rasta.1|light\n')
  expect((await once(other, 'data')).toString()).toBe('NO|busy\n')
  // Unpaired in the panel, it asks again.
  await call('DELETE', '/robot')
  const again = (await until(() => r.events.find((e) => e.startsWith('code ')))).slice(5)
  // Confirmed on the robot first this time. The order does not matter.
  await until(pairing)
  r.tell('confirm')
  await until(async () => (await pairing())?.confirmed)
  expect((await state()).robot.paired).toBe(false)
  expect((await call('POST', '/robot/join', { code: again })).status).toBe(200)
  await until(async () => (await state()).robot.online)
  await call('DELETE', '/robot')
  r.child.kill()
}, 20000)

test('a pairing request with another key than the promised one is refused', async () => {
  const { port } = await (await call('POST', '/robot/invitations', {})).json()
  const socket = connect(port, '127.0.0.1')
  let text = ''
  socket.on('data', (part) => (text += part))
  const promised = joinKeys().own
  socket.write('JOIN|2|' + joinCommit(promised) + '|robot31-rasta.1|light\n')
  await until(() => text.startsWith('KEY|'))
  socket.write('OPEN|' + joinKeys().own + '\n')
  await until(() => text.includes('NO|denied'))
  expect(((await (await call('GET', '/robot/link')).json()) as RobotLinkInfo).join).toBeNull()
})

test('the sound connection needs the paired robot, its session and its key', async () => {
  const { id, token, port } = await (await call('POST', '/robot/invitations', {})).json()
  const ask = async (robot: string) => {
    const socket = connect(port, '127.0.0.1')
    let text = ''
    socket.on('data', (part) => (text += part))
    await once(socket, 'connect')
    socket.write('VOICE|2|' + robot + '|' + 'a'.repeat(32) + '\n')
    await Promise.race([once(socket, 'close'), until(() => text.startsWith('CHAL'))])
    if (text.startsWith('CHAL')) socket.write('PROOF|' + 'b'.repeat(64) + '\n')
    await until(() => socket.closed)
    return text
  }
  expect(await ask(id)).not.toContain('OK')
  const r = robot(port, id, token)
  await until(() => r.events.includes('online'))
  expect(await ask(id)).not.toContain('OK')
  expect(await ask(randomUUID())).not.toContain('OK')
  expect((await state()).robot.online).toBe(true)
  await call('DELETE', '/robot')
}, 20000)
