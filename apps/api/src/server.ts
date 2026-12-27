import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import cookie from '@fastify/cookie'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import websocket from '@fastify/websocket'
import staticFiles from '@fastify/static'
import swagger from '@fastify/swagger'
import swaggerUI from '@fastify/swagger-ui'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, existsSync, readFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { writeFile, unlink } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { z, ZodError } from 'zod'
import mqtt from 'mqtt'
import { database } from '@robos/database'
import {
  cameraLook,
  cameraModel,
  cardPlan,
  closeKinds,
  deviceChange,
  expiryMs,
  robotId,
  robotModel,
  robotNetwork,
  robotSounds,
  ruleSet,
  type Action,
  type CameraStatus,
  recordingProfile,
  serverPlan,
  type ServerPlan,
  visionDefaults,
  visionUpdate,
  visionSettings,
  samplePoint,
  sensorView,
  type RecordingProfile,
  type RecordingTrigger,
  type Change,
  type Charge,
  type Event,
  type Hardware,
  type Level,
  type RobotSound,
  type RobotStatus,
  type State,
} from '@robos/protocol'
import { Recorder } from '@robos/recorder'
import { auth, v } from './auth'
import { mediaRoutes } from './media'
import { Control } from './control'
import { Autopilot } from './autopilot'
import { assistantRoutes } from './ai'
import { Photos } from './photos'
import { mapRoutes } from './map-routes'
import { Journal } from './journal'
import { telemetryRoutes } from './telemetry'
import { MapEyes, Mapper } from './map'
import { robotTools } from './tools'
import { bundledFirmware, firmwareRoutes } from './firmware'
import { LinkCamera } from './camera'
import { Voice } from './voice'
import { deviceGateway } from './devices'
import type { Assistant } from './assistant'
import { Vision } from './vision'
import { WideModel, wideRoutes, wideSource } from './wide'
import { Rules, savedRules } from './rules'
import { robotLink, type RobotLink } from './link'
import { secrets } from './secrets'
import { PhysicalRobotAdapter } from './physical'
import { RobotSettings } from './settings'
import { screenLines, type CameraAdapter } from '@robos/shared'
const root = fileURLToPath(new URL('../../../', import.meta.url))
const web = join(root, 'apps/web/dist')
const chargeEvents = {
  idle: 'chargeStopped',
  charging: 'charging',
  full: 'charged',
  error: 'chargeError',
} as const
export async function createServer(
  options: {
    data?: string
    origin?: string
    key?: string
    quiet?: boolean
    media?: string
    // The robot link listener. Without it no robot can connect.
    robot?: { host: string; port: number }
    // A stand-in for the camera that dials the robot link.
    camera?: CameraAdapter
    // Another source for the wide model.
    wide?: typeof wideSource
  } = {},
) {
  const data = resolve(options.data || join(root, 'data-' + (process.getuid?.() ?? 'local')))
  mkdirSync(data, { recursive: true, mode: 0o700 })
  const store = await database(join(data, 'robos.sqlite'))
  const app = Fastify({
    logger: options.quiet ? false : { level: 'warn' },
    bodyLimit: 16384,
    ajv: { customOptions: { removeAdditional: false } },
  })
  await app.register(cookie)
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        'img-src': ["'self'", 'data:', 'blob:'],
        'connect-src': ["'self'", 'ws:', 'wss:'],
        'upgrade-insecure-requests': null,
      },
    },
  })
  await app.register(rateLimit, { max: 1200, timeWindow: '1 minute' })
  await app.register(websocket, { options: { maxPayload: 4096, perMessageDeflate: false } })
  await app.register(swagger, { openapi: { info: { title: 'RobOS', version: '1.0.0' } } })
  app.setErrorHandler((err, resReq, res) => {
    if (err instanceof ZodError) return res.code(400).send({ error: 'invalid' })
    if (
      err instanceof Error &&
      'statusCode' in err &&
      typeof err.statusCode === 'number' &&
      err.statusCode < 500
    )
      return res.code(err.statusCode).send({ error: err.statusCode === 429 ? 'limited' : 'invalid' })
    resReq.log.error(err)
    return res.code(500).send({ error: 'failed' })
  })
  const settings = new RobotSettings(await store.get<Record<string, unknown>>('profile', {}))
  const linkCamera = new LinkCamera(
    () => settings.power,
    (state) => {
      if (state === 'full' && linkCamera.plan.record) log('cardFull', 'warning')
      if (['none', 'unreadable', 'error'].includes(state) && linkCamera.plan.record)
        log('cardMissing', 'warning')
    },
  )
  const savedPlan = cardPlan.safeParse(await store.get('cardPlan', {}))
  if (savedPlan.success) linkCamera.plan = savedPlan.data
  const savedLook = cameraLook.safeParse(await store.get('cameraLook', {}))
  if (savedLook.success) linkCamera.look = savedLook.data
  // Tests bring their own camera.
  const camera: CameraAdapter = options.camera ?? linkCamera
  const frame = () => camera.frame(settings.power)
  let link: RobotLink | null = null
  const robot = new PhysicalRobotAdapter(() => link?.session ?? null, settings)
  const latch = join(data, 'emergency')
  settings.emergency = existsSync(latch)
  let events = (await store.recent()) as Event[]
  function log(event: string, level: Level = 'info', detail = '') {
    void store
      .log(event, detail, level)
      .then((row) => {
        events = [row as Event, ...events].slice(0, 100)
      })
      .catch((err) => app.log.error(err))
  }
  let historyWrite = Promise.resolve()
  const savedVision = await store.get('visionOptions', {
    enabled: await store.get('vision', false),
    settings: visionDefaults,
  })
  let visionWrite = Promise.resolve()
  const wide = new WideModel(data, options.wide)
  const vision = new Vision(
    z.object({ enabled: z.boolean(), settings: visionSettings }).parse(savedVision),
    log,
    (items) => {
      historyWrite = historyWrite
        .then(() => store.saveDetections(items))
        .catch((err) => app.log.error(err))
    },
    () => runRules(snapshot()),
    wide,
  )
  const quota = z.coerce
    .number()
    .int()
    .min(10)
    .max(10000000)
    .parse(process.env.ROBOS_QUOTA_MB || 2048)
  const retention = z.coerce
    .number()
    .int()
    .min(1)
    .max(3650)
    .parse(process.env.ROBOS_RETENTION_DAYS || 14)
  const recorder = new Recorder(options.media || join(data, 'recordings'), quota * 1024 ** 2, (code) => {
    if (recorder.trigger !== 'continuous') return log(code, code === 'recordEnd' ? 'info' : 'warning')
    // Goes on by itself, so only the first failure is worth a line.
    if (code === 'recorderError') {
      if (!recordFailed) log(code, 'warning')
      recordFailed = true
      recordAgain = Date.now() + 5000
    } else if (code === 'recordEnd') recordFailed = false
  })
  let recordFailed = false,
    recordAgain = 0,
    serverFull = false
  const savedServerPlan = serverPlan.safeParse(await store.get('serverPlan', {}))
  let keepPlan = savedServerPlan.success ? savedServerPlan.data : serverPlan.parse({})
  async function planRecording(plan: ServerPlan, user: string) {
    if (plan.record !== keepPlan.record) log(plan.record ? 'serverStart' : 'serverStop', 'info', user)
    keepPlan = plan
    serverFull = false
    recordAgain = 0
    await store.set('serverPlan', plan)
  }
  // Starts the next file of the continuous recording whenever nothing else is being recorded.
  function keepRecording() {
    if (
      settings.power.rest ||
      !keepPlan.record ||
      recorder.started ||
      !camera.online ||
      Date.now() < recordAgain
    )
      return
    const loop = keepPlan.full === 'delete'
    if (!recorder.makeRoom(loop)) {
      if (!serverFull) log('serverFull', 'warning')
      serverFull = true
      return
    }
    serverFull = false
    recorder.start(frame, Math.min(settings.power.fps, 8), {
      trigger: 'continuous',
      loop,
      profile: { seconds: 600, quality: 'standard' },
    })
  }
  // Stopping by hand also ends the continuous recording, or it would start again.
  async function endRecording(user = '') {
    if (recorder.started && recorder.trigger === 'continuous')
      await planRecording({ ...keepPlan, record: false }, user)
    await recorder.stop()
  }
  const broker = process.env.MQTT_URL
    ? mqtt.connect(process.env.MQTT_URL, {
        username: 'robos',
        password: process.env.MQTT_PASSWORD_FILE
          ? readFileSync(process.env.MQTT_PASSWORD_FILE, 'utf8').trim()
          : process.env.MQTT_PASSWORD,
        reconnectPeriod: 5000,
      })
    : null
  broker?.on('error', () => app.log.warn('MQTT unavailable'))
  type RobotRow = Awaited<ReturnType<typeof store.devices.list>>[number]
  let robotRow: RobotRow | null = null,
    cameraRow: RobotRow | null = null,
    robotSeen: number | null = null,
    robotInfo: string | null = null,
    robotAddress: string | null = null,
    robotDrop: RobotStatus['drop'] = null
  async function refreshRobot() {
    const rows = await store.devices.list(robotId)
    robotRow = rows.find((row) => row.model === robotModel) ?? null
    cameraRow = rows.find((row) => row.model === cameraModel) ?? null
  }
  await refreshRobot()
  function robotStatus(now: number): RobotStatus {
    const session = link?.session ?? null,
      latest = robot.latest(now)
    if (session?.latest) robotSeen = session.latest.time
    if (session?.address) robotAddress = session.address
    return {
      paired: !!robotRow?.pairedAt,
      pending: !!robotRow && !robotRow.pairedAt && (robotRow.expires ?? 0) > now,
      online: !!latest,
      firmware: session?.firmware ?? robotRow?.firmware ?? null,
      state: latest?.state ?? null,
      rtt: latest ? (session?.rtt ?? null) : null,
      lastSeen: robotSeen,
      address: robotAddress,
      info: session?.info ?? robotInfo,
      drop: robotDrop,
    }
  }
  function cameraStatus(now: number): CameraStatus {
    const status = linkCamera.status()
    return {
      ...status,
      paired: !!cameraRow?.pairedAt,
      pending: !!cameraRow && !cameraRow.pairedAt && (cameraRow.expires ?? 0) > now,
      firmware: status.firmware ?? cameraRow?.firmware ?? null,
    }
  }
  // A paired mBot2 is the sensor source of the main views, before a bench CyberPi.
  function robotHardware(now: number): Hardware | null {
    if (!robotRow?.pairedAt) return null
    const latest = robot.latest(now)
    return {
      source: 'mbot2',
      online: !!latest,
      lastSeen: robotSeen,
      readings: latest?.readings ?? {},
      capabilities: robotRow.capabilities,
    }
  }
  function snapshot(): State {
    const now = Date.now()
    return {
      ...robot.sample(now),
      capabilities: [
        ...robot.capabilities,
        ...(options.camera || cameraRow?.pairedAt ? (['camera', 'snapshot', 'record'] as const) : []),
      ],
      ready: robot.ready,
      camera: camera.online,
      cam: cameraStatus(now),
      serverRecording: {
        ...keepPlan,
        state: !keepPlan.record
          ? 'off'
          : recorder.started && recorder.trigger === 'continuous'
            ? 'recording'
            : serverFull
              ? 'full'
              : 'waiting',
      },
      robot: robotStatus(now),
      hardware: robotHardware(now) ?? bench.hardware(),
      assistant: assistant?.choice.enabled ?? false,
      autopilot: autopilot.permission,
      vision: vision.read(),
      recorder: recorder.available,
      broker: !!broker?.connected,
      owner: control.name,
      lease: null,
      recording: recorder.started,
      benchRecording: bench.recorder.started !== null,
      events: events.slice(0, 6),
    }
  }
  let latchWork = Promise.resolve()
  function emergency() {
    if (settings.emergency) return
    settings.emergency = true
    robot.disarm()
    control.release()
    log('emergency', 'critical')
    latchWork = latchWork.then(() => writeFile(latch, '1')).catch((err) => app.log.error(err))
  }
  const autopilot = new Autopilot(
    robot,
    ({ task, meters, end }) => {
      log('aiTaskEnd', 'info', meters + ' m')
      assistant?.note(['ended', task, meters, end].join(' '))
    },
    () => vision.read(),
  )
  let assistant: Assistant | null = null
  const mapper = new Mapper(await store.get('homeMap', null))
  const eyes = new MapEyes(mapper, vision, store)
  let mapWrite = Promise.resolve()
  function keepMap() {
    if (!mapper.changed) return mapWrite
    mapper.changed = false
    return (mapWrite = mapWrite
      .then(() => store.set('homeMap', mapper.kept))
      .catch((err) => app.log.error(err)))
  }
  const control = new Control(robot, snapshot, log, emergency, autopilot)
  const voice = new Voice(
    () => link,
    () => (settings.power.sound ? settings.volume : 0),
    log,
  )
  await auth(
    app,
    store,
    (id) => {
      control.revoke(id)
      voice.revoke(id)
    },
    options.origin,
    options.key,
  )
  await app.register(swaggerUI, { routePrefix: v + '/docs' })
  app.get('/health', () => ({ ok: true }))
  app.get(v + '/control', { websocket: true }, (ws, req) => control.connect(ws, req.account))
  app.get(v + '/voice', { websocket: true }, (ws, req) => voice.connect(ws, req.account))
  app.get(v + '/robots', () => snapshot())
  app.get(v + '/events', () => store.recent())
  app.get(v + '/power/history', () => store.powerHistory(Date.now()))
  app.get(v + '/sensors', () => store.history())
  app.get(v + '/devices', () => {
    const { online, camera, capabilities } = snapshot()
    return {
      id: robotId,
      devices: [
        { id: 'cyberpi', online },
        { id: 'cams3', online: camera },
      ],
      capabilities,
    }
  })
  app.post(v + '/control/emergency', async (req, res) => {
    if (req.account.role === 'viewer') return res.code(403).send({ error: 'denied' })
    emergency()
    control.publish()
    await latchWork
    return { ok: true }
  })
  app.post(v + '/control/reset', async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    const pending = latchWork
    await pending
    if (pending !== latchWork) return res.code(409).send({ error: 'busy' })
    settings.emergency = false
    latchWork = latchWork
      .then(() => unlink(latch))
      .catch((err) => {
        if (err.code !== 'ENOENT') {
          settings.emergency = true
          app.log.error(err)
        }
      })
    await latchWork
    log('reset', 'ok', req.account.name)
    control.publish()
    return { ok: true }
  })
  // The mBot2's eyes and the CyberPi's LEDs follow the saved settings and the
  // power mode.
  function robotLights() {
    const on = settings.power.lighting
    link?.session?.lights(
      on ? settings.eyeLight : 0,
      on ? settings.lights : '#000000',
      on ? settings.lineLight : 'off',
    )
  }
  // The CyberPi's screen: the link and battery state, the display text or nothing. Power modes
  // without screen brightness leave it blank.
  function robotScreen() {
    const session = link?.session
    if (!session) return
    const screen = settings.power.brightness ? settings.screen : 'off',
      battery = session.latest?.readings.battery ?? null
    // The robot reports its battery first. Waiting for it saves a redraw a minute later.
    if (screen === 'status' && battery === null && Date.now() - session.opened < 10000) return
    session.screen(
      screen,
      screenLines(screen, settings.display, {
        battery,
        charging: session.battery.charge === 'charging',
        mode: settings.mode,
      }),
    )
  }
  // In standby the robot and the camera switch off all they can. A recording ends as if stopped
  // by hand; the continuous one goes on afterwards.
  function robotRest() {
    const { rest } = settings.power
    link?.session?.rest(!!rest)
    linkCamera.tick()
    if (rest && recorder.started) void recorder.stop().catch((err) => app.log.error(err))
  }
  function configure(change: Change) {
    if (change.mode || (change.custom && settings.mode === 'custom') || change.threshold)
      control.release()
    const previous = settings.mode
    settings.apply(change)
    // Stop at once if the change leaves the robot unready.
    if (!robot.ready) robot.halt()
    if (!settings.power.vision) vision.clear()
    if (change.mode) {
      if (previous !== change.mode || change.custom) log('mode', 'info', change.mode)
    }
    if (change.custom && !change.mode && settings.mode === 'custom') log('mode', 'info', settings.mode)
    if (change.lights) log('lighting', 'info', settings.lights)
    robotLights()
    robotScreen()
    robotRest()
    return store.set('profile', settings.stored)
  }
  app.patch(
    v + '/settings',
    { schema: { body: z.toJSONSchema(deviceChange, { target: 'draft-7' }) } },
    async (req, res) => {
      if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
      await configure(deviceChange.parse(req.body))
      control.publish()
      return snapshot()
    },
  )
  // With ?after=<number> the answer waits for a newer picture, so a viewer is never behind.
  app.get(
    v + '/camera/frame',
    { config: { rateLimit: { max: 3000, timeWindow: '1 minute' } } },
    async (req, res) => {
      const { after } = z.object({ after: z.coerce.number().int().min(0).optional() }).parse(req.query)
      if (!camera.online) return res.code(503).send({ error: 'camOffline' })
      res.type('image/jpeg').header('cache-control', 'no-store')
      if (after === undefined) return res.send(await frame())
      const next = await camera.newer(after)
      if (!next) return res.code(503).type('application/json').send({ error: 'camOffline' })
      return res.header('x-robos-frame', next.id).send(next.jpeg)
    },
  )
  const clips = recorder.dir
  await app.register(staticFiles, { root: clips, serve: false })
  const bench = deviceGateway(app, {
    store,
    root: clips,
    origin: options.origin,
    retention,
    log,
  })
  mediaRoutes(app, v + '/recordings', recorder, /^\d{13}\.mp4$/, (user) => log('deleted', 'info', user))
  const photos = new Photos(clips)
  async function takePhoto() {
    if (!camera.online) throw Error('camera')
    const id = photos.save(await frame())
    log('photoTaken', 'info')
    return id
  }
  photos.routes(app, takePhoto, (user) => log('photoDeleted', 'info', user))
  // The robot dials this host. Suggest its LAN addresses, or the ones the operator set.
  function addresses() {
    const fixed = (process.env.ROBOS_ROBOT_ADDRESS || '')
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean)
    if (fixed.length) return fixed
    return Object.values(networkInterfaces())
      .flat()
      .filter((i) => i && i.family === 'IPv4' && !i.internal)
      .map((i) => i!.address)
  }
  // The robot's Wi-Fi network, encrypted in the database. Never logged.
  const vault = secrets(join(data, 'secret.key'))
  async function network() {
    const sealed = await store.get<string | null>('robotNetwork', null)
    return sealed ? (robotNetwork.safeParse(vault.open('robotNetwork', sealed)).data ?? null) : null
  }
  const bundled = bundledFirmware(
    process.env.ROBOS_FIRMWARE || join(root, 'firmware/cyberpi-native/.pio/build/cyberpi'),
  )
  const bundledCamera = bundledFirmware(
    process.env.ROBOS_CAMERA_FIRMWARE || join(root, 'firmware/cams3/.pio/build/u174b'),
    /cams3-rasta\.\d+/,
  )
  await firmwareRoutes(app, { prefix: v, data, store, vault, bundled, camera: bundledCamera, log })
  const robotAdmin = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }
  app.get(v + '/robot/link', async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    await refreshRobot()
    return {
      enabled: !!link,
      port: link?.port ?? null,
      addresses: link ? addresses() : [],
      robotId: robotRow?.pairedAt ? robotRow.id : null,
      network: (await network())?.ssid ?? null,
      join: link?.join ?? null,
      firmware: bundled.name(),
      cameraFirmware: bundledCamera.name(),
    }
  })
  // The browser writes the network into the robot program, so only this route returns the
  // password.
  app.get(v + '/robot/network', robotAdmin, async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    const saved = await network()
    if (!saved) return res.code(404).send({ error: 'noNetwork' })
    return res.header('cache-control', 'no-store').send(saved)
  })
  app.put(v + '/robot/network', robotAdmin, async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    await store.set('robotNetwork', vault.seal('robotNetwork', robotNetwork.parse(req.body)))
    log('networkSaved', 'info', req.account.name)
    return { ok: true }
  })
  app.delete(v + '/robot/network', robotAdmin, async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    await store.unset('robotNetwork')
    log('networkForgotten', 'info', req.account.name)
    return { ok: true }
  })
  // An invitation for the robot or for its camera, five minutes long.
  const invite = (part: 'robot' | 'camera') => async (req: FastifyRequest, res: FastifyReply) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    if (!link) return res.code(503).send({ error: 'linkDisabled' })
    await store.devices.expire()
    await refreshRobot()
    const old = part === 'robot' ? robotRow : cameraRow
    if (old?.pairedAt) return res.code(409).send({ error: 'slotBusy' })
    if (old) await store.devices.remove(old.id, robotId)
    // Only the digest is stored. The device proves the token without sending it.
    const token = randomBytes(32).toString('hex'),
      id = randomUUID(),
      expires = Date.now() + expiryMs
    const row = await store.devices.invite({
      id,
      robot: robotId,
      slot: part === 'robot' ? 'controller' : 'camera',
      model: part === 'robot' ? robotModel : cameraModel,
      expires,
      invitation: createHash('sha256').update(token).digest('hex'),
    })
    await refreshRobot()
    if (!row) return res.code(409).send({ error: 'slotBusy' })
    log(part === 'robot' ? 'robotInvited' : 'cameraInvited', 'info', req.account.name)
    control.publish()
    return res.code(201).send({ id, token, expires, port: link.port, addresses: addresses() })
  }
  app.post(v + '/robot/invitations', robotAdmin, invite('robot'))
  app.post(v + '/camera/invitations', robotAdmin, invite('camera'))
  app.delete(v + '/camera', robotAdmin, async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    await refreshRobot()
    const row = cameraRow
    if (!row) return res.code(404).send({ error: 'missingDevice' })
    await store.devices.remove(row.id, robotId)
    linkCamera.detach()
    linkCamera.firmware = linkCamera.address = null
    // The camera stops recording as soon as it learns that it was unpaired.
    linkCamera.plan = { ...linkCamera.plan, record: false }
    await store.set('cardPlan', linkCamera.plan)
    await refreshRobot()
    log(row.pairedAt ? 'cameraRevoked' : 'inviteCancelled', 'info', req.account.name)
    control.publish()
    return { ok: true }
  })
  app.put(v + '/camera/settings', robotAdmin, async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    const look = cameraLook.parse(req.body)
    // One recording has one picture size. A continuous one goes on in a new file.
    const resized = !!recorder.started && look.size !== linkCamera.look.size
    if (resized && recorder.trigger !== 'continuous')
      return res.code(409).send({ error: 'recordingNow' })
    if (resized) void recorder.stop()
    linkCamera.look = look
    await store.set('cameraLook', look)
    linkCamera.tick()
    control.publish()
    return { ok: true }
  })
  // Recording to the camera's own card. A camera that is offline gets the plan when it returns.
  app.put(v + '/camera/card', robotAdmin, async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    const plan = cardPlan.parse(req.body)
    if (!cameraRow?.pairedAt) return res.code(404).send({ error: 'missingDevice' })
    const changed = plan.record !== linkCamera.plan.record
    linkCamera.plan = plan
    await store.set('cardPlan', plan)
    linkCamera.sendPlan()
    if (changed) log(plan.record ? 'cardStart' : 'cardStop', 'info', req.account.name)
    control.publish()
    return { ok: true }
  })
  app.post(v + '/camera/card/format', robotAdmin, async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    if (!linkCamera.formatCard()) return res.code(409).send({ error: 'cardNotUnreadable' })
    log('cardFormat', 'warning', req.account.name)
    return { ok: true }
  })
  // Confirms a robot that waits on the network, after comparing its code.
  app.post(v + '/robot/join', robotAdmin, async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    const { code } = z
      .object({ code: z.string().regex(/^\d{6}$/) })
      .strict()
      .parse(req.body)
    if (!(await link?.approve(code))) return res.code(409).send({ error: 'joinGone' })
    return { ok: true }
  })
  app.delete(v + '/robot', robotAdmin, async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    await refreshRobot()
    const row = robotRow
    if (!row) return res.code(404).send({ error: 'missingDevice' })
    control.release()
    robot.disarm()
    await store.devices.remove(row.id, robotId)
    link?.drop(row.id)
    await refreshRobot()
    log(row.pairedAt ? 'robotRevoked' : 'inviteCancelled', 'info', req.account.name + ' · ' + robotModel)
    control.publish()
    return { ok: true }
  })
  // A sound on the CyberPi's speaker at the saved volume, unless the power mode is silent. Returns
  // what keeps it from playing.
  function playSound(sound: RobotSound) {
    const session = link?.session
    if (!session || session.closed) return 'robotOffline'
    if (!settings.power.sound || !settings.volume) return 'muted'
    return session.play(sound, settings.volume) ? null : 'soundUnsupported'
  }
  app.post(
    v + '/robot/sound',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, res) => {
      if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
      const sound = z
        .union([
          z.object({ sound: z.enum(robotSounds) }).strict(),
          z.object({ tone: z.number().int().min(20).max(5000) }).strict(),
        ])
        .parse(req.body)
      const error = playSound(sound)
      return error ? res.code(409).send({ error }) : res.code(202).send({ ok: true })
    },
  )
  function perform(code: Action, trigger: RecordingTrigger = 'manual', profile?: RecordingProfile) {
    switch (code) {
      case 'record': {
        if (settings.power.rest) return false
        const begin = () => {
          const success =
            camera.online &&
            recorder.start(frame, Math.min(settings.power.fps, 15), { trigger, profile })
          if (success) log('recordStart', 'ok')
          return success
        }
        if (!recorder.started || recorder.trigger !== 'continuous') return begin()
        // Its own file, which is never deleted for room. The continuous recording goes on after it.
        if (!camera.online) return false
        void recorder.stop().then(() => begin() || log('recorderError', 'warning'))
        return true
      }
      case 'finish':
        // A rule ends what a rule or a person started, not the continuous recording.
        if (trigger === 'aiAction' || trigger === 'manual')
          void endRecording().catch((err) => app.log.error(err))
        else if (recorder.trigger !== 'continuous') void recorder.stop()
        break
      case 'stop':
        robot.halt()
        control.release()
        break
      case 'lightsOff':
        void configure({ lights: '#000000', eyeLight: 0, lineLight: 'off' })
        break
      case 'notify':
        log('notification', 'info')
        break
      default:
        void configure({ mode: code })
    }
    return true
  }
  app.post(v + '/recordings', async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    const { start, profile } = z
      .object({ start: z.boolean(), profile: recordingProfile.optional() })
      .strict()
      .parse(req.body)
    if (start && !perform('record', 'manual', profile))
      return res.code(409).send({ error: 'recorderError' })
    if (!start) await endRecording(req.account.name)
    control.publish()
    return { ok: true }
  })
  app.put(v + '/recordings/continuous', robotAdmin, async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    const plan = serverPlan.parse(req.body)
    await planRecording(plan, req.account.name)
    // A new file follows the new choice.
    if (recorder.started && recorder.trigger === 'continuous') await recorder.stop()
    keepRecording()
    control.publish()
    return { ok: true }
  })
  const saved = savedRules.parse(await store.get('rules', []))
  const rules = new Rules(
    saved.rows,
    perform,
    (ok, id) => log(ok ? 'ruleRun' : 'ruleFailed', ok ? 'ok' : 'warning', id.slice(0, 8)),
    (schedule) => store.set('rules', schedule),
  )
  const skipped = await rules.restore(saved.clocks)
  if (skipped) log('ruleSkipped', 'warning', String(skipped))
  function runRules(state: State) {
    void rules.tick(state).catch((err) => {
      app.log.error(err)
      log('ruleFailed', 'warning')
    })
  }
  app.get(v + '/automations', () => rules.rows)
  app.get(v + '/automations/status', () => rules.status())
  app.post(v + '/automations', { bodyLimit: 65536 }, async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    const rows = ruleSet.parse(req.body)
    await rules.replace(rows)
    log('rules', 'info', req.account.name)
    return rows
  })
  app.post(v + '/ai/vision', async (req, res) => {
    if (req.account.role !== 'admin' || !vision.configured)
      return res.code(403).send({ error: 'denied' })
    const update = visionUpdate.parse(req.body)
    if (update.settings?.model === 'wide' && !wide.ready)
      return res.code(409).send({ error: 'wideMissing' })
    await setVision(update, req.account.name)
    return { ok: true }
  })
  function setVision(update: z.infer<typeof visionUpdate>, user: string) {
    const write = visionWrite.then(async () => {
      const options = {
        enabled: update.enabled ?? vision.enabled,
        settings: update.settings ?? vision.options.settings,
      }
      if (isDeepStrictEqual(options, vision.options)) return
      await store.set('visionOptions', options)
      vision.clear()
      vision.options = options
      log('visionChanged', 'info', user)
    })
    visionWrite = write.catch(() => {})
    return write
  }
  wideRoutes(
    app,
    wide,
    async (user) => {
      const { settings } = vision.options
      if (settings.model === 'wide')
        await setVision({ settings: { ...settings, model: 'balanced' } }, user)
      await vision.forget()
    },
    log,
  )
  app.get(v + '/ai/vision/history', () => store.detectionHistory())
  app.delete(v + '/ai/vision/history', async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    const erase = historyWrite.then(async () => {
      await store.clearDetections()
    })
    historyWrite = erase.catch(() => {})
    await erase
    log('historyCleared', 'info', req.account.name)
    return { ok: true }
  })
  const map = {
    state: () => mapper.state(eyes.sees),
    record: (on: boolean) => {
      if (on && mapper.full) return false
      mapper.recording = on
      if (!on) void keepMap()
      return true
    },
    name: (name: string) => mapper.name(name),
  }
  mapRoutes(app, {
    ...map,
    roam: () => autopilot.explore(),
    rename: (id, name) => mapper.rename(id, name),
    clear: async (user) => {
      await eyes.clear()
      await keepMap()
      log('mapCleared', 'info', user)
    },
    keep: keepMap,
  })
  const journal = new Journal(store, (err) => app.log.error(err))
  telemetryRoutes(app, { store, journal, log: (event, user) => log(event, 'info', user) })
  const tools = robotTools({
    map,
    state: snapshot,
    autopilot,
    pictures: () => !!assistant?.choice.pictures,
    frame,
    photo: takePhoto,
    configure,
    play: playSound,
    perform: (code) => perform(code, 'aiAction'),
    labels: async () => (await vision.worker())?.labels ?? [],
    done: (who, step) => {
      log('aiTool', 'info', who + ' · ' + step)
      assistant?.step(step)
      control.publish()
    },
  })
  assistant = await assistantRoutes(app, {
    store,
    vault,
    tools,
    log,
    halt: (off) => (off ? autopilot.end() : autopilot.cancel()),
  })
  app.get(v + '/ai', async () => ({
    vision: vision.configured,
    worker: await vision.worker(),
    analyze: vision.enabled,
    settings: vision.options.settings,
    wide: wide.status(),
  }))
  let cpu = 0,
    usage = process.cpuUsage(),
    at = Date.now()
  app.get(v + '/diagnostics', () => ({
    cpu,
    uptime: process.uptime(),
    memory: process.memoryUsage().rss,
    version: process.version,
    ...recorder.usage(),
  }))
  if (existsSync(join(web, 'index.html'))) {
    // Asset hashes change on rebuild. Resolve files at request time rather than registering a fixed list.
    await app.register(staticFiles, { root: web, decorateReply: false })
    app.setNotFoundHandler((req, res) =>
      req.method === 'GET' && !req.url.startsWith('/api/') && !req.url.startsWith('/assets/')
        ? res.sendFile('index.html', web)
        : res.code(404).send({ error: 'invalid' }),
    )
  }
  let warning = '',
    obstacle = false,
    mapped = 0,
    sampled = 0,
    charge: Charge | null = null
  const timers = [
    setInterval(() => control.tick(Date.now()), 25),
    setInterval(() => control.publish(), 200),
    setInterval(() => {
      const s = snapshot()
      const { live, battery } = sensorView(s)
      robotScreen()
      journal.tick(s)
      const status =
        !live || battery === null || s.charge === 'charging'
          ? ''
          : battery <= 5
            ? 'critical'
            : battery <= s.low
              ? 'low'
              : ''
      if (status && warning !== status) log(status, status === 'critical' ? 'critical' : 'warning')
      warning = status
      // The state survives a lost connection, so reconnecting while charging logs nothing.
      if (s.charge && s.charge !== charge) {
        if (charge || s.charge !== 'idle')
          log(chargeEvents[s.charge], s.charge === 'error' ? 'warning' : 'info')
        charge = s.charge
      }
      const near = s.distance !== null && s.distance <= s.threshold
      if (!obstacle && near) log('blocked', 'warning')
      obstacle = near
      runRules(s)
      const delta = process.cpuUsage(usage)
      cpu = (delta.user + delta.system) / Math.max(1, Date.now() - at) / 10000
      usage = process.cpuUsage()
      at = Date.now()
    }, 1000),
    // Every second while somebody drives, otherwise every five.
    setInterval(() => {
      const publish = ++sampled % 5 === 0
      if (!publish && !closeKinds.some((kind) => kind === journal.kind)) return
      const point = samplePoint(snapshot())
      // Without a paired device there is nothing to keep.
      if (point.source) void store.sample(point.time, point).catch((err) => app.log.error(err))
      if (publish && broker?.connected)
        broker.publish('robos/v1/mbot2-01/telemetry', JSON.stringify(point), { qos: 0, retain: false })
    }, 1000),
    setInterval(() => {
      void store.prune().catch((err) => app.log.error(err))
      recorder.cleanup(retention)
    }, 3600000),
    setInterval(() => {
      vision.hurry = autopilot.permission?.task === 'approach'
      vision.target = autopilot.seeks
      void vision.tick(camera.online && settings.power.vision, () => camera.sample(vision.rate))
    }, 25),
    setInterval(() => {
      const latest = robot.latest()
      if (latest && latest.time !== mapped) {
        mapped = latest.time
        const { encoderAngles: angles, orientation, distance } = latest.readings
        const { time, motors } = latest
        journal.moved(robot.sample(latest.time).speed, latest.time)
        mapper.report({ time, angles, motors, heading: orientation?.[2], distance })
      }
      // Following needs every picture the analysis can take.
      if (autopilot.permission?.task === 'approach') return
      void eyes.tick(
        async () => {
          if (!camera.online || !settings.power.vision) throw Error('camera')
          const jpeg = await camera.sample(Math.max(4, vision.rate))
          return { jpeg, time: camera.taken ?? Date.now() }
        },
        () => vision.read()?.objects ?? [],
      )
    }, 25),
    setInterval(() => void keepMap(), 15000),
    setInterval(() => voice.update(), 1000),
    setInterval(keepRecording, 1000),
  ]
  await store.prune()
  recorder.cleanup(retention)
  if (options.robot)
    link = await robotLink({
      ...options.robot,
      group: robotId,
      store: store.devices,
      log,
      heard: (block) => voice.heard(block),
      camera: linkCamera,
      cameraChange: () =>
        void refreshRobot()
          .then(() => control.publish())
          .catch((err) => app.log.error(err)),
      change: (ended) => {
        if (ended) {
          robotDrop = { time: Date.now(), reason: ended.summary() }
          robotInfo = ended.info ?? robotInfo
        } else {
          robotRest()
          robotLights()
          robotScreen()
        }
        voice.update()
        void refreshRobot()
          .then(() => control.publish())
          .catch((err) => app.log.error(err))
      },
    })
  log('started')
  app.addHook('preClose', async () => {
    timers.forEach(clearInterval)
    voice.close()
    assistant?.stop()
    control.shutdown()
    await link?.close()
    broker?.end(true)
    vision.clear()
    wide.stop()
    await rules.flush()
    await journal.stop()
    await recorder.stop()
    await visionWrite
    await historyWrite
    await keepMap()
    await latchWork
  })
  app.addHook('onClose', async () => store.close())
  return app
}
