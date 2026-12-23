import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import {
  type LineLight,
  type Screen,
  lineLights,
  linkStates,
  measurements,
  soundFrom,
  updatableFrom,
  type RobotSound,
  type RobotUpdate,
  type Impact,
  type LinkState,
  type Level,
  type Measurements,
  type Registration,
} from '@robos/protocol'

// Line protocol between the server and the CyberPi drive program, see docs/robot-link.md.
// The robot always dials out. Both sides prove the shared key with fresh nonces when the
// connection opens. Later frames carry a sequence number but no MAC: on the CyberPi one
// HMAC-SHA256 took a large part of each loop turn, so the robot could not keep up with
// signing and checking every frame. The session is bound to the authenticated TCP
// connection, which must stay on a trusted LAN.
export const linkVersion = '2'
const hmac = (key: Buffer, text: string) => createHmac('sha256', key).update(text).digest()
export const proof = (key: Buffer, label: string, sn: string, dn: string) =>
  hmac(key, label + '|' + sn + '|' + dn).toString('hex')
export const deriveKey = (invitation: Buffer, sn: string, dn: string) =>
  hmac(invitation, 'key|' + sn + '|' + dn)
function same(a: string, b: string) {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

const nonce = /^[0-9a-f]{32}$/
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const firmware = /^[A-Za-z0-9_.+-]{1,48}$/
const sequence = /^[1-9][0-9]{0,12}$/
const decimal = /^-?\d{1,12}(\.\d{1,8})?(e[+-]?\d{1,2})?$/
// Wire order shared with sensors.py and robot.py. A dash marks a missing reading.
const fields: [keyof Measurements, number | [number, number][]][] = [
  ['light', [[0, 100]]],
  ['loudness', [[0, 100]]],
  ['battery', [[1, 100]]],
  ['distance', [[5, 300]]],
  ['line', 4],
  [
    'orientation',
    [
      [-90, 90],
      [-180, 180],
      [-180, 180],
    ],
  ],
  ['acceleration', Array(3).fill([-200, 200])],
  ['gyro', Array(3).fill([-500, 500])],
  ['inputs', 7],
  ['encoderAngles', Array(2).fill([-2147483647, 2147483647])],
  ['encoderSpeeds', Array(2).fill([-500, 500])],
]
export const sensorKeys = fields.map(([name]) => name)

export function readings(values: string[]): Measurements {
  const out: Record<string, unknown> = {}
  fields.forEach(([name, bounds], i) => {
    const value = values[i] ?? '-'
    if (typeof bounds === 'number') {
      if (value.length === bounds && /^[01]+$/.test(value)) out[name] = [...value].map((c) => c === '1')
      return
    }
    const parts = value.split(',')
    if (parts.length !== bounds.length || !parts.every((p) => decimal.test(p))) return
    const nums = parts.map(Number)
    if (!nums.every((n, j) => n >= bounds[j][0] && n <= bounds[j][1])) return
    out[name] =
      name === 'distance' && nums[0] === 300 ? 'outOfRange' : nums.length === 1 ? nums[0] : nums
  })
  return measurements.parse(out)
}

export type LinkSample = {
  time: number
  readings: Measurements
  motors: [number, number]
  state: LinkState
}
// An obstacle stop or a knock the robot reported: its wheel power and shake strength at the
// time, both in percent.
export type LinkHit = { kind: Impact['kind']; power: number; shake: number }
const percent = /^(100|[1-9]?[0-9])$/
// A program update goes in parts of 576 bytes, 768 base64 characters, well inside the
// robot's 1 KB line buffer. The robot acknowledges each; a few go ahead of the answers.
const partBytes = 576
const partsAhead = 4
// Without an answer from the robot for this long, an update is given up.
const updateMs = 15000
const updateReasons = ['denied', 'version', 'size', 'digest', 'part', 'offset', 'storage']
// The program uploaded with mBlock names in its first note why an installed version gave
// way: it kept restarting the CyberPi, did not reach the server, or failed to start.
export function gaveWay(info: string | null, version: number) {
  const found = /\blast=app(\d+)-(crashed|offline|error)\b/.exec(info ?? '')
  return found && Number(found[1]) === version ? found[2]! : null
}

export class RobotSession {
  private outbound = 0
  private inbound = 0
  private pings = new Map<number, number>()
  readonly opened = Date.now()
  lastSeen = this.opened
  lastSent = 0
  lastPing = 0
  latest: LinkSample | null = null
  // The median of the last five round trips, which swing with the robot's loop.
  rtt: number | null = null
  private trips: number[] = []
  reports = 0
  // The robot's own timing note, for example its longest loop turn.
  info: string | null = null
  // Why the session ended. The robot closing the connection is the default.
  reason = 'closed'
  closed = false
  // Hits not yet taken by the drive adapter, newest last.
  hits: LinkHit[] = []
  private shown = ''
  // The robot's local IP address, without the IPv6 prefix of an IPv4 peer.
  readonly address: string | null
  // A newer robot program on its way, see install(), and who hears of its result.
  update: RobotUpdate | null = null
  onUpdate: ((update: RobotUpdate) => void) | null = null
  private upload: { source: Buffer; sent: number; written: number; heard: number } | null = null
  constructor(
    readonly id: string,
    readonly firmware: string,
    readonly capabilities: Registration['capabilities'],
    private socket: Socket,
    // The MAC of a text with the link key and this session's nonces.
    private sign: (text: string) => string = () => '',
  ) {
    this.address = socket.remoteAddress?.replace(/^::ffff:/, '') ?? null
  }
  private frame(body: string) {
    if (this.closed || this.socket.destroyed) return false
    this.lastSent = Date.now()
    this.socket.write(body + '\n')
    return true
  }
  // Whether the last motion frame was a stop. Each frame costs the robot a read, so a
  // stop is sent once until the next drive.
  private stopped = false
  // Left and right are signed motor power percentages, forward positive.
  drive(left: number, right: number, ttl: number) {
    // The robot keeps its wheels still while it receives a program.
    if (this.upload) return false
    this.stopped = false
    return this.frame(['D', ++this.outbound, left, right, ttl].join('|'))
  }
  stop() {
    if (this.stopped) return !this.closed && !this.socket.destroyed
    this.stopped = true
    return this.frame('S|' + ++this.outbound)
  }
  // The robot program's version, from a firmware string such as robot15-44.01.011.
  get program() {
    return Number(/^robot(\d+)-/.exec(this.firmware)?.[1] ?? 0)
  }
  // The eyes' brightness in percent, from version 16 the colour of the CyberPi's LEDs and
  // from version 24 the fill light under the robot. Each frame costs the robot a call per
  // light, so only a change is sent. Programs close the link on a frame they do not know.
  // Versions 15 to 18 took a fill light too, but none of their calls lit it, because the
  // sensor's cable had come loose; they and versions 19 to 23 get it as off or not at all.
  // Earlier programs get no light frames.
  lights(eyes: number, color: string, fill: LineLight = 'off') {
    const level = Math.round(Math.min(100, Math.max(0, eyes)))
    const rgb = /^#[0-9a-f]{6}$/i.test(color) ? color.slice(1).toLowerCase() : '000000'
    const line = lineLights.includes(fill) ? fill : 'off'
    const parts =
      this.program >= 24
        ? [level, rgb, line]
        : this.program >= 19
          ? [level, rgb]
          : this.program >= 16
            ? [level, 'off', rgb]
            : [level, 'off']
    const body = parts.join('|')
    if (this.program < 15 || body === this.shown) return false
    this.shown = body
    return this.frame('L|' + ++this.outbound + '|' + body)
  }
  private drawn = ''
  private drawnAt = 0
  // The screen's mode and lines, from version 17. A redraw holds the robot up for up to
  // seconds, so only a change is sent, and a change of the status lines at most once a minute.
  screen(mode: Screen, lines: string[], now = Date.now()) {
    const body = mode + '|' + lines.join('~')
    if (this.program < 17 || body === this.drawn) return false
    if (mode === 'status' && this.drawn.startsWith('status|') && now - this.drawnAt < 60000) return false
    if (lines.length > 8 || !lines.every((line) => /^[\x20-\x7b\x7d]{0,24}$/.test(line))) return false
    this.drawn = body
    this.drawnAt = now
    return this.frame('W|' + ++this.outbound + '|' + body)
  }
  // A preset sound or a short tone at a volume of 1 to 100 %, from version 23. The robot
  // plays it once its wheels stand still.
  play(sound: RobotSound, volume: number) {
    const level = Math.round(volume)
    if (this.program < soundFrom || !(level >= 1 && level <= 100)) return false
    const [kind, value] = 'tone' in sound ? ['tone', Math.round(sound.tone)] : ['sound', sound.sound]
    return this.frame(['A', ++this.outbound, kind, value, level].join('|'))
  }
  // The robot answers a ping with an immediate report, which gives the round trip.
  ping() {
    const seq = ++this.outbound
    this.lastPing = Date.now()
    this.pings.set(seq, this.lastPing)
    if (this.pings.size > 8) this.pings.delete(this.pings.keys().next().value!)
    return this.frame('P|' + seq)
  }
  // Sends a newer version of the robot program, which the robot checks against the link key
  // and this session's nonces, writes beside the running one and starts after a restart.
  // Returns why it cannot, or null.
  install(version: number, source: Buffer, now = Date.now()) {
    if (this.program < updatableFrom) return 'programUnsupported'
    if (version <= this.program) return 'programCurrent'
    if (this.upload) return 'updateBusy'
    const digest = createHash('sha256').update(source).digest('hex')
    const mac = this.sign(['update', version, source.length, digest].join('|'))
    this.stop()
    if (!this.frame(['U', ++this.outbound, version, source.length, digest, mac].join('|')))
      return 'robotOffline'
    this.upload = { source, sent: 0, written: 0, heard: now }
    this.update = { version, progress: 0, state: 'sending', reason: null, time: now }
    return null
  }
  private pump() {
    const upload = this.upload
    while (
      upload &&
      upload.sent < upload.source.length &&
      upload.sent - upload.written < partsAhead * partBytes
    ) {
      const part = upload.source.subarray(upload.sent, upload.sent + partBytes)
      this.frame(['F', ++this.outbound, upload.sent, part.toString('base64')].join('|'))
      upload.sent += part.length
    }
  }
  // The robot's answer to the update: ready, got <bytes written>, done <version> or
  // failed <reason>.
  private progress(state: string, detail: string, now: number) {
    const upload = this.upload,
      update = this.update
    if (!upload || !update) return false
    const size = upload.source.length,
      bytes = /^\d{1,6}$/.test(detail) ? Number(detail) : -1
    if (state === 'ready' && bytes === 0 && upload.sent === 0) this.pump()
    else if (state === 'got' && bytes > upload.written && bytes <= upload.sent && bytes < size) {
      upload.written = bytes
      this.pump()
    } else if (state === 'done' && detail === String(update.version) && upload.sent === size) {
      upload.written = size
      this.finish('restarting', null)
    } else if (state === 'failed' && updateReasons.includes(detail)) this.finish('failed', detail)
    else return false
    upload.heard = now
    update.progress = upload.written / size
    update.time = now
    return true
  }
  private finish(state: RobotUpdate['state'], reason: string | null) {
    if (!this.update) return
    this.upload = null
    this.update.state = state
    this.update.reason = reason
    this.update.time = Date.now()
    this.onUpdate?.(this.update)
  }
  // An update the robot stopped answering is given up, and so is the session.
  stalled(now: number) {
    if (!this.upload || now - this.upload.heard <= updateMs) return false
    this.finish('failed', 'stalled')
    this.close('update stalled')
    return true
  }
  private reject(why: string) {
    this.reason = 'rejected ' + why
    return false
  }
  receive(line: string) {
    const parts = line.split('|')
    if (!sequence.test(parts[1] ?? '') || Number(parts[1]) <= this.inbound)
      return this.reject('sequence')
    const seq = Number(parts[1])
    if (parts[0] === 'U' && parts.length === 4) {
      if (!this.progress(parts[2], parts[3], Date.now())) return this.reject('update')
      this.inbound = seq
      this.lastSeen = Date.now()
      return true
    }
    if (parts[0] === 'I' && parts.length === 3 && /^[A-Za-z0-9 =:,._%-]{1,96}$/.test(parts[2])) {
      this.inbound = seq
      this.lastSeen = Date.now()
      this.info = parts[2]
      return true
    }
    if (
      parts[0] === 'H' &&
      parts.length === 5 &&
      (parts[2] === 'obstacle' || parts[2] === 'bump') &&
      percent.test(parts[3]) &&
      percent.test(parts[4])
    ) {
      this.inbound = seq
      this.lastSeen = Date.now()
      const hit: LinkHit = { kind: parts[2], power: Number(parts[3]), shake: Number(parts[4]) }
      this.hits = [...this.hits, hit].slice(-8)
      return true
    }
    if (parts[0] !== 'T' || parts.length !== 2 + fields.length + 3) return this.reject('frame')
    const motors = parts[2 + fields.length].split(',').map(Number)
    const state = parts[3 + fields.length] as LinkState
    const ack = parts[4 + fields.length]
    if (
      motors.length !== 2 ||
      !motors.every((m) => Number.isInteger(m) && Math.abs(m) <= 100) ||
      !linkStates.includes(state) ||
      !/^\d{1,13}$/.test(ack)
    )
      return this.reject('report')
    let values: Measurements
    try {
      values = readings(parts.slice(2, 2 + fields.length))
    } catch {
      return this.reject('readings')
    }
    this.inbound = seq
    this.reports++
    const now = Date.now()
    const sentAt = this.pings.get(Number(ack))
    if (sentAt) {
      this.trips = [...this.trips, now - sentAt].slice(-5)
      this.rtt = [...this.trips].sort((a, b) => a - b)[this.trips.length >> 1]
      this.pings.delete(Number(ack))
    }
    this.lastSeen = now
    // A ping right after a report also acknowledges it. The robot's TCP stack holds a small
    // frame until its previous one is acknowledged, so a ping at another moment would also
    // measure how long the server's system delays that acknowledgement, which commands,
    // flowing the other way, never wait for.
    if (now - this.lastPing >= 1000) this.ping()
    const allowed = Object.fromEntries(
      Object.entries(values).filter(([k]) => this.capabilities.includes(k as keyof Measurements)),
    )
    this.latest = { time: now, readings: allowed, motors: motors as [number, number], state }
    return true
  }
  close(reason?: string) {
    if (reason && !this.closed) this.reason = reason
    this.closed = true
    this.socket.destroy()
  }
  // The connection is gone. An update still on its way failed.
  ended() {
    this.closed = true
    if (this.upload) this.finish('failed', 'disconnected')
  }
  // One line for the event log and the panel.
  summary() {
    const seconds = ((Date.now() - this.opened) / 1000).toFixed(1)
    return this.reason + ' · ' + this.reports + ' reports · ' + seconds + ' s'
  }
}

export type RobotStore = {
  robotInvitation(id: string, group: string): Promise<{ invitation: string | null } | undefined>
  enrollRobot(
    id: string,
    group: string,
    invitation: string,
    link: string,
    info: Pick<Registration, 'firmware' | 'capabilities'>,
  ): Promise<{ id: string } | undefined>
  robotKey(id: string, group: string): Promise<{ link: string | null } | undefined>
  connected(id: string, firmware: string, capabilities: Registration['capabilities']): Promise<void>
}
type Options = {
  host: string
  port: number
  group: string
  store: RobotStore
  log: (event: string, level?: Level, detail?: string) => void
  // Called when a session starts or ends. An ended session carries its reason.
  change: (ended?: RobotSession) => void
}

const handshakeMs = 5000
// The robot reports every 200 ms. The first report may take longer while it settles.
const silenceMs = 3000
const firstReportMs = 5000
const maxLine = 512
const maxPending = 4

export async function robotLink({ host, port, group, store, log, change }: Options) {
  let current: RobotSession | null = null
  let pending = 0
  function replace(session: RobotSession | null, ended?: RobotSession) {
    if (current && current !== session) current.close('replaced')
    current = session
    change(ended)
  }
  function accept(socket: Socket) {
    if (pending >= maxPending) {
      socket.destroy()
      return
    }
    pending++
    let session: RobotSession | null = null
    let step: 'hello' | 'proof' | 'busy' = 'hello'
    let finish: ((mac: string) => Promise<void>) | null = null
    let buffer = ''
    const timer = setTimeout(() => socket.destroy(), handshakeMs)
    socket.setNoDelay(true)
    socket.setEncoding('latin1')
    const refuse = (reason: string) => {
      if (!socket.destroyed) socket.end('NO|' + reason + '\n')
      setTimeout(() => socket.destroy(), 200)
    }
    socket.on('close', () => {
      clearTimeout(timer)
      if (!session) pending--
      else session.ended()
      if (session && current === session) {
        replace(null, session)
        log('robotDisconnected', 'warning', session.summary())
      }
    })
    socket.on('error', (err: NodeJS.ErrnoException) => {
      if (session && !session.closed) session.reason = 'error ' + (err.code || 'socket')
      socket.destroy()
    })
    async function handshake(line: string) {
      const parts = line.split('|')
      if (step === 'proof' && parts[0] === 'PROOF' && parts.length === 2 && finish) {
        step = 'busy'
        await finish(parts[1])
        return
      }
      if (step !== 'hello' || parts.length !== 6) return refuse('invalid')
      // A robot program from before this link version is told so, rather than paired.
      if (parts[1] !== linkVersion) return refuse('version')
      const [kind, , id, dn, fw, caps] = parts
      const capabilities = caps.split(',') as Registration['capabilities']
      if (
        !['ENROLL', 'HELLO'].includes(kind) ||
        !uuid.test(id) ||
        !nonce.test(dn) ||
        !firmware.test(fw) ||
        !capabilities.length ||
        new Set(capabilities).size !== capabilities.length ||
        !capabilities.every((c) => sensorKeys.includes(c as keyof Measurements))
      )
        return refuse('invalid')
      step = 'busy'
      const sn = randomBytes(16).toString('hex')
      let key: Buffer
      if (kind === 'ENROLL') {
        const row = await store.robotInvitation(id, group)
        if (!row?.invitation) return refuse('denied')
        const invitation = Buffer.from(row.invitation, 'hex')
        finish = async (mac) => {
          if (!same(mac, proof(invitation, 'enroll', sn, dn))) return refuse('denied')
          key = deriveKey(invitation, sn, dn)
          const enrolled = await store.enrollRobot(id, group, row.invitation!, key.toString('hex'), {
            firmware: fw,
            capabilities,
          })
          if (!enrolled) return refuse('denied')
          log('robotPaired', 'ok', fw)
          open(id, fw, capabilities, key, sn, dn)
        }
      } else {
        const row = await store.robotKey(id, group)
        if (!row?.link) return refuse('denied')
        key = Buffer.from(row.link, 'hex')
        finish = async (mac) => {
          if (!same(mac, proof(key, 'auth', sn, dn))) return refuse('denied')
          await store.connected(id, fw, capabilities)
          open(id, fw, capabilities, key, sn, dn)
        }
      }
      step = 'proof'
      socket.write('CHAL|' + sn + '\n')
    }
    function open(
      id: string,
      fw: string,
      capabilities: Registration['capabilities'],
      key: Buffer,
      sn: string,
      dn: string,
    ) {
      if (socket.destroyed) return
      clearTimeout(timer)
      pending--
      socket.write('OK|' + id + '|' + proof(key, 'ready', sn, dn) + '\n')
      session = new RobotSession(id, fw, capabilities, socket, (text) => proof(key, text, sn, dn))
      replace(session)
      log('robotOnline', 'ok', fw)
    }
    socket.on('data', (chunk: string) => {
      buffer += chunk
      if (buffer.length > maxLine * 4) return socket.destroy()
      let index
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).replace(/\r$/, '')
        buffer = buffer.slice(index + 1)
        if (line.length > maxLine || !/^[\x20-\x7e]*$/.test(line)) return socket.destroy()
        if (session) {
          if (!session.receive(line)) {
            log('robotRejected', 'warning', session.reason)
            return session.close()
          }
        } else if (step !== 'busy')
          handshake(line).catch(() => {
            socket.destroy()
          })
        else return socket.destroy()
      }
    })
  }
  const server: Server = createServer(accept)
  server.maxConnections = maxPending + 2
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => resolve())
  })
  const sweep = setInterval(() => {
    const now = Date.now()
    const quiet = current && now - current.lastSeen
    if (current && quiet! > (current.reports ? silenceMs : firstReportMs))
      current.close('silent ' + quiet + ' ms')
    else if (current?.stalled(now)) return
    // Pings follow the reports; these keep the robot hearing from the server when they stop.
    else if (current && (now - current.lastSent >= 1000 || now - current.lastPing >= 2000))
      current.ping()
  }, 250)
  return {
    get port() {
      return (server.address() as AddressInfo).port
    },
    get session() {
      return current
    },
    drop(id?: string) {
      if (current && (!id || current.id === id)) current.close('unpaired')
    },
    async close() {
      clearInterval(sweep)
      current?.close('shutdown')
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
export type RobotLink = Awaited<ReturnType<typeof robotLink>>
