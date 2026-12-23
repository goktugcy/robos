import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { connect as tcp, type Socket } from 'node:net'
import { fileURLToPath } from 'node:url'
import { WebSocket } from 'ws'
import { createServer } from '@robos/api'
import { robotId, sensorView, TTL, type Kind, type State } from '@robos/protocol'
import { deriveKey, gaveWay, linkVersion, proof, readings, RobotSession } from '../../apps/api/src/link'
import { screenLines } from '../../packages/shared'

const data = mkdtempSync(join(tmpdir(), 'robos-link-'))
const firmware = fileURLToPath(new URL('../../firmware/cyberpi', import.meta.url))
// The server installs a copy of the robot program one version ahead of the robot's.
const current = readFileSync(join(firmware, 'robot.py'), 'utf8')
const next = Number(/^VERSION = "(\d+)"$/m.exec(current)![1]) + 1
const program = join(data, 'robot-next.py')
const api = '/api/v1'
const password = randomUUID()
let app: Awaited<ReturnType<typeof createServer>>
let origin: string, cookie: string, viewer: string
const children: ChildProcess[] = []

async function call(method: string, path: string, body?: unknown, token = cookie) {
  return fetch(origin + api + path, {
    method,
    headers: {
      ...(body !== undefined && { 'content-type': 'application/json' }),
      cookie: token,
      origin,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}
const session = (r: Response) => r.headers.get('set-cookie')!.split(';')[0]
const state = () => call('GET', '/robots').then((r) => r.json() as Promise<State>)
async function until<T>(
  check: () => T | Promise<T>,
  ms = 5000,
): Promise<Exclude<T, false | null | undefined | ''>> {
  const end = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value as Exclude<T, false | null | undefined | ''>
    if (Date.now() > end) throw new Error('Timed out')
    await new Promise((r) => setTimeout(r, 25))
  }
}
beforeAll(async () => {
  writeFileSync(program, current.replace(/^VERSION = "\d+"$/m, 'VERSION = "' + next + '"'))
  app = await createServer({ data, quiet: true, robot: { host: '127.0.0.1', port: 0 }, program })
  origin = await app.listen({ port: 0, host: '127.0.0.1' })
  cookie = session(await call('POST', '/auth/register', { name: 'admin', password }, ''))
  await call('POST', '/auth/users', { name: 'viewer', password, role: 'viewer' })
  viewer = session(await call('POST', '/auth/login', { name: 'viewer', password }, ''))
})
afterAll(async () => {
  for (const child of children) child.kill()
  await app.close()
  rmSync(data, { recursive: true, force: true })
})

// The CyberPi program itself, on CPython with fake hardware, against this server.
function robot(port: number, id: string, token: string, key = 'robot-key') {
  const child = spawn(
    'python3',
    ['test_robot.py', 'interop', 'robot.py', join(data, key), String(port), id, token],
    { cwd: firmware, stdio: ['ignore', 'pipe', 'inherit'] },
  )
  children.push(child)
  const events: unknown[][] = []
  createInterface({ input: child.stdout! }).on('line', (line) => events.push(JSON.parse(line)))
  return events
}

function pilot() {
  const ws = new WebSocket(origin.replace('http', 'ws') + api + '/control', {
    headers: { cookie, origin },
  })
  let lease: string | null = null,
    sequence = 0
  const replies: Record<string, string> = {}
  ws.on('message', (raw) => {
    const frame = JSON.parse(raw.toString())
    if (frame.messageType === 'telemetry') lease = frame.payload.lease
    else replies[frame.payload.request] = frame.payload.reason || 'ok'
  })
  function send(messageType: Kind, payload: Record<string, unknown> = {}) {
    const messageId = randomUUID(),
      timestamp = Date.now()
    ws.send(
      JSON.stringify({
        protocolVersion: 1,
        messageId,
        robotId,
        deviceId: 'cyberpi',
        sequence: ++sequence,
        timestamp,
        messageType,
        ...(messageType === 'drive' && { commandExpiration: timestamp + TTL }),
        payload,
      }),
    )
    return until(() => replies[messageId])
  }
  return { ws, send, lease: () => lease }
}

test('pairs the CyberPi program over the link, drives it under a lease and stops it', async () => {
  expect((await call('POST', '/robot/invitations', {}, viewer)).status).toBe(403)
  expect((await call('POST', '/robot/target', { target: 'mbot2' })).status).toBe(409)
  const invite = await call('POST', '/robot/invitations', {})
  expect(invite.status).toBe(201)
  const { id, token, port, addresses } = await invite.json()
  expect(Array.isArray(addresses)).toBe(true)
  expect((await state()).robot).toMatchObject({ paired: false, pending: true, online: false })

  const events = robot(port, id, token)
  await until(() => events.some((e) => e[0] === 'online'))
  const live = await until(async () => {
    const s = await state()
    return s.robot.online && s.hardware?.readings.battery === 76 && s
  })
  expect(live.target).toBe('simulator')
  expect(live.robot).toMatchObject({
    paired: true,
    pending: false,
    firmware: expect.stringMatching(/^robot\d+-test$/),
    state: 'ok',
    address: '127.0.0.1',
  })
  expect(sensorView(live)).toMatchObject({ source: 'mbot2', live: true, battery: 76, distance: 80 })
  // The saved lights reach the robot when it connects: both eyes and the CyberPi's LEDs.
  await until(() => events.some((e) => e[0] === 'eyes' && e[1] === 100 && e[2] === 'all'))
  await until(() => events.some((e) => e.join() === 'led,0,186,255'))
  await until(() => events.some((e) => e.join() === 'line,off'))
  const change = { eyeLight: 40, lights: '#FF8800', lineLight: 'green' }
  expect((await call('PATCH', '/settings', change)).status).toBe(200)
  await until(() => events.some((e) => e[0] === 'eyes' && e[1] === 40))
  await until(() => events.some((e) => e.join() === 'line,green'))
  await until(() => events.some((e) => e.join() === 'led,255,136,0'))
  expect(await state()).toMatchObject({ eyeLight: 40, lineLight: 'green' })
  expect((await call('PATCH', '/settings', { lineLight: 'pink' })).status).toBe(400)
  expect((await call('PATCH', '/settings', { lineLight: 'off' })).status).toBe(200)
  await until(() => events.filter((e) => e.join() === 'line,off').length === 2)
  // The screen shows the link and battery state, then the display text without accents.
  await until(() => events.some((e) => e.join() === 'screen,Battery 75%'))
  const text = { screen: 'text', display: 'Merhaba dünya, ışıklı İstanbul' }
  expect((await call('PATCH', '/settings', text)).status).toBe(200)
  await until(() => events.some((e) => e.join() === 'screen,isikli Istanbul'))
  expect(events.filter((e) => e[0] === 'screen').slice(-2)).toEqual([
    ['screen', 'Merhaba dunya,'],
    ['screen', 'isikli Istanbul'],
  ])
  // Sounds play on the CyberPi's speaker at the saved volume.
  expect((await call('POST', '/robot/sound', { sound: 'hello' }, viewer)).status).toBe(403)
  expect((await call('POST', '/robot/sound', { sound: 'no such sound' })).status).toBe(400)
  expect((await call('POST', '/robot/sound', { tone: 10 })).status).toBe(400)
  expect((await call('POST', '/robot/sound', { sound: 'hello' })).status).toBe(202)
  await until(() => events.some((e) => e.join() === 'play,hello'))
  expect((await call('POST', '/robot/sound', { tone: 880 })).status).toBe(202)
  await until(() => events.some((e) => e.join() === 'tone,880,0.2'))
  const volume = (await state()).volume
  expect(events.filter((e) => e[0] === 'volume')).toEqual([['volume', volume]])
  expect((await call('PATCH', '/settings', { volume: 0 })).status).toBe(200)
  const muted = await call('POST', '/robot/sound', { sound: 'hello' })
  expect(muted.status).toBe(409)
  expect(await muted.json()).toEqual({ error: 'muted' })
  expect((await call('PATCH', '/settings', { volume })).status).toBe(200)
  // Battery and encoders are slow reads, refreshed one per report.
  await until(async () => (await state()).hardware?.readings.encoderAngles?.[1] === 2469134)
  await until(async () => (await state()).robot.rtt !== null)
  // The header and history show the measured round trip, not the simulator's figures.
  const linked = await state()
  expect(sensorView(linked)).toMatchObject({ signal: null, latency: linked.robot.rtt })

  expect((await call('POST', '/robot/target', { target: 'mbot2' }, viewer)).status).toBe(403)
  expect((await call('POST', '/robot/target', { target: 'mbot2' })).status).toBe(200)
  const driving = await state()
  expect(driving).toMatchObject({ target: 'mbot2', simulated: false, online: true, battery: 76 })

  const p = pilot()
  await once(p.ws, 'open')
  expect(await p.send('acquire')).toBe('ok')
  const lease = await until(p.lease)
  expect(await p.send('drive', { left: 0.5, right: 0.5, lease })).toBe('ok')
  // Half of the 60 % cap above the 15 % floor where the wheels start to move.
  await until(() => events.some((e) => e[0] === 'power' && e[1] === 38 && e[2] === -38))
  // The fake robot shakes while its wheels turn, which reaches the driver as a knock.
  const knock = await until(async () => (await state()).impact)
  expect(knock).toMatchObject({ kind: 'bump', speed: 0.63, strength: 0.55 })
  // No further commands: the server deadline and the robot watchdog both stop the wheels.
  const before = events.length
  await until(() => events.slice(before).some((e) => e[0] === 'stop'), 1000)
  await until(async () => (await state()).owner === null)

  expect(await p.send('acquire')).toBe('ok')
  // Switching back to the simulator releases the lease and stops the robot.
  expect((await call('POST', '/robot/target', { target: 'simulator' })).status).toBe(200)
  await until(async () => (await state()).owner === null)
  p.ws.close()

  expect((await call('DELETE', '/robot')).status).toBe(200)
  await until(() => events.some((e) => e[0] === 'refused' && e[1] === 'denied'))
  const after = await state()
  expect(after.robot).toMatchObject({ paired: false, pending: false, online: false })
  expect(after.hardware).toBeNull()
  expect(after.target).toBe('simulator')
})

test('installs a newer robot program over the link, and the robot restarts into it', async () => {
  const { id, token, port } = await (await call('POST', '/robot/invitations', {})).json()
  const events = robot(port, id, token, 'update-key')
  const version = Number(/^VERSION = "(\d+)"$/m.exec(current)![1])
  await until(async () => (await state()).robot.firmware === 'robot' + version + '-test')
  expect((await (await call('GET', '/robot/link')).json()).program).toBe(next)
  expect((await call('POST', '/robot/program', {}, viewer)).status).toBe(403)
  expect((await call('POST', '/robot/target', { target: 'mbot2' })).status).toBe(200)

  const started = await call('POST', '/robot/program', {})
  expect(started.status).toBe(202)
  expect(await started.json()).toEqual({ version: next, size: Buffer.byteLength(current) })
  // The robot restarts, so it leaves the drive at once.
  expect((await state()).target).toBe('simulator')
  expect((await call('POST', '/robot/program', {})).status).toBe(409)
  await until(() => events.some((e) => e.join() === 'restart,' + next))
  await until(() => events.some((e) => e.join() === 'online,' + next))
  const done = await until(async () => {
    const { robot } = await state()
    return robot.update?.state === 'installed' && robot
  })
  expect(done).toMatchObject({
    online: true,
    firmware: 'robot' + next + '-test',
    update: { version: next, progress: 1, reason: null },
  })
  // The robot stored the server's file, which carries no settings, and confirmed it once
  // the new version reached the server.
  const stored = readFileSync(join(data, 'update-key.py'))
  expect(stored.equals(readFileSync(program))).toBe(true)
  expect(stored.toString()).toMatch(/^WIFI_PASSWORD = ""$/m)
  const digest = createHash('sha256').update(stored).digest('hex')
  expect(readFileSync(join(data, 'update-key.txt'), 'utf8')).toBe(next + ' ' + digest + ' good 1\n')
  const again = await call('POST', '/robot/program', {})
  expect(again.status).toBe(409)
  expect(await again.json()).toEqual({ error: 'programCurrent' })

  expect((await call('DELETE', '/robot')).status).toBe(200)
  await until(() => events.some((e) => e[0] === 'refused'))
}, 20000)

test('reads from the previous program why an installed version gave way', () => {
  expect(gaveWay('v24 up=6 last=app25-crashed n=13', 25)).toBe('crashed')
  expect(gaveWay('v24 up=6 last=app25-offline n=13', 25)).toBe('offline')
  expect(gaveWay('v24 up=6 last=app25-error n=13', 25)).toBe('error')
  expect(gaveWay('v24 up=6 last=app25-crashed n=13', 26)).toBeNull()
  expect(gaveWay('v24 up=6 last=silent-3012ms n=13', 25)).toBeNull()
  expect(gaveWay(null, 25)).toBeNull()
})

test('sends an update in acknowledged parts and keeps the wheels still meanwhile', () => {
  const written: string[] = []
  const key = randomBytes(32),
    sn = '1'.repeat(32),
    dn = '2'.repeat(32)
  const open = (firmware: string) => {
    const socket = {
      destroyed: false,
      write: (text: string) => written.push(text),
      destroy: () => (socket.destroyed = true),
    }
    return new RobotSession(randomUUID(), firmware, ['distance'], socket as never, (text) =>
      proof(key, text, sn, dn),
    )
  }
  const source = randomBytes(2000)
  expect(open('robot21-44.01.011').install(22, source)).toBe('programUnsupported')
  expect(open('robot22-44.01.011').install(22, source)).toBe('programCurrent')
  const session = open('robot22-44.01.011')
  const results: string[] = []
  session.onUpdate = (u) => results.push(u.state + ' ' + u.reason)
  expect(session.install(23, source)).toBeNull()
  const digest = createHash('sha256').update(source).digest('hex')
  expect(written).toEqual([
    'S|1\n',
    'U|2|23|2000|' + digest + '|' + proof(key, 'update|23|2000|' + digest, sn, dn) + '\n',
  ])
  expect(session.install(23, source)).toBe('updateBusy')
  expect(session.drive(30, 30, 250)).toBe(false)
  // Four parts go out once the robot is ready, and together they are the program.
  expect(session.receive('U|1|ready|0')).toBe(true)
  const parts = written.slice(2).map((w) => w.trim().split('|'))
  expect(parts.map((p) => [p[0], p[2]])).toEqual([
    ['F', '0'],
    ['F', '576'],
    ['F', '1152'],
    ['F', '1728'],
  ])
  expect(Buffer.concat(parts.map((p) => Buffer.from(p[3], 'base64'))).equals(source)).toBe(true)
  expect(session.receive('U|2|got|1152')).toBe(true)
  expect(session.update).toMatchObject({ state: 'sending', progress: 0.576 })
  expect(session.receive('U|3|done|23')).toBe(true)
  expect(session.update).toMatchObject({ state: 'restarting', progress: 1 })
  expect(results).toEqual(['restarting null'])
  expect(session.drive(30, 30, 250)).toBe(true)

  // The robot's refusal, an answer that does not fit, silence and a lost connection.
  const refused = open('robot22-44.01.011')
  refused.install(23, source)
  expect(refused.receive('U|1|failed|denied')).toBe(true)
  expect(refused.update).toMatchObject({ state: 'failed', reason: 'denied', progress: 0 })
  const odd = open('robot22-44.01.011')
  odd.install(23, source)
  expect(odd.receive('U|1|got|576')).toBe(false)
  expect(odd.reason).toBe('rejected update')
  const quiet = open('robot22-44.01.011')
  quiet.install(23, source, 1000)
  expect(quiet.stalled(16000)).toBe(false)
  expect(quiet.stalled(16001)).toBe(true)
  expect(quiet).toMatchObject({
    reason: 'update stalled',
    update: { state: 'failed', reason: 'stalled' },
  })
  const lost = open('robot22-44.01.011')
  lost.install(23, source)
  lost.ended()
  expect(lost.update).toMatchObject({ state: 'failed', reason: 'disconnected' })
})

async function lines(socket: Socket) {
  const queue: string[] = []
  createInterface({ input: socket }).on('line', (l) => queue.push(l))
  return () => until(() => queue.shift())
}

test('refuses unknown robots, wrong proofs, garbage and replayed frames', async () => {
  const { id, token, port } = await (await call('POST', '/robot/invitations', {})).json()
  const dial = async () => {
    const socket = tcp(port, '127.0.0.1')
    await once(socket, 'connect')
    return { socket, next: await lines(socket) }
  }
  const caps = 'battery,distance'
  const dn = randomBytes(16).toString('hex')

  let c = await dial()
  c.socket.write('HELLO|' + linkVersion + '|' + randomUUID() + '|' + dn + '|fw|' + caps + '\n')
  expect(await c.next()).toBe('NO|denied')

  // A robot program from before link 2, which signed every frame, is told to update.
  c = await dial()
  c.socket.write('HELLO|1|' + randomUUID() + '|' + dn + '|fw|' + caps + '\n')
  expect(await c.next()).toBe('NO|version')

  c = await dial()
  c.socket.write('nonsense\n')
  expect(await c.next()).toBe('NO|invalid')

  c = await dial()
  c.socket.write('ENROLL|' + linkVersion + '|' + id + '|' + dn + '|fw|' + caps + '\n')
  expect(await c.next()).toMatch(/^CHAL\|[0-9a-f]{32}$/)
  c.socket.write('PROOF|' + '0'.repeat(64) + '\n')
  expect(await c.next()).toBe('NO|denied')

  // The invitation survives a failed proof and pairs a client that knows the token.
  c = await dial()
  c.socket.write('ENROLL|' + linkVersion + '|' + id + '|' + dn + '|fw|' + caps + '\n')
  const sn = (await c.next()).split('|')[1]
  const invitation = (await import('node:crypto')).createHash('sha256').update(token).digest()
  c.socket.write('PROOF|' + proof(invitation, 'enroll', sn, dn) + '\n')
  const key = deriveKey(invitation, sn, dn)
  expect(await c.next()).toBe('OK|' + id + '|' + proof(key, 'ready', sn, dn))
  const report = (seq: number) => {
    const body = [
      'T',
      seq,
      '-',
      '-',
      '55',
      '40',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '-',
      '0,0',
      'ok',
      '0',
    ].join('|')
    return body + '\n'
  }
  c.socket.write(report(1))
  await until(async () => (await state()).hardware?.readings.battery === 55)
  // The robot's timing note reaches the panel. Other characters are refused.
  const note = (seq: number, text: string) => 'I|' + seq + '|' + text + '\n'
  c.socket.write(note(2, 'v2 loop=40ms slow=battery:51ms'))
  await until(async () => (await state()).robot.info === 'v2 loop=40ms slow=battery:51ms')
  // A hit is taken, so the next frame fails on its sequence rather than its form.
  c.socket.write('H|3|bump|38|55\n')
  const closed = once(c.socket, 'close')
  c.socket.write(report(3))
  await closed
  await until(async () => !(await state()).robot.online, 3000)
  const { robot: status } = await state()
  expect(status.drop?.reason).toMatch(/^rejected sequence · 1 reports · \d+\.\d s$/)
  expect(status.info).toBe('v2 loop=40ms slow=battery:51ms')

  // A paired robot that never reports is dropped after the first-report grace period.
  c = await dial()
  const dn2 = randomBytes(16).toString('hex')
  c.socket.write('HELLO|' + linkVersion + '|' + id + '|' + dn2 + '|fw|' + caps + '\n')
  const sn2 = (await c.next()).split('|')[1]
  c.socket.write('PROOF|' + proof(key, 'auth', sn2, dn2) + '\n')
  expect(await c.next()).toBe('OK|' + id + '|' + proof(key, 'ready', sn2, dn2))
  const silent = once(c.socket, 'close')
  await silent
  const dropped = (await state()).robot.drop!.reason
  expect(dropped).toMatch(/^silent \d+ ms · 0 reports/)
  expect(Number(dropped.split(' ')[1])).toBeGreaterThan(5000)
  expect((await call('DELETE', '/robot')).status).toBe(200)
}, 20000)

test('sends lights only to programs that know them, and only when they change', () => {
  const written: string[] = []
  const socket = { destroyed: false, write: (text: string) => written.push(text) }
  const open = (firmware: string) =>
    new RobotSession(randomUUID(), firmware, ['distance'], socket as never)
  // Version 14 would close the link on an unknown frame. Versions 15 to 18 also took the
  // fill light, which is sent off; version 15 took no colour. Versions 19 to 23 took no fill
  // light, and version 24 takes it last.
  expect(open('robot14-44.01.011').lights(40, '#ff8800')).toBe(false)
  expect(written).toEqual([])
  const v15 = open('robot15-44.01.011')
  expect(v15.lights(40, '#ff8800')).toBe(true)
  expect(v15.lights(40, '#0000ff')).toBe(false)
  expect(v15.lights(140, '#000000')).toBe(true)
  expect(open('robot18-44.01.011').lights(40, '#FF8800')).toBe(true)
  const session = open('robot19-44.01.011')
  expect(session.lights(40, '#FF8800')).toBe(true)
  expect(session.lights(40, '#ff8800')).toBe(false)
  expect(session.lights(40, 'nope')).toBe(true)
  expect(session.lights(40, 'nope', 'red')).toBe(false)
  const v24 = open('robot24-44.01.011')
  expect(v24.lights(40, '#FF8800')).toBe(true)
  expect(v24.lights(40, '#FF8800', 'blue')).toBe(true)
  expect(v24.lights(40, '#FF8800', 'blue')).toBe(false)
  expect(written).toEqual([
    'L|1|40|off\n',
    'L|2|100|off\n',
    'L|1|40|off|ff8800\n',
    'L|1|40|ff8800\n',
    'L|2|40|000000\n',
    'L|1|40|ff8800|off\n',
    'L|2|40|ff8800|blue\n',
  ])
})

test('pings right after a report and shows the median of five round trips', () => {
  const written: string[] = []
  const socket = { destroyed: false, write: (text: string) => written.push(text) }
  const session = new RobotSession(randomUUID(), 'robot20-44.01.011', ['distance'], socket as never)
  const report = (seq: number, ack: number) =>
    session.receive(
      ['T', seq, '-', '-', '-', '40', '-', '-', '-', '-', '-', '-', '-', '0,0', 'ok', ack].join('|'),
    )
  let clock = 10000
  const now = vi.spyOn(Date, 'now').mockImplementation(() => clock)
  try {
    let seq = 0
    const trips = [300, 40, 50, 400, 60]
    for (const trip of trips) {
      expect(report(++seq, 0)).toBe(true)
      const ping = Number(written.at(-1)!.split('|')[1])
      expect(written.at(-1)).toBe('P|' + ping + '\n')
      // No second ping until a second has passed.
      expect(report(++seq, 0)).toBe(true)
      expect(written.filter((w) => w.startsWith('P|'))).toHaveLength(ping)
      clock += trip
      expect(report(++seq, ping)).toBe(true)
      clock += 1000 - trip
    }
    expect(session.rtt).toBe(60)
  } finally {
    now.mockRestore()
  }
})

test('sends sounds only to programs that play them, at a volume above zero', () => {
  const written: string[] = []
  const socket = { destroyed: false, write: (text: string) => written.push(text) }
  const open = (firmware: string) =>
    new RobotSession(randomUUID(), firmware, ['distance'], socket as never)
  expect(open('robot22-44.01.011').play({ sound: 'hello' }, 25)).toBe(false)
  const session = open('robot23-44.01.011')
  expect(session.play({ sound: 'hello' }, 0)).toBe(false)
  expect(session.play({ sound: 'level-up' }, 25)).toBe(true)
  expect(session.play({ tone: 880.4 }, 99.6)).toBe(true)
  expect(written).toEqual(['A|1|sound|level-up|25\n', 'A|2|tone|880|100\n'])
})

test('sends the screen only to programs that know it, seldom for status changes', () => {
  const written: string[] = []
  const socket = { destroyed: false, write: (text: string) => written.push(text) }
  const open = (firmware: string) =>
    new RobotSession(randomUUID(), firmware, ['distance'], socket as never)
  expect(open('robot16-44.01.011').screen('text', ['Hi'])).toBe(false)
  const session = open('robot17-44.01.011')
  const status = (battery: number | null) => screenLines('status', '', { battery, mode: 'eco' })
  expect(status(76)).toEqual(['RobOS online', 'Battery 75%', 'Mode eco', 'A stop, B release'])
  expect(session.screen('status', status(76), 1000)).toBe(true)
  expect(session.screen('status', status(76), 2000)).toBe(false)
  // A battery change waits a minute; a change of mode or text does not.
  expect(session.screen('status', status(null), 30000)).toBe(false)
  expect(session.screen('status', status(null), 61000)).toBe(true)
  expect(
    session.screen(
      'text',
      screenLines('text', 'a|b~c  ğüşiöçı ' + 'x'.repeat(20), { battery: 1, mode: 'eco' }),
      61001,
    ),
  ).toBe(true)
  expect(session.screen('off', [], 61002)).toBe(true)
  expect(session.screen('text', ['é'], 61003)).toBe(false)
  expect(session.screen('text', ['a'.repeat(25)], 61004)).toBe(false)
  expect(written).toEqual([
    'W|1|status|RobOS online~Battery 75%~Mode eco~A stop, B release\n',
    'W|2|status|RobOS online~Battery -~Mode eco~A stop, B release\n',
    'W|3|text|a/b/c gusioci~xxxxxxxxxxxxxxxx~xxxx\n',
    'W|4|off|\n',
  ])
})

test('decodes the shared sensor wire format', () => {
  expect(
    readings([
      '31',
      '42.5',
      '0',
      '300',
      '0110',
      '7,-12,91.5',
      '0,0,-9.81',
      '1e-05,0,0',
      '1000000',
      '1234567,2469134',
      '-',
    ]),
  ).toEqual({
    light: 31,
    loudness: 42.5,
    distance: 'outOfRange',
    line: [false, true, true, false],
    orientation: [7, -12, 91.5],
    acceleration: [0, 0, -9.81],
    gyro: [0.00001, 0, 0],
    inputs: [true, false, false, false, false, false, false],
    encoderAngles: [1234567, 2469134],
  })
})
