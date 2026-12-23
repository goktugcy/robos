import Fastify from 'fastify'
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
import { readFile, writeFile, unlink } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { z, ZodError } from 'zod'
import mqtt from 'mqtt'
import { database } from '@robos/database'
import {
  deviceChange,
  driveTargets,
  expiryMs,
  robotId,
  robotModel,
  robotSounds,
  lineLights,
  type LineLight,
  ruleSet,
  action,
  type Action,
  recordingProfile,
  visionDefaults,
  visionUpdate,
  visionSettings,
  samplePoint,
  sensorView,
  type RecordingProfile,
  type RecordingTrigger,
  type Change,
  type Event,
  type Hardware,
  type Level,
  type RobotStatus,
  type RobotUpdate,
  type State,
} from '@robos/protocol'
import { SimulatedCameraAdapter, SimulatedRobotAdapter } from '@robos/simulator'
import { Recorder } from '@robos/recorder'
import { auth, v } from './auth'
import { mediaRoutes } from './media'
import { Control } from './control'
import { deviceGateway } from './devices'
import { Vision } from './vision'
import { Rules, savedRules } from './rules'
import { gaveWay, robotLink, type RobotLink } from './link'
import { DriveSwitch, PhysicalRobotAdapter } from './physical'
import { screenLines, suspended } from '@robos/shared'
const root = fileURLToPath(new URL('../../../', import.meta.url))
const web = join(root, 'apps/web/dist')
export async function createServer(
  options: {
    data?: string
    origin?: string
    key?: string
    quiet?: boolean
    media?: string
    // The robot link listener. Without it the real robot cannot connect.
    robot?: { host: string; port: number }
    // The robot program the panel installs over the link, firmware/cyberpi/robot.py.
    program?: string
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
  const bot = new SimulatedRobotAdapter(),
    cam = new SimulatedCameraAdapter()
  // The simulator also keeps the shared settings: mode, power, thresholds and the latch.
  let link: RobotLink | null = null
  const physical = new PhysicalRobotAdapter(() => link?.session ?? null, bot)
  const drive = new DriveSwitch(bot, physical)
  const latch = join(data, 'emergency')
  bot.emergency = existsSync(latch)
  // Profiles saved by robot programs 15 to 18 may hold a fill light colour the sensor lacks.
  const profile = await store.get<Record<string, unknown>>('profile', {})
  if (!lineLights.includes(profile.lineLight as LineLight)) delete profile.lineLight
  let settings = deviceChange.parse(profile)
  bot.apply(settings)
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
  const vision = new Vision(
    z.object({ enabled: z.boolean(), settings: visionSettings }).parse(savedVision),
    log,
    (items) => {
      historyWrite = historyWrite
        .then(() => store.saveDetections(items))
        .catch((err) => app.log.error(err))
    },
    () => runRules(snapshot()),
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
  const recorder = new Recorder(options.media || join(data, 'recordings'), quota * 1024 ** 2, (code) =>
    log(code, code === 'recordEnd' ? 'info' : 'warning'),
  )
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
  let ai = false
  let aiEnabled = await store.get('ai', false)
  const ollama = process.env.OLLAMA_URL
  const model = process.env.OLLAMA_MODEL
  async function checkAI() {
    if (!aiEnabled || !ollama || !model || suspended(bot.mode)) {
      ai = false
      return
    }
    try {
      const res = await fetch(ollama + '/api/tags', { signal: AbortSignal.timeout(3000) })
      ai = ((await res.json()) as { models: { name: string }[] }).models.some((m) => m.name === model)
    } catch {
      ai = false
    }
  }
  type RobotRow = Awaited<ReturnType<typeof store.devices.list>>[number]
  let robotRow: RobotRow | null = null,
    robotSeen: number | null = null,
    robotInfo: string | null = null,
    robotAddress: string | null = null,
    robotDrop: RobotStatus['drop'] = null,
    robotUpdate: RobotUpdate | null = null
  async function refreshRobot() {
    const rows = await store.devices.list(robotId)
    robotRow = rows.find((row) => row.model === robotModel) ?? null
  }
  await refreshRobot()
  function robotStatus(now: number): RobotStatus {
    const session = link?.session ?? null,
      latest = physical.latest(now)
    if (session?.latest) robotSeen = session.latest.time
    if (session?.address) robotAddress = session.address
    // The previous program is back and says why the installed version gave way. That can
    // also come after the version was installed and ran for a while.
    const why = robotUpdate && session ? gaveWay(session.info, robotUpdate.version) : null
    if (robotUpdate && why && session!.program < robotUpdate.version && robotUpdate.reason !== why) {
      robotUpdate.state = 'failed'
      robotUpdate.reason = why
      robotUpdate.time = now
      log('robotUpdateFailed', 'warning', 'v' + robotUpdate.version + ' · ' + robotUpdate.reason)
    }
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
      update: robotUpdate,
    }
  }
  // A paired mBot2 is the real sensor source, also while the simulator is the drive target.
  function robotHardware(now: number): Hardware | null {
    if (!robotRow?.pairedAt) return null
    const latest = physical.latest(now)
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
      ...drive.sample(now),
      ready: drive.ready,
      target: drive.target,
      robot: robotStatus(now),
      hardware: robotHardware(now) ?? bench.hardware(),
      ai: ai && aiEnabled && !suspended(bot.mode),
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
    if (bot.emergency) return
    bot.emergency = true
    drive.disarm()
    control.release()
    log('emergency', 'critical')
    latchWork = latchWork.then(() => writeFile(latch, '1')).catch((err) => app.log.error(err))
  }
  const control = new Control(drive, snapshot, log, emergency)
  await auth(app, store, (id) => control.revoke(id), options.origin, options.key)
  await app.register(swaggerUI, { routePrefix: v + '/docs' })
  app.get('/health', () => ({ ok: true }))
  app.get(v + '/control', { websocket: true }, (ws, req) => control.connect(ws, req.account))
  app.get(v + '/robots', () => snapshot())
  app.get(v + '/events', () => store.recent())
  app.get(v + '/power/history', () => store.powerHistory(Date.now()))
  app.get(v + '/sensors', () => store.history())
  app.get(v + '/devices', () => ({
    id: 'mbot2-01',
    simulated: true,
    devices: [
      { id: 'cyberpi', online: bot.active },
      { id: 'cams3', online: bot.camera },
    ],
    capabilities: bot.capabilities,
  }))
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
    bot.emergency = false
    latchWork = latchWork
      .then(() => unlink(latch))
      .catch((err) => {
        if (err.code !== 'ENOENT') {
          bot.emergency = true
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
    const on = bot.power.lighting
    link?.session?.lights(on ? bot.eyeLight : 0, on ? bot.lights : '#000000', on ? bot.lineLight : 'off')
  }
  // The CyberPi's screen: the link and battery state, the display text or nothing. Power modes
  // without screen brightness leave it blank.
  function robotScreen() {
    const session = link?.session
    if (!session) return
    const screen = bot.power.brightness ? bot.screen : 'off',
      battery = session.latest?.readings.battery ?? null
    // The robot reports its battery first. Waiting for it saves a redraw a minute later.
    if (screen === 'status' && battery === null && Date.now() - session.opened < 10000) return
    session.screen(screen, screenLines(screen, bot.display, { battery, mode: bot.mode }))
  }
  function configure(change: Change) {
    if (
      change.mode ||
      (change.custom && bot.mode === 'custom') ||
      change.stale ||
      change.online === false ||
      change.obstacle ||
      change.battery !== undefined ||
      change.threshold
    )
      control.release()
    const previous = bot.mode
    drive.apply(change)
    if (!bot.camera || !bot.power.vision) vision.clear()
    if (change.camera === false) void recorder.stop(true)
    if (change.mode) {
      if (previous !== change.mode || change.custom) log('mode', 'info', change.mode)
      void checkAI()
    }
    if (change.custom && !change.mode && bot.mode === 'custom') log('mode', 'info', bot.mode)
    if (change.online !== undefined)
      log(change.online ? 'connected' : 'offline', change.online ? 'ok' : 'warning')
    if (change.camera !== undefined)
      log(change.camera ? 'camConnected' : 'camOffline', change.camera ? 'ok' : 'warning')
    if (change.stale !== undefined)
      log(change.stale ? 'stale' : 'restored', change.stale ? 'warning' : 'ok')
    if (change.lights) log('lighting', 'info', bot.lights)
    robotLights()
    robotScreen()
    settings = {
      mode: bot.mode,
      custom: bot.custom,
      lights: bot.lights,
      eyeLight: bot.eyeLight,
      lineLight: bot.lineLight,
      display: bot.display,
      screen: bot.screen,
      volume: bot.volume,
      threshold: bot.threshold,
      low: bot.low,
    }
    return store.set('profile', settings)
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
  app.get(v + '/camera/frame', async (_, res) => {
    if (!bot.camera) return res.code(503).send({ error: 'camOffline' })
    return res.type('image/jpeg').send(await cam.frame(bot.sample(Date.now())))
  })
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
  const robotAdmin = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }
  // The robot program in this server's own files, without any settings filled in, so no
  // Wi-Fi password or invitation ever leaves the server with it.
  const programFile = options.program ?? join(root, 'firmware/cyberpi/robot.py')
  async function robotProgram() {
    const source = await readFile(programFile)
    const text = source.toString('utf8')
    const empty = ['WIFI_SSID', 'WIFI_PASSWORD', 'SERVER_HOST', 'INVITE_ID', 'INVITE'].every((name) =>
      new RegExp('^' + name + ' = ""$', 'm').test(text),
    )
    const version = Number(/^VERSION = "(\d+)"$/m.exec(text)?.[1] ?? 0)
    if (!empty || !version) throw new Error('Robot program template changed shape')
    return { version, source }
  }
  app.get(v + '/robot/link', async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    await refreshRobot()
    return {
      enabled: !!link,
      port: link?.port ?? null,
      addresses: link ? addresses() : [],
      robotId: robotRow?.pairedAt ? robotRow.id : null,
      program: await robotProgram().then(
        (p) => p.version,
        () => null,
      ),
    }
  })
  app.post(v + '/robot/invitations', robotAdmin, async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    if (!link) return res.code(503).send({ error: 'linkDisabled' })
    await store.devices.expire()
    await refreshRobot()
    if (robotRow?.pairedAt) return res.code(409).send({ error: 'slotBusy' })
    if (robotRow) await store.devices.remove(robotRow.id, robotId)
    // Only the digest is stored. The robot proves the token without sending it.
    const token = randomBytes(32).toString('hex'),
      id = randomUUID(),
      expires = Date.now() + expiryMs
    const row = await store.devices.invite({
      id,
      robot: robotId,
      slot: 'controller',
      model: robotModel,
      expires,
      invitation: createHash('sha256').update(token).digest('hex'),
    })
    await refreshRobot()
    if (!row) return res.code(409).send({ error: 'slotBusy' })
    log('robotInvited', 'info', req.account.name)
    control.publish()
    return res.code(201).send({ id, token, expires, port: link.port, addresses: addresses() })
  })
  app.delete(v + '/robot', robotAdmin, async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    await refreshRobot()
    const row = robotRow
    if (!row) return res.code(404).send({ error: 'missingDevice' })
    if (drive.target === robotModel) control.release('targetChanged')
    drive.target = 'simulator'
    physical.disarm()
    await store.devices.remove(row.id, robotId)
    link?.drop(row.id)
    await refreshRobot()
    log(row.pairedAt ? 'robotRevoked' : 'inviteCancelled', 'info', req.account.name + ' · ' + robotModel)
    control.publish()
    return { ok: true }
  })
  // Installs the server's robot program on the connected robot over the link. The robot
  // restarts into it; the result shows in the robot status when it reconnects.
  app.post(v + '/robot/program', robotAdmin, async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    const session = link?.session
    if (!session || session.closed) return res.code(409).send({ error: 'robotOffline' })
    const { version, source } = await robotProgram()
    const refused = session.install(version, source)
    if (refused) return res.code(409).send({ error: refused })
    // The robot restarts, so it leaves the drive first.
    if (drive.target === robotModel) {
      control.release('targetChanged')
      drive.halt()
      drive.target = 'simulator'
    }
    robotUpdate = session.update
    session.onUpdate = (update) => {
      if (update.state === 'failed')
        log('robotUpdateFailed', 'warning', 'v' + version + ' · ' + update.reason)
      control.publish()
    }
    log('robotUpdate', 'info', 'v' + version + ' · ' + req.account.name)
    control.publish()
    return res.code(202).send({ version, size: source.length })
  })
  // A sound on the CyberPi's speaker at the saved volume, unless the power mode is silent.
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
      const session = link?.session
      if (!session || session.closed) return res.code(409).send({ error: 'robotOffline' })
      if (!bot.power.sound || !bot.volume) return res.code(409).send({ error: 'muted' })
      if (!session.play(sound, bot.volume)) return res.code(409).send({ error: 'soundUnsupported' })
      return res.code(202).send({ ok: true })
    },
  )
  app.post(v + '/robot/target', robotAdmin, async (req, res) => {
    if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    const { target } = z
      .object({ target: z.enum(driveTargets) })
      .strict()
      .parse(req.body)
    if (target === drive.target) return { target }
    if (target === robotModel && !physical.latest()) return res.code(409).send({ error: 'robotOffline' })
    control.release('targetChanged')
    drive.halt()
    drive.target = target
    log('target', target === robotModel ? 'warning' : 'info', target + ' · ' + req.account.name)
    control.publish()
    return { target }
  })
  function perform(code: Action, trigger: RecordingTrigger = 'manual', profile?: RecordingProfile) {
    switch (code) {
      case 'record': {
        const success =
          bot.camera &&
          recorder.start(() => cam.frame(bot.sample(Date.now())), bot.sample(Date.now()).fps, {
            trigger,
            profile,
          })
        if (success) log('recordStart', 'ok')
        return success
      }
      case 'finish':
        void recorder.stop()
        break
      case 'stop':
        drive.halt()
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
    if (!start) await recorder.stop()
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
    const write = visionWrite.then(async () => {
      const options = {
        enabled: update.enabled ?? vision.enabled,
        settings: update.settings ?? vision.options.settings,
      }
      if (isDeepStrictEqual(options, vision.options)) return
      await store.set('visionOptions', options)
      vision.clear()
      vision.options = options
      log('visionChanged', 'info', req.account.name)
    })
    visionWrite = write.catch(() => {})
    await write
    return { ok: true }
  })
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
  app.get(v + '/ai', () => ({
    vision: vision.configured,
    analyze: vision.enabled,
    settings: vision.options.settings,
    configured: !!ollama && !!model,
    enabled: aiEnabled,
    model: model || null,
    ai,
  }))
  app.post(v + '/ai', async (req, res) => {
    if (req.account.role !== 'admin' || !ollama || !model || suspended(bot.mode))
      return res.code(403).send({ error: 'denied' })
    const input = z
      .union([
        z.object({ enabled: z.boolean() }),
        z.object({ question: z.string().min(1).max(1200), language: z.enum(['en', 'tr']) }),
      ])
      .parse(req.body)
    if ('enabled' in input) {
      aiEnabled = input.enabled
      await store.set('ai', aiEnabled)
      await checkAI()
      log(ai ? 'aiOn' : 'aiOff', aiEnabled && !ai ? 'warning' : 'info')
      return { ai }
    }
    if (!ai || !aiEnabled) return res.code(503).send({ error: 'aiOff' })
    const output = z.object({ answer: z.string().max(3000), suggest: action.nullable() }).strict()
    const state = bot.sample(Date.now())
    const response = await fetch(ollama + '/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(45000),
      body: JSON.stringify({
        model,
        stream: false,
        format: z.toJSONSchema(output),
        messages: [
          {
            role: 'system',
            content:
              'Explain simulated telemetry in ' +
              input.language +
              '. You cannot move or execute anything. Suggest a listed operation only when requested, otherwise null. Data: ' +
              JSON.stringify(state),
          },
          { role: 'user', content: input.question },
        ],
      }),
    })
    const result = output.parse(
      JSON.parse(((await response.json()) as { message: { content: string } }).message.content),
    )
    log('aiQuery', 'info', req.account.name)
    return result
  })
  app.post(v + '/ai/confirm', async (req, res) => {
    if (req.account.role !== 'admin' || !aiEnabled || suspended(bot.mode))
      return res.code(403).send({ error: 'denied' })
    const code = action.parse(req.body)
    log('aiAction', 'info', req.account.name + ' · ' + code)
    if (!perform(code, 'aiAction')) return res.code(409).send({ error: 'failed' })
    return { ok: true }
  })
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
    obstacle = false
  const timers = [
    setInterval(() => control.tick(Date.now()), 25),
    setInterval(() => control.publish(), 200),
    setInterval(() => {
      const s = snapshot()
      const { live, battery } = sensorView(s)
      robotScreen()
      const status =
        !live || battery === null ? '' : battery <= 5 ? 'critical' : battery <= s.low ? 'low' : ''
      if (status && warning !== status) log(status, status === 'critical' ? 'critical' : 'warning')
      warning = status
      const near = s.distance !== null && s.distance <= s.threshold
      if (!obstacle && near) log('blocked', 'warning')
      obstacle = near
      runRules(s)
      const delta = process.cpuUsage(usage)
      cpu = (delta.user + delta.system) / Math.max(1, Date.now() - at) / 10000
      usage = process.cpuUsage()
      at = Date.now()
    }, 1000),
    setInterval(() => {
      const point = samplePoint(snapshot())
      void store.sample(point.time, point).catch((err) => app.log.error(err))
      if (broker?.connected)
        broker.publish('robos/v1/mbot2-01/telemetry', JSON.stringify(point), { qos: 0, retain: false })
    }, 5000),
    setInterval(() => {
      void store.prune()
      recorder.cleanup(retention)
    }, 3600000),
    setInterval(
      () => void vision.tick(bot.camera && bot.power.vision, () => cam.frame(bot.sample(Date.now()))),
      125,
    ),
    setInterval(checkAI, 30000),
  ]
  await store.prune()
  recorder.cleanup(retention)
  if (options.robot)
    link = await robotLink({
      ...options.robot,
      group: robotId,
      store: store.devices,
      log,
      change: (ended) => {
        if (ended) {
          robotDrop = { time: Date.now(), reason: ended.summary() }
          robotInfo = ended.info ?? robotInfo
        } else {
          robotLights()
          robotScreen()
          // After an update the robot comes back with the new version, or with its previous
          // program if the new one did not start.
          const session = link?.session
          if (session && robotUpdate?.state === 'restarting') {
            const done = session.program === robotUpdate.version
            robotUpdate.state = done ? 'installed' : 'failed'
            robotUpdate.reason = done ? null : 'fallback'
            robotUpdate.time = Date.now()
            log(done ? 'robotUpdated' : 'robotUpdateFailed', done ? 'ok' : 'warning', session.firmware)
          }
        }
        void refreshRobot()
          .then(() => control.publish())
          .catch((err) => app.log.error(err))
      },
    })
  void checkAI()
  log('started')
  log('camConnected', 'ok')
  if (bot.active) log('connected', 'ok')
  app.addHook('preClose', async () => {
    timers.forEach(clearInterval)
    control.shutdown()
    await link?.close()
    broker?.end(true)
    vision.clear()
    await rules.flush()
    await recorder.stop()
    await visionWrite
    await historyWrite
    await latchWork
  })
  app.addHook('onClose', async () => store.close())
  return app
}
