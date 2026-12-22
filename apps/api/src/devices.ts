import type { FastifyInstance, FastifyRequest } from 'fastify'
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { join } from 'node:path'
import { mediaRoutes } from './media'
import { z } from 'zod'
import { Recorder } from '@robos/recorder'
import {
  benchId,
  deviceModel,
  deviceSlot,
  expiryMs,
  measurements,
  registration,
  recordingProfile,
  robotModel,
  type DeviceModel,
  type Hardware,
  type Inventory,
  type Level,
} from '@robos/protocol'
import { CamS3Adapter, CyberPiAdapter, MBot2Adapter } from './adapters'
import { v, type Store } from './auth'

const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const key = () => randomBytes(32).toString('hex')
const byId = z.object({ id: z.uuid() })
const invitation = z.object({ model: deviceModel }).strict()
const registrationLimit = { max: 12, timeWindow: '1 minute' }
const api = v + '/devices'
const gateway = v + '/gateway'
const frameLimit = 320 * 1024
const credential = (req: FastifyRequest) =>
  req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
const headers = z.object({
  'x-robos-stream': z.uuid(),
  'x-robos-sequence': z
    .string()
    .regex(/^[1-9]\d{0,14}$/)
    .transform(Number),
  'x-robos-time': z
    .string()
    .regex(/^\d{13}$/)
    .transform(Number),
})
type Connection = { nonce: string; digest: string; device: CyberPiAdapter }
type Options = {
  store: Store
  root: string
  retention: number
  origin?: string
  log: (event: string, level?: Level, detail?: string) => void
}

export function deviceGateway(app: FastifyInstance, { store, root, retention, origin, log }: Options) {
  const group = new MBot2Adapter()
  const db = store.devices
  const sessions = new Map<string, Connection>()
  const archive = join(root, benchId)
  const limit = z.coerce
    .number()
    .int()
    .min(10)
    .max(10000000)
    .parse(process.env.ROBOS_BENCH_QUOTA_MB || 1024)
  const recorder = new Recorder(archive, limit * 1024 ** 2, (code) =>
    log(code, code === 'recordEnd' ? 'info' : 'warning', benchId),
  )
  recorder.cleanup(retention)
  const sweep = setInterval(() => {
    recorder.cleanup(retention)
    void db.expire().catch((e) => app.log.error(e))
  }, 3600000)
  app.addHook('preClose', async () => {
    clearInterval(sweep)
    await recorder.stop()
  })
  async function list(): Promise<Inventory> {
    const now = Date.now()
    const devices = (await db.list(benchId))
      .filter(
        (r): r is typeof r & { model: DeviceModel } =>
          r.model !== robotModel && (!r.expires || r.expires > now),
      )
      .map((r) => {
        const device = group[r.slot]
        const status =
          device?.id === r.id
            ? device.status(now)
            : { online: false, lastSeen: null, readings: {}, frame: null }
        return { ...r, ...status }
      })
    return {
      devices,
      serverTime: now,
      robotId: benchId,
      recording: recorder.started,
      canRecord: recorder.available,
    }
  }
  // Only a real CyberPi qualifies. It stays attached after its stream stops, so the
  // main views show it offline until it reconnects or is unpaired.
  function hardware(now = Date.now()): Hardware | null {
    const device = group.controller
    if (!device || device.model !== 'cyberpi') return null
    const { online, lastSeen, readings } = device.status(now)
    return { source: 'cyberpi', online, lastSeen, readings, capabilities: device.capabilities }
  }
  function detach(id: string) {
    for (const [nonce, connection] of sessions) if (connection.device.id === id) sessions.delete(nonce)
    if (group.camera?.id === id) void recorder.stop(true)
    group.detach(id)
  }
  // Serialize enrollment, revocation and new connections. No JPEG encoding holds this queue.
  let writes = Promise.resolve()
  function exclusive<T>(fn: () => Promise<T>) {
    const result = writes.then(fn)
    writes = result.then(
      () => {},
      () => {},
    )
    return result
  }
  app.register(async (admin) => {
    admin.addHook('onRequest', async (req, res) => {
      if (req.account.role !== 'admin') return res.code(403).send({ error: 'denied' })
    })
    admin.get(api + '/registry', list)
    admin.post(
      api + '/invitations',
      {
        schema: { body: z.toJSONSchema(invitation, { target: 'draft-7' }) },
        config: { rateLimit: registrationLimit },
      },
      async (req, res) => {
        const { model } = invitation.parse(req.body)
        return exclusive(async () => {
          await db.expire()
          const slot = deviceSlot(model),
            token = key(),
            expires = Date.now() + expiryMs,
            id = randomUUID()
          const row = await db.invite({
            id,
            robot: benchId,
            slot,
            model,
            expires,
            invitation: digest(token),
          })
          if (!row) return res.code(409).send({ error: 'slotBusy' })
          log('pairIssued', 'info', req.account.name + ' · ' + model)
          return res.code(201).send({ id, token, expires })
        })
      },
    )
    admin.delete(api + '/registry/:id', async (req, res) => {
      const { id } = byId.parse(req.params)
      return exclusive(async () => {
        const removed = await db.remove(id, benchId)
        if (!removed) return res.code(404).send({ error: 'missingDevice' })
        detach(id)
        log(
          removed.pairedAt ? 'deviceRevoked' : 'inviteCancelled',
          'info',
          req.account.name + ' · ' + removed.model,
        )
        return { ok: true }
      })
    })
    admin.get(api + '/registry/:id/frame', async (req, res) => {
      const { id } = byId.parse(req.params)
      const cam = group.camera
      const frame = cam?.id === id && cam.read()
      if (!frame) return res.code(503).send({ error: 'camOffline' })
      return res.type('image/jpeg').send(frame)
    })
    admin.get(api + '/storage', () => recorder.usage())
    mediaRoutes(admin, api + '/recordings', recorder, /^(testCamera|cams3)-\d{13}\.mp4$/, (user) =>
      log('deleted', 'info', user + ' · ' + benchId),
    )
    admin.post(api + '/recordings', async (req, res) => {
      const input = z
        .discriminatedUnion('start', [
          z.object({ start: z.literal(false) }).strict(),
          z
            .object({ start: z.literal(true), id: z.uuid(), profile: recordingProfile.optional() })
            .strict(),
        ])
        .parse(req.body)
      if (input.start) {
        const cam = group.camera
        if (!cam || cam.id !== input.id || !cam.read())
          return res.code(409).send({ error: 'camOffline' })
        const started = recorder.start(
          async () => {
            const frame = group.camera === cam && cam.read()
            if (!frame) throw Error('Camera interrupted')
            return frame
          },
          4,
          { source: cam.model === 'testCamera' ? 'testCamera' : 'cams3', profile: input.profile },
        )
        if (!started) return res.code(409).send({ error: 'recorderError' })
        log('recordStart', 'ok', benchId + ' · ' + cam.model)
      } else await recorder.stop()
      return { ok: true }
    })
  })
  // These four endpoints exclusively authenticate device tokens, never browser sessions.
  app.register(async (deviceApp) => {
    deviceApp.addContentTypeParser(
      'image/jpeg',
      { parseAs: 'buffer', bodyLimit: frameLimit },
      (_req, body, done) => done(null, body),
    )
    deviceApp.addHook('onRequest', async (req, res) => {
      if (!credential(req) || req.headers.origin || req.headers.cookie)
        return res.code(401).send({ error: 'denied' })
      if (!origin?.startsWith('https://') && !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip))
        return res.code(403).send({ error: 'tlsRequired' })
    })
    const config = { deviceIngress: true, rateLimit: registrationLimit }
    deviceApp.post(gateway + '/register', { config }, async (req, res) => {
      const info = registration.parse(req.body)
      return exclusive(async () => {
        const token = key()
        const row = await db.enroll(digest(credential(req)!), digest(token), info)
        if (!row) return res.code(401).send({ error: 'invalidTicket' })
        log('devicePaired', 'ok', row.model)
        return res.code(201).send({ id: row.id, token, robotId: row.robot })
      })
    })
    deviceApp.post(gateway + '/connect', { config }, async (req, res) => {
      const input = z
        .object({ protocolVersion: z.literal(1) })
        .strict()
        .parse(req.body)
      return exclusive(async () => {
        const hash = digest(credential(req)!)
        const row = await db.identify(hash, benchId)
        if (!row || row.model === robotModel) return res.code(401).send({ error: 'denied' })
        detach(row.id)
        const Adapter = row.slot === 'camera' ? CamS3Adapter : CyberPiAdapter
        const device = new Adapter(row.id, row.model, row.capabilities)
        group.attach(device)
        const nonce = randomUUID()
        sessions.set(nonce, { nonce, digest: hash, device })
        return { ...input, stream: nonce, time: Date.now() }
      })
    })
    for (const path of ['frame', 'telemetry'] as const) {
      deviceApp.post(
        gateway + '/' + path,
        { config: { deviceIngress: true }, bodyLimit: path === 'frame' ? frameLimit : 1024 },
        async (req, res) => {
          const h = headers.parse(req.headers)
          const conn = sessions.get(h['x-robos-stream'])
          if (!conn || conn.digest !== digest(credential(req)!))
            return res.code(401).send({ error: 'denied' })
          const sequence = h['x-robos-sequence'],
            time = h['x-robos-time'],
            now = Date.now()
          const d = conn.device
          if (sequence <= d.sequence || now - time > 2500 || time > now + 1000)
            return res.code(409).send({ error: 'expired' })
          d.sequence = sequence
          if (path === 'frame') {
            if (!(d instanceof CamS3Adapter) || !d.capabilities.includes('jpeg'))
              return res.code(403).send({ error: 'denied' })
            if (
              !Buffer.isBuffer(req.body) ||
              !(await d.receive(req.body, sequence, Math.min(now, time)))
            )
              return res.code(422).send({ error: 'invalidFrame' })
            if (!sessions.has(conn.nonce)) return res.code(401).send({ error: 'denied' })
          } else if (!d.report(measurements.parse(req.body), Math.min(now, time), now))
            return res.code(422).send({ error: 'unsupportedReading' })
          return { sequence, receivedAt: now }
        },
      )
    }
  })
  return { recorder, hardware }
}
