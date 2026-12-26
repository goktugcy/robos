import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer as http, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { createServer } from '@robos/api'
import {
  robotId,
  TTL,
  type AiChoice,
  type AiStatus,
  type Chat,
  type Kind,
  type ServerFrame,
  type State,
} from '@robos/protocol'
import { serverFinder } from '../../apps/api/src/listeners'
import type { ToolResult } from '../../apps/api/src/tools'
import { TestCamera } from '../camera'
import { pairRobot, until, type TestRobot } from '../robot'

// The assistant against stand-ins: Ollama's and Hermes Agent's interfaces, whose answers each
// test writes, and the test robot. No model runs here and nothing real moves.
type Body = {
  model: string
  tools?: { function: { name: string } }[]
  messages: { role: string; content: string; images?: string[] }[]
}
type Answer = { content?: string; tool_calls?: { function: { name: string; arguments: object } }[] }
let answer: (body: Body, req: IncomingMessage) => Answer | Promise<Answer> = () => ({ content: 'Hi' })
let asked: Body[] = []
const json = async (req: IncomingMessage) => {
  let raw = ''
  for await (const part of req) raw += part
  return JSON.parse(raw)
}
const ollama = http(async (req, res) => {
  const send = (body: object) => {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify(body))
  }
  if (req.url === '/api/tags')
    return send({
      models: [
        { name: 'small:4b' },
        { name: 'talker:1b' },
        { name: 'big:cloud', remote_host: 'https://ollama.com:443' },
        { name: 'nomic-embed-text:latest' },
      ],
    })
  // On Linux the search for model servers asks this one too.
  if (req.method !== 'POST') return res.writeHead(404).end()
  const body = await json(req)
  if (req.url === '/api/show')
    return send({ capabilities: body.model === 'talker:1b' ? ['completion'] : ['completion', 'tools'] })
  asked.push(body)
  send({ message: { role: 'assistant', content: '', ...(await answer(body, req)) } })
})
const hermesKey = 'the-key-of-hermes-itself'
const hermes = http(async (req, res) => {
  res.setHeader('content-type', 'application/json')
  if (req.url === '/health') return res.end('{"status":"ok","platform":"hermes-agent"}')
  if (req.headers.authorization !== 'Bearer ' + hermesKey) return res.writeHead(401).end('{}')
  const body = await json(req)
  asked.push(body)
  res.end(
    JSON.stringify({ choices: [{ message: { role: 'assistant', ...(await answer(body, req)) } }] }),
  )
})
// The relay passes only Hermes's usual ports.
async function listenNear(server: Server, port: number) {
  for (; port < 8660; port++) {
    server.listen(port, '127.0.0.1')
    const free = await Promise.race([
      once(server, 'listening').then(() => true),
      once(server, 'error').then(() => false),
    ]).catch(() => false)
    if (free) return port
  }
  throw Error('No free port')
}
const calls = (name: string, args: object): Answer => ({
  tool_calls: [{ function: { name, arguments: args } }],
})

const data = mkdtempSync(join(tmpdir(), 'robos-ai-'))
const socket = join(data, 'ai.sock')
let app: Awaited<ReturnType<typeof createServer>>
let origin = '',
  cookie = '',
  viewer = ''
let robot: TestRobot
let relay: ChildProcess
let hermesPort = 0
const camera = new TestCamera()
const raw = (
  path: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
  user = cookie,
) =>
  fetch(origin + '/api/v1' + path, {
    method,
    headers: { cookie: user, origin, ...(body !== undefined && { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const call = async <T = unknown>(path: string, body?: unknown, method?: string) =>
  (await raw(path, body, method)).json() as Promise<T>
const state = () => call<State>('/robots')
const choose = (choice: Partial<AiChoice> = {}) =>
  call<AiStatus>(
    '/ai/assistant',
    { enabled: true, kind: 'ollama', model: 'small:4b', pictures: false, ...choice },
    'PUT',
  )
const texts = (chat: Chat) => chat.entries.map(({ role, text }) => role + ': ' + text)
async function talk(question: string) {
  expect((await raw('/ai/chat', { question, language: 'en' })).status).toBe(202)
  await until(async () => !(await call<Chat>('/ai/chat')).busy)
  return texts(await call<Chat>('/ai/chat'))
}
// The robot's tools as Hermes uses them.
let key = ''
const rpc = (method: string, params?: object, headers: Record<string, string> = {}) =>
  fetch(origin + '/api/v1/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key, ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params }),
  })
async function use(name: string, args: object = {}) {
  const { result } = (await (await rpc('tools/call', { name, arguments: args })).json()) as {
    result: ToolResult
  }
  const [part] = result.content
  return { failed: !!result.isError, text: part.type === 'text' ? part.text : part.mimeType }
}
async function connectHermes() {
  const { code } = await call<{ code: string }>('/ai/hermes', {})
  const send = (secret: string) =>
    fetch(origin + '/api/v1/ai/hermes/connect', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
      body: JSON.stringify({ key: hermesKey, port: hermesPort }),
    })
  expect((await send('x'.repeat(24))).status).toBe(401)
  const answer = await send(code)
  expect(answer.status).toBe(200)
  key = ((await answer.json()) as { key: string }).key
  // The code works once.
  expect((await send(code)).status).toBe(401)
}
const drivers = new Set<{ close: () => void }>()
async function driver(token = cookie) {
  const ws = new WebSocket(origin.replace('http', 'ws') + '/api/v1/control', {
    headers: { cookie: token, origin },
  })
  let sequence = 0
  let lease: string | null = null
  const replies = new Map<string, (reason: string) => void>()
  ws.on('message', (data) => {
    const frame = JSON.parse(String(data)) as ServerFrame
    if (frame.messageType === 'telemetry') lease = frame.payload.lease
    else replies.get(frame.payload.request)?.(frame.payload.reason ?? 'ok')
  })
  const send = (messageType: Kind, payload: object = {}) => {
    const messageId = randomUUID(),
      timestamp = Date.now()
    ws.send(
      JSON.stringify({
        protocolVersion: 1,
        robotId,
        deviceId: 'cyberpi',
        messageId,
        messageType,
        timestamp,
        sequence: ++sequence,
        commandExpiration: messageType === 'drive' ? timestamp + TTL : undefined,
        payload: messageType === 'drive' ? { left: 0.5, right: 0.5, lease } : payload,
      }),
    )
    return new Promise<string>((done) => replies.set(messageId, done))
  }
  await once(ws, 'message')
  // The page's heartbeat, without which control ends.
  const beat = setInterval(() => void send('heartbeat'), 400)
  const self = {
    send,
    async take(minutes?: number) {
      expect(await send('acquire')).toBe('ok')
      await until(async () => !!lease)
      if (minutes) expect(await send('delegate', { minutes })).toBe('ok')
    },
    close() {
      clearInterval(beat)
      ws.close()
    },
  }
  drivers.add(self)
  return self
}

beforeAll(async () => {
  ollama.listen(0, '127.0.0.1')
  await once(ollama, 'listening')
  hermesPort = await listenNear(hermes, 8649)
  vi.stubEnv('OLLAMA_URL', 'http://127.0.0.1:' + (ollama.address() as AddressInfo).port)
  vi.stubEnv('ROBOS_AI_BRIDGE', socket)
  relay = spawn(process.execPath, ['--import', 'tsx', 'apps/api/src/bridge.ts'], {
    env: { ...process.env, ROBOS_AI_BRIDGE: socket },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  await until(async () => existsSync(socket), 10000)
  app = await createServer({ data, quiet: true, camera, robot: { host: '127.0.0.1', port: 0 } })
  origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const password = randomUUID()
  const session = (r: Response) => r.headers.get('set-cookie')!.split(';')[0]
  cookie = session(await raw('/auth/register', { name: 'admin', password }))
  await raw('/auth/users', { name: 'viewer', password, role: 'viewer' })
  viewer = session(await raw('/auth/login', { name: 'viewer', password }))
  robot = await pairRobot(call, undefined, true)
  await connectHermes()
}, 30000)
afterAll(async () => {
  robot?.close()
  await app?.close()
  relay?.kill()
  ollama.close()
  hermes.close()
  vi.unstubAllEnvs()
  rmSync(data, { recursive: true, force: true })
})
beforeEach(async () => {
  asked = []
  answer = () => ({ content: 'Hi' })
  await call('/ai/chat', undefined, 'DELETE')
  await choose()
})

describe('finding and asking an assistant', () => {
  it('finds the services on this computer with what their models can do', async () => {
    const { services, hermes } = await call<AiStatus>('/ai/assistant/search', {})
    expect(services.find((s) => s.kind === 'ollama')!.models).toEqual([
      { name: 'small:4b', tools: true, cloud: false },
      { name: 'talker:1b', tools: false, cloud: false },
      { name: 'big:cloud', tools: true, cloud: true },
    ])
    // Through the relay, as from the server's container.
    expect(services.find((s) => s.kind === 'hermes')).toMatchObject({ locked: false })
    expect(hermes).toBe(true)
    expect((await raw('/ai/assistant', undefined, 'GET', viewer)).status).toBe(403)
    expect((await raw('/ai/chat', undefined, 'GET', viewer)).status).toBe(403)
  })
  it('lets a local model use the tools and shows each step', async () => {
    answer = ({ messages }) =>
      messages.at(-1)!.role === 'tool'
        ? { content: 'Red now.' }
        : calls('set_lights', { color: '#ff0000' })
    expect(await talk('Make it red')).toEqual([
      'user: Make it red',
      'step: set_lights #ff0000',
      'assistant: Red now.',
    ])
    expect((await state()).lights).toBe('#ff0000')
    expect(asked[0].tools!.map((t) => t.function.name)).toContain('get_status')
    expect(asked[1].messages.at(-1)).toMatchObject({ role: 'tool', content: 'Set.' })
    // Every action is in the activity log with its author.
    expect((await state()).events[0]).toMatchObject({
      event: 'aiTool',
      detail: 'small:4b · set_lights #ff0000',
    })
  })
  it('gives the readings to a model without tools, which then only talks', async () => {
    await choose({ model: 'talker:1b' })
    expect(await talk('How is the battery?')).toContain('assistant: Hi')
    expect(asked[0].tools).toBeUndefined()
    expect(asked[0].messages[0].content).toContain('"batteryPercent":84')
  })
  it('keeps the camera picture back until the user allows it', async () => {
    answer = ({ messages }) => (messages.length > 3 ? { content: 'Done' } : calls('look', {}))
    await talk('What do you see?')
    expect(asked[1].messages.some((m) => m.images)).toBe(false)
    expect(asked[1].messages.at(-1)!.content).toContain('has not allowed')
    await call('/ai/chat', undefined, 'DELETE')
    await choose({ pictures: true })
    asked = []
    await talk('What do you see?')
    const picture = asked[1].messages.find((m) => m.images)!.images![0]
    expect(Buffer.from(picture, 'base64').subarray(0, 2).toString('hex')).toBe('ffd8')
  })
  it('stops on request, takes one question at a time and answers none when switched off', async () => {
    let gone = false
    answer = (_, req) => {
      req.socket.on('close', () => (gone = true))
      return new Promise(() => {})
    }
    await raw('/ai/chat', { question: 'Wait', language: 'en' })
    await until(async () => asked.length === 1)
    expect((await raw('/ai/chat', { question: 'Again', language: 'en' })).status).toBe(409)
    await raw('/ai/chat/stop', {})
    await until(async () => gone)
    await until(async () => !(await call<Chat>('/ai/chat')).busy)
    expect(texts(await call<Chat>('/ai/chat')).at(-1)).toBe('error: aiStopped')
    await choose({ enabled: false })
    expect((await raw('/ai/chat', { question: 'Hello', language: 'en' })).status).toBe(409)
    expect((await state()).assistant).toBe(false)
  })
  it('asks Hermes through the relay with its own key', async () => {
    await choose({ kind: 'hermes', model: null })
    answer = () => ({ content: '<think>hm</think>Hello from Hermes' })
    expect(await talk('Hello')).toEqual(['user: Hello', 'assistant: Hello from Hermes'])
    expect(asked[0].messages[0].content).toContain('mcp__robos__move')
  })
  it('passes nothing but the known programs’ ports through the relay', async () => {
    const { request } = await import('node:http')
    const status = (port: string) =>
      new Promise((done, fail) =>
        request(
          { socketPath: socket, path: '/health', headers: port ? { 'x-robos-port': port } : {} },
          (res) => done(res.resume().statusCode),
        )
          .on('error', fail)
          .end(),
      )
    expect(await status(String(hermesPort))).toBe(200)
    expect(await status(new URL(origin).port)).toBe(502)
    expect(await status('22')).toBe(502)
    expect(await status('')).toBe(502)
  })
})

describe('the robot’s tools for Hermes', () => {
  it('speaks MCP to the connected Hermes only', async () => {
    const hello = await (await rpc('initialize', { protocolVersion: '2025-06-18' })).json()
    expect(hello.result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'robos' } })
    const { result } = await (await rpc('tools/list')).json()
    const names = result.tools.map((t: { name: string }) => t.name)
    expect(names).toContain('move')
    // Nothing for the latch, pairing, accounts, rules or files.
    expect(names).toHaveLength(18)
    expect((await rpc('tools/list', {}, { authorization: 'Bearer ' + 'x'.repeat(43) })).status).toBe(401)
    expect((await rpc('tools/list', {}, { origin: 'https://page.invalid' })).status).toBe(403)
    expect((await raw('/mcp')).status).toBe(405)
    expect((await (await rpc('resources/list')).json()).error.code).toBe(-32601)
    // The key cannot be read back, and does not open the rest of the interface.
    expect(JSON.stringify(await call('/ai/assistant'))).not.toContain(key)
    const other = { headers: { authorization: 'Bearer ' + key } }
    expect((await fetch(origin + '/api/v1/robots', other)).status).toBe(401)
  })
  it('works only while the assistant is switched on, and checks every argument', async () => {
    await choose({ enabled: false })
    expect(await use('set_lights', { color: '#00ff00' })).toMatchObject({ failed: true })
    await choose()
    expect(await use('set_lights', { color: 'red' })).toMatchObject({ failed: true })
    expect(await use('move', { direction: 'forward', centimeters: 500 })).toMatchObject({ failed: true })
    expect(await use('constructor')).toMatchObject({ failed: true })
    expect(await use('set_lights', { color: '#00ff00', floor: 'blue' })).toEqual({
      failed: false,
      text: 'Set.',
    })
    expect(await state()).toMatchObject({ lights: '#00ff00', lineLight: 'blue' })
  })
  it('takes photos, which everyone can see and only administrators delete', async () => {
    expect((await use('take_photo')).failed).toBe(false)
    const [photo] = await call<{ id: string }[]>('/photos')
    const picture = await raw('/photos/' + photo.id, undefined, 'GET', viewer)
    expect(picture.headers.get('content-type')).toBe('image/jpeg')
    expect((await raw('/photos', {}, 'POST', viewer)).status).toBe(403)
    expect((await raw('/photos/' + photo.id, undefined, 'DELETE', viewer)).status).toBe(403)
    expect((await raw('/photos/..%2fsetup-key')).status).toBe(400)
    expect((await raw('/photos/' + photo.id, undefined, 'DELETE')).status).toBe(200)
    expect(await call('/photos')).toEqual([])
  })
})

describe('driving with the user’s permission', () => {
  afterEach(async () => {
    for (const each of drivers) each.close()
    drivers.clear()
    robot.readings.distance = 120
    await until(async () => {
      const { ready, owner, distance } = await state()
      return ready && !owner && distance === 120
    })
  })
  const forward = (centimeters: number) => use('move', { direction: 'forward', centimeters })
  const running = () => until(async () => robot.motors[0] > 0)
  const still = () => until(async () => !robot.motors[0] && !robot.motors[1], 400)
  it('needs a driver who opened it, and viewers cannot', async () => {
    expect((await forward(10)).text).toContain('Not allowed')
    const user = await driver(viewer)
    expect(await user.send('delegate', { minutes: 5 })).not.toBe('ok')
    const pilot = await driver()
    expect(await pilot.send('delegate', { minutes: 5 })).not.toBe('ok')
    await pilot.take()
    // Control alone is no permission.
    expect((await forward(10)).failed).toBe(true)
    // An invalid message closes the connection.
    void pilot.send('delegate', { minutes: 60 })
    await until(async () => (await state()).owner === null)
    expect((await state()).autopilot).toBeNull()
  })
  it('drives short, slow and measured, and stops by itself', async () => {
    const pilot = await driver()
    await pilot.take(1)
    const { autopilot } = await state()
    expect(autopilot!.until - Date.now()).toBeGreaterThan(50000)
    const start = robot.angles[0]
    let fastest = 0
    const watch = setInterval(() => (fastest = Math.max(fastest, Math.abs(robot.motors[0]))), 10)
    const move = forward(12)
    await running()
    expect((await use('turn', { direction: 'left', degrees: 30 })).text).toContain('still running')
    expect(await move).toMatchObject({ failed: false, text: expect.stringMatching(/about 1[2-5] cm/) })
    await still()
    const cm = ((robot.angles[0] - start) / 360) * 6.4 * Math.PI
    expect(cm).toBeGreaterThan(11)
    expect(cm).toBeLessThan(18)
    const heading = robot.heading
    const turn = await use('turn', { direction: 'right', degrees: 90 })
    expect(turn.text).toContain('degrees')
    clearInterval(watch)
    expect(Math.abs(((robot.heading - heading + 540) % 360) - 180 - 90)).toBeLessThan(25)
    // About half of the 60 % that a driver can reach.
    expect(fastest).toBeLessThanOrEqual(29)
  })
  it('stops for an obstacle, and at once when the driver takes over', async () => {
    const pilot = await driver()
    await pilot.take(5)
    let move = forward(50)
    await running()
    robot.readings.distance = 8
    expect((await move).text).toContain('obstacle')
    await still()
    // The permission stays, but the brake too.
    expect((await state()).autopilot).not.toBeNull()
    expect((await forward(10)).text).toContain('obstacle')
    robot.readings.distance = 120
    await until(async () => (await state()).distance === 120)
    move = forward(50)
    await running()
    expect(await pilot.send('drive')).toBe('ok')
    expect((await move).text).toContain('took over')
    expect((await state()).autopilot).toBeNull()
    expect((await forward(10)).failed).toBe(true)
  })
  it.each(['stop', 'release', 'emergency', 'disconnect', 'off'])('ends with %s', async (way) => {
    const pilot = await driver()
    await pilot.take(5)
    const move = forward(50)
    await running()
    if (way === 'disconnect') pilot.close()
    else if (way === 'off') await choose({ enabled: false })
    else await pilot.send(way as Kind)
    expect((await move).failed).toBe(true)
    await still()
    expect((await state()).autopilot).toBeNull()
    if (way === 'emergency') await call('/control/reset', {})
  })
  it('explores by itself, turns away from obstacles and ends with the driver', async () => {
    expect((await use('explore')).text).toContain('Not allowed')
    const pilot = await driver()
    await pilot.take(5)
    const start = robot.angles[0]
    // The answer does not wait for the drive.
    expect(await use('explore')).toMatchObject({
      failed: false,
      text: expect.stringContaining('5 minutes'),
    })
    expect((await state()).autopilot).toMatchObject({ task: 'explore' })
    expect((await forward(10)).text).toContain('still at its task')
    // More than one step of 50 cm, without another call.
    await until(async () => robot.angles[0] - start > 1.2 * 360 * (50 / (6.4 * Math.PI)), 12000)
    // Close to something, but not yet at the brake: it turns instead of driving on.
    robot.readings.distance = (await state()).threshold + 5
    await until(async () => robot.motors[0] * robot.motors[1] < 0)
    robot.readings.distance = 120
    await running()
    expect(await pilot.send('drive')).toBe('ok')
    expect((await state()).autopilot).toBeNull()
    const status = JSON.parse((await use('get_status')).text)
    expect(status).toMatchObject({ task: null, lastTask: { task: 'explore', end: 'stopped' } })
    expect(status.lastTask.meters).toBeGreaterThan(0.4)
    expect(texts(await call<Chat>('/ai/chat')).at(-1)).toMatch(/^step: ended explore .* stopped$/)
    await still()
  }, 25000)
  it('maps the home, and drives for it only with the permission', async () => {
    const read = async () => JSON.parse((await use('get_map')).text)
    expect(await read()).toMatchObject({ exists: false, mapping: false, places: [] })
    expect((await use('name_place', { name: 'Kitchen' })).failed).toBe(true)
    // The map is switched on all the same: the user can drive.
    expect(await use('map_home', { on: true, drive: true })).toMatchObject({
      failed: true,
      text: expect.stringMatching(/^Mapping is on.*Not allowed/),
    })
    await until(async () => (await read()).exists)
    const pilot = await driver()
    await pilot.take(1)
    expect((await use('map_home', { on: true, drive: true })).failed).toBe(false)
    expect((await state()).autopilot).toMatchObject({ task: 'explore' })
    await running()
    await use('stop')
    await still()
    expect((await use('name_place', { name: 'Kitchen' })).failed).toBe(false)
    expect((await read()).places).toMatchObject([
      { name: 'Kitchen', meters: expect.any(Number), degreesToTheRight: expect.any(Number) },
    ])
    expect((await use('map_home', { on: false })).failed).toBe(false)
    expect(await read()).toMatchObject({ exists: true, mapping: false })
  })
  it('carries out a list of steps, and drops the rest after a stop', async () => {
    const square = [
      { do: 'set_lights', color: '#00ff00' },
      { do: 'move', direction: 'forward', centimeters: 5 },
      { do: 'turn', direction: 'right', degrees: 90 },
    ]
    expect((await use('run_steps', { steps: square })).text).toMatch(/^Step 2 of 3, move: Not allowed/)
    expect((await use('run_steps', { steps: [{ do: 'explore' }] })).failed).toBe(true)
    const pilot = await driver()
    await pilot.take(5)
    expect(await use('run_steps', { steps: square, repeat: 2 })).toEqual({
      failed: false,
      text: 'All 6 steps done.',
    })
    expect((await state()).lights).toBe('#00ff00')
    // Stopped while it waits, so nothing moves at that moment.
    const list = use('run_steps', { steps: [{ do: 'wait', seconds: 3 }, square[1]] })
    await new Promise((done) => setTimeout(done, 300))
    await use('stop')
    expect((await list).text).toContain('Step 2 of 2, move: stopped')
    expect(robot.motors).toEqual([0, 0])
  }, 20000)
  it('waits for the end of a task, and goes to nothing without the camera analysis', async () => {
    expect((await use('go_to', { object: 'cup' })).text).toContain('camera analysis')
    const pilot = await driver()
    await pilot.take(5)
    await use('explore')
    const waiting = use('wait', { seconds: 30 })
    await running()
    // The request to wait has to arrive first.
    await new Promise((done) => setTimeout(done, 300))
    await pilot.send('stop')
    expect((await waiting).text).toContain('"end":"stopped"')
    expect((await use('wait', { seconds: 0.2, until_sees: 'dog' })).text).toContain('did not see')
  })
  it('stops exploring on request, but keeps the permission', async () => {
    const pilot = await driver()
    await pilot.take(5)
    await use('explore', { minutes: 1 })
    await running()
    await use('stop')
    await still()
    expect((await state()).autopilot).toMatchObject({ task: null, moving: false })
    expect((await use('turn', { direction: 'left', degrees: 20 })).failed).toBe(false)
  })
  it('gives up when there is no way on', async () => {
    const pilot = await driver()
    await pilot.take(5)
    robot.readings.distance = 12
    await until(async () => (await state()).distance === 12)
    await use('explore')
    const before = robot.angles[0] + robot.angles[1]
    await until(async () => !(await state()).autopilot?.task, 25000)
    expect(JSON.parse((await use('get_status')).text).lastTask).toEqual({
      task: 'explore',
      meters: 0,
      end: 'stuck',
    })
    // Never forward: only turns and a little back.
    expect(robot.angles[0] + robot.angles[1]).toBeLessThan(before)
  }, 30000)
  it('lets the panel’s stop button interrupt a movement', async () => {
    const pilot = await driver()
    await pilot.take(5)
    answer = ({ messages }) =>
      messages.at(-1)!.role === 'tool'
        ? { content: 'Moved' }
        : calls('move', { direction: 'forward', centimeters: 50 })
    await raw('/ai/chat', { question: 'Go', language: 'en' })
    await running()
    await raw('/ai/chat/stop', {})
    await still()
  })
})

it('finds model servers on any port by their answers, and asks other programs once', async () => {
  let others = 0
  const listen = async (reply: (url: string) => string | number) => {
    const server = http((req, res) => {
      const answer = reply(req.url!)
      if (typeof answer === 'number') res.writeHead(answer).end()
      else res.end(answer)
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    return server
  }
  const list = (owned_by: string) => (url: string) =>
    url === '/v1/models' ? JSON.stringify({ object: 'list', data: [{ id: 'm', owned_by }] }) : 404
  let loading = true
  const servers = await Promise.all([
    listen(() => (others++, 'A web page')),
    listen((url) => (url === '/' ? 'Ollama is running' : 404)),
    listen(list('llamacpp')),
    listen(list('somebody')),
    listen((url) => (loading ? 503 : list('vllm')(url))),
  ])
  const [web, ollamaPort, llama, other, vllm] = servers.map(
    (server) => (server.address() as AddressInfo).port,
  )
  const row = (n: number, id: number, state = '0A', address = '0100007F') =>
    `  0: ${address}:${n.toString(16).toUpperCase().padStart(4, '0')} 00000000:0000 ${state} 00000000:00000000 00:00000000 00000000 0 0 ${id} 1`
  const rest = [row(web, 1), row(llama, 3), row(other, 4, '0A', '00000000'), row(vllm, 5)]
  let rows = [...rest, row(ollamaPort, 2)]
  const find = serverFinder(() => (rows.length ? ['  sl  local_address\n' + rows.join('\n')] : []))
  expect(await Promise.all([find('ollama'), find('llamacpp'), find('openai')])).toEqual([
    ollamaPort,
    llama,
    other,
  ])
  expect(await find('lmstudio')).toBeNull()
  // A connection from such a port, or a server on another address only, is none here.
  rows = [...rest, row(ollamaPort, 6, '01'), row(ollamaPort, 7, '0A', '1900A8C0')]
  expect(await find('ollama')).toBeNull()
  // Started again.
  rows = [...rest, row(ollamaPort, 8)]
  expect(await find('ollama')).toBe(ollamaPort)
  // Asked for the front page and the models, once.
  expect(others).toBe(2)
  // One that was still loading is asked again after a minute.
  loading = false
  expect(await find('vllm')).toBeNull()
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61000 })
  expect(await find('vllm')).toBe(vllm)
  vi.useRealTimers()
  // Without Linux's tables only the usual ports are left.
  rows = []
  expect(await find('ollama')).toBe(11434)
  expect(await find('openai')).toBeNull()
  servers.forEach((server) => server.close())
})

it('keeps the connection over a restart, sealed, and forgets it on request', async () => {
  const database = readFileSync(join(data, 'robos.sqlite')).toString('latin1')
  expect(database).not.toContain(hermesKey)
  expect(database).not.toContain(key)
  await app.close()
  const options = { data, quiet: true, camera, robot: { host: '127.0.0.1', port: 0 } }
  app = await createServer(options)
  origin = await app.listen({ host: '127.0.0.1', port: 0 })
  expect((await call<AiStatus>('/ai/assistant')).choice.kind).toBe('ollama')
  expect((await rpc('ping')).status).toBe(200)
  await call('/ai/hermes', undefined, 'DELETE')
  expect((await rpc('ping')).status).toBe(401)
})
