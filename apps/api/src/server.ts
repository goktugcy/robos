import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import websocket from '@fastify/websocket'
import staticFiles from '@fastify/static'
import swagger from '@fastify/swagger'
import swaggerUI from '@fastify/swagger-ui'
import { mkdirSync, existsSync, readFileSync } from 'node:fs'
import { writeFile, unlink } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { z, ZodError } from 'zod'
import mqtt from 'mqtt'
import { database } from '@robos/database'
import {
  deviceChange,
  ruleSet,
  action,
  type Action,
  recordingProfile,
  visionDefaults,
  visionUpdate,
  visionSettings,
  type RecordingProfile,
  type RecordingTrigger,
  type Change,
  type Event,
  type Level,
  type State,
  type Sample,
} from '@robos/protocol'
import { SimulatedCameraAdapter, SimulatedRobotAdapter } from '@robos/simulator'
import { Recorder } from '@robos/recorder'
import { auth, v } from './auth'
import { mediaRoutes } from './media'
import { Control } from './control'
import { deviceGateway } from './devices'
import { Vision } from './vision'
import { Rules, savedRules } from './rules'
import { suspended } from '@robos/shared'
const root = fileURLToPath(new URL('../../../', import.meta.url))
const web = join(root, 'apps/web/dist')
export async function createServer(
  options: { data?: string; origin?: string; key?: string; quiet?: boolean; media?: string } = {},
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
  const latch = join(data, 'emergency')
  bot.emergency = existsSync(latch)
  let settings = deviceChange.parse(await store.get<Change>('profile', {}))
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
  function snapshot(): State {
    return {
      ...bot.sample(Date.now()),
      ai: ai && aiEnabled && !suspended(bot.mode),
      vision: vision.read(),
      recorder: recorder.available,
      broker: !!broker?.connected,
      owner: control.name,
      lease: null,
      recording: recorder.started,
      benchRecording: benchRecorder.started !== null,
      events: events.slice(0, 6),
    }
  }
  let latchWork = Promise.resolve()
  function emergency() {
    if (bot.emergency) return
    bot.emergency = true
    bot.disarm()
    control.release()
    log('emergency', 'critical')
    latchWork = latchWork.then(() => writeFile(latch, '1')).catch((err) => app.log.error(err))
  }
  const control = new Control(bot, snapshot, log, emergency)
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
    bot.apply(change)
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
    settings = {
      mode: bot.mode,
      custom: bot.custom,
      lights: bot.lights,
      display: bot.display,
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
  const benchRecorder = deviceGateway(app, {
    store,
    root: clips,
    origin: options.origin,
    retention,
    log,
  })
  mediaRoutes(app, v + '/recordings', recorder, /^\d{13}\.mp4$/, (user) => log('deleted', 'info', user))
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
        bot.halt()
        control.release()
        break
      case 'lightsOff':
        void configure({ lights: '#000000' })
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
      const status =
        !s.online || s.stale ? '' : s.battery <= 5 ? 'critical' : s.battery <= s.low ? 'low' : ''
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
      const { time, battery, distance, signal, speed, light, latency } = bot.sample(Date.now())
      const point: Sample = {
        time,
        battery: bot.active && !bot.stale ? battery : null,
        distance,
        signal,
        speed,
        light,
        latency,
      }
      void store.sample(time, point).catch((err) => app.log.error(err))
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
  void checkAI()
  log('started')
  log('camConnected', 'ok')
  if (bot.active) log('connected', 'ok')
  app.addHook('preClose', async () => {
    timers.forEach(clearInterval)
    control.shutdown()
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
