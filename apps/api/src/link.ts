import { Battery, chargeOfStep, charges } from './battery'
import type { LinkCamera } from './camera'
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import {
  createHash,
  createHmac,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto'
import {
  type LineLight,
  type Screen,
  lineLights,
  linkStates,
  measurements,
  soundFrom,
  hasVoice,
  canRest,
  voiceBlock,
  cameraModel,
  type RobotSound,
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
const digest = /^[0-9a-f]{64}$/
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
// Pairing over the network. Both sides make a fresh X25519 key. The robot first commits to its
// own, so a device in between cannot search for keys that show the same code on both sides.
export const joinCode = (robot: string, server: string) =>
  String(parseInt(sha('code|' + robot + '|' + server).slice(0, 8), 16) % 1000000).padStart(6, '0')
export const joinCommit = (robot: string) => sha('robos-join|' + robot)
export function joinKeys() {
  const { publicKey, privateKey } = generateKeyPairSync('x25519')
  const own = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('hex')
  return {
    own,
    // Throws for a key that would give a known secret.
    secret(other: string) {
      const x = Buffer.from(other, 'hex').toString('base64url')
      const key = createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x }, format: 'jwk' })
      return diffieHellman({ privateKey, publicKey: key })
    },
  }
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const firmware = /^[A-Za-z0-9_.+-]{1,48}$/
const cameraFirmware = /^cams3-[A-Za-z0-9_.+-]{1,40}$/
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
// In standby the robot reports every ten seconds and hears from the server about as often.
const restPingMs = 9000
const restSilenceMs = 25000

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
  readonly battery = new Battery()
  private shown = ''
  // The robot's local IP address, without the IPv6 prefix of an IPv4 peer.
  readonly address: string | null
  constructor(
    readonly id: string,
    readonly firmware: string,
    readonly capabilities: Registration['capabilities'],
    private socket: Socket,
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
  private voiced = '0|0|0'
  // Whether the robot opens its sound connection, to send its microphone, to play a voice at
  // this volume or both. Only the switch travels here, the sound itself never does.
  voice(listen: boolean, talk: boolean, volume: number) {
    const body = [Number(listen), Number(talk), talk ? Math.round(volume) : 0].join('|')
    if (!hasVoice(this.firmware) || body === this.voiced) return false
    this.voiced = body
    return this.frame('M|' + ++this.outbound + '|' + body)
  }
  // Standby, for firmware that can switch its sensors, microphone and screen off. It then reports
  // every ten seconds, so its silence and the age of its last report mean less.
  resting = false
  private woke = 0
  private told = false
  rest(on: boolean) {
    if (!canRest(this.firmware) || (this.told && on === this.resting)) return false
    this.told = true
    if (this.resting) this.woke = Date.now()
    this.resting = on
    return this.frame('Z|' + ++this.outbound + '|' + Number(on))
  }
  // Whether something from this time is too old, by a limit for a robot that is awake.
  late(time: number, limit: number, now = Date.now()) {
    return now - Math.max(time, this.woke) > (this.resting ? restSilenceMs : limit)
  }
  // The robot answers a ping with an immediate report, which gives the round trip.
  ping() {
    const seq = ++this.outbound
    this.lastPing = Date.now()
    this.pings.set(seq, this.lastPing)
    if (this.pings.size > 8) this.pings.delete(this.pings.keys().next().value!)
    return this.frame('P|' + seq)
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
    if (parts[0] === 'B' && parts.length === 4 && /^(-|[0-3])$/.test(parts[3])) {
      const volts = parts[2] === '-' ? null : Number(parts[2])
      if (volts !== null && (!decimal.test(parts[2]) || volts < 2.5 || volts > 5))
        return this.reject('battery')
      this.inbound = seq
      this.lastSeen = Date.now()
      this.battery.read(volts, charges[Number(parts[3])] ?? null, this.lastSeen)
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
    if (now - this.lastPing >= (this.resting ? restPingMs : 1000)) this.ping()
    this.battery.motion(motors, now)
    if (this.battery.percent !== null) values.battery = this.battery.percent
    else if (values.battery !== undefined) values.battery = chargeOfStep(values.battery)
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
  // One line for the event log and the panel.
  summary() {
    const seconds = ((Date.now() - this.opened) / 1000).toFixed(1)
    return this.reason + ' · ' + this.reports + ' reports · ' + seconds + ' s'
  }
}

export type RobotStore = {
  robotInvitation(
    id: string,
    group: string,
    kind?: 'cams3',
  ): Promise<{ invitation: string | null } | undefined>
  enrollRobot(
    id: string,
    group: string,
    invitation: string,
    link: string,
    info: Pick<Registration, 'firmware' | 'capabilities'>,
    kind?: 'cams3',
  ): Promise<{ id: string } | undefined>
  robotKey(id: string, group: string, kind?: 'cams3'): Promise<{ link: string | null } | undefined>
  // Whether a robot may ask to pair: none is paired yet.
  robotFree(group: string): Promise<boolean>
  joinRobot(
    id: string,
    group: string,
    link: string,
    info: Pick<Registration, 'firmware' | 'capabilities'>,
  ): Promise<{ id: string } | undefined>
  connected(id: string, firmware: string, capabilities: Registration['capabilities']): Promise<void>
}
type Options = {
  host: string
  port: number
  group: string
  store: RobotStore
  log: (event: string, level?: Level, detail?: string) => void
  // A block of sound from the robot's microphone.
  heard: (block: Buffer) => void
  // Takes the pictures. The camera has its own connection and key.
  camera: LinkCamera
  // Called when the camera came or went.
  cameraChange: () => void
  // Called when a session starts or ends. An ended session carries its reason.
  change: (ended?: RobotSession) => void
}

const handshakeMs = 5000
// How long a robot's code stays valid.
const joinMs = 120_000
// The robot reports every 200 ms. The first report may take longer while it settles.
const silenceMs = 3000
const firstReportMs = 5000
const maxLine = 512
const maxPending = 4

export async function robotLink(options: Options) {
  const { host, port, group, store, log, heard, camera, cameraChange, change } = options
  let current: RobotSession | null = null
  // The robot's second connection, for sound. It belongs to the session that was online when
  // it opened and ends with it.
  let sound: { socket: Socket; session: RobotSession } | null = null
  // The robot whose code the panel shows. It pairs once the user has confirmed the code on both.
  type Join = {
    code: string
    firmware: string
    confirmed: boolean
    approved: boolean
    socket: Socket
    pair: () => Promise<void>
  }
  let joining: Join | null = null
  let pending = 0
  function replace(session: RobotSession | null, ended?: RobotSession) {
    if (current && current !== session) current.close('replaced')
    if (sound && sound.session !== session) sound.socket.destroy()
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
    // Takes the bytes of a connection that carries sound or pictures, once it is proved.
    let sink: ((chunk: string) => void) | null = null
    let step: 'hello' | 'proof' | 'open' | 'confirm' | 'busy' = 'hello'
    let finish: ((mac: string) => Promise<void>) | null = null
    let buffer = ''
    let timer = setTimeout(() => socket.destroy(), handshakeMs)
    let counted = true
    const admit = () => {
      clearTimeout(timer)
      if (counted) pending--
      counted = false
    }
    socket.setNoDelay(true)
    socket.setEncoding('latin1')
    const refuse = (reason: string) => {
      if (!socket.destroyed) socket.end('NO|' + reason + '\n')
      setTimeout(() => socket.destroy(), 200)
    }
    socket.on('close', () => {
      admit()
      if (sound?.socket === socket) sound = null
      if (joining?.socket === socket) joining = null
      if (camera.detach(socket)) {
        // In standby Rasta Cam v4 comes and goes every half minute, which is no news.
        if (!camera.resting) log('cameraDisconnected', 'warning')
        cameraChange()
      }
      if (!session) return
      session.closed = true
      if (current === session) {
        replace(null, session)
        log('robotDisconnected', 'warning', session.summary())
      }
    })
    socket.on('error', (err: NodeJS.ErrnoException) => {
      if (session && !session.closed) session.reason = 'error ' + (err.code || 'socket')
      socket.destroy()
    })
    const known = (fw: string, capabilities: string[]) =>
      firmware.test(fw) &&
      new Set(capabilities).size === capabilities.length &&
      capabilities.every((c) => sensorKeys.includes(c as keyof Measurements))
    async function handshake(line: string) {
      const parts = line.split('|')
      if (step === 'proof' && parts[0] === 'PROOF' && parts.length === 2 && finish) {
        step = 'busy'
        await finish(parts[1])
        return
      }
      if (step === 'open' || step === 'confirm') return finish!(line)
      if (step === 'hello' && parts[0] === 'VOICE') return voice(parts)
      if (step === 'hello' && parts[0] === 'JOIN') return join(parts)
      if (step === 'hello' && /^CAM(NEW)?$/.test(parts[0])) return film(parts)
      if (step !== 'hello' || parts.length !== 6) return refuse('invalid')
      // A robot program from before this link version is told so, rather than paired.
      if (parts[1] !== linkVersion) return refuse('version')
      const [kind, , id, dn, fw, caps] = parts
      const capabilities = caps.split(',') as Registration['capabilities']
      if (
        !['ENROLL', 'HELLO'].includes(kind) ||
        !uuid.test(id) ||
        !nonce.test(dn) ||
        !known(fw, capabilities)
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
    // A robot without a usable key asks to pair. Nothing is stored until its owner has compared
    // the code on the robot's screen with the panel's and confirmed it on both.
    async function join([, version, commit, fw, caps, ...rest]: string[]) {
      if (version !== linkVersion) return refuse('version')
      const capabilities = (caps ?? '').split(',') as Registration['capabilities']
      if (rest.length || !digest.test(commit ?? '') || !known(fw ?? '', capabilities))
        return refuse('invalid')
      step = 'busy'
      if (!(await store.robotFree(group))) return refuse('busy')
      const keys = joinKeys()
      finish = async (line) => {
        const [kind, robot, ...more] = line.split('|')
        if (kind !== 'OPEN' || more.length || !digest.test(robot ?? '') || joinCommit(robot) !== commit)
          return refuse('denied')
        let link: Buffer
        try {
          link = hmac(keys.secret(robot), 'join|' + robot + '|' + keys.own)
        } catch {
          return refuse('denied')
        }
        if (socket.destroyed) return
        admit()
        timer = setTimeout(() => refuse('timeout'), joinMs)
        const request: Join = {
          code: joinCode(robot, keys.own),
          firmware: fw,
          confirmed: false,
          approved: false,
          socket,
          async pair() {
            if (!request.confirmed || !request.approved || joining !== request) return
            joining = null
            const id = randomUUID()
            if (
              !(await store.joinRobot(id, group, link.toString('hex'), { firmware: fw, capabilities }))
            )
              return refuse('busy')
            log('robotPaired', 'ok', fw)
            change()
            socket.end('OK|' + id + '|' + hmac(link, 'joined|' + id).toString('hex') + '\n')
          },
        }
        joining?.socket.destroy()
        joining = request
        step = 'confirm'
        finish = async (line) => {
          const yes = 'YES|' + hmac(link, 'yes|' + robot + '|' + keys.own).toString('hex')
          if (!same(line, yes)) return refuse('denied')
          request.confirmed = true
          await request.pair()
        }
      }
      step = 'open'
      socket.write('KEY|' + keys.own + '\n')
    }
    // The sound connection of the robot that is online now, proved with the same key.
    async function voice([, version, id, dn, ...rest]: string[]) {
      const owner = current
      if (rest.length || version !== linkVersion || !uuid.test(id ?? '') || !nonce.test(dn ?? ''))
        return refuse('invalid')
      step = 'busy'
      const row = owner?.id === id ? await store.robotKey(id, group) : undefined
      if (!owner || !row?.link) return refuse('denied')
      const key = Buffer.from(row.link, 'hex')
      const sn = randomBytes(16).toString('hex')
      finish = async (mac) => {
        if (!same(mac, proof(key, 'voice', sn, dn)) || current !== owner || owner.closed)
          return refuse('denied')
        if (socket.destroyed) return
        admit()
        sink = listen
        sound?.socket.destroy()
        sound = { socket, session: owner }
        socket.write('OK|' + id + '|' + proof(key, 'voice-ready', sn, dn) + '\n')
        listen(buffer)
        buffer = ''
      }
      step = 'proof'
      socket.write('CHAL|' + sn + '\n')
    }
    // The camera's connection: with an invitation the first time, with its own key afterwards.
    async function film([kind, version, id, dn, fw, ...rest]: string[]) {
      if (rest.length || version !== linkVersion) return refuse('version')
      if (!uuid.test(id ?? '') || !nonce.test(dn ?? '') || !cameraFirmware.test(fw ?? ''))
        return refuse('invalid')
      step = 'busy'
      const fresh = kind === 'CAMNEW'
      const row = fresh
        ? (await store.robotInvitation(id, group, cameraModel))?.invitation
        : (await store.robotKey(id, group, cameraModel))?.link
      if (!row) return refuse('denied')
      const secret = Buffer.from(row, 'hex')
      const sn = randomBytes(16).toString('hex')
      finish = async (mac) => {
        if (!same(mac, proof(secret, fresh ? 'cam-enroll' : 'cam-auth', sn, dn))) return refuse('denied')
        const info = { firmware: fw, capabilities: ['jpeg'] as Registration['capabilities'] }
        const key = fresh ? deriveKey(secret, sn, dn) : secret
        if (!fresh) await store.connected(id, fw, info.capabilities)
        else if (!(await store.enrollRobot(id, group, row, key.toString('hex'), info, cameraModel)))
          return refuse('denied')
        if (socket.destroyed) return
        admit()
        buffer = ''
        sink = (chunk) => {
          if (!camera.receive(Buffer.from(chunk, 'latin1'))) socket.destroy()
        }
        socket.write('OK|' + id + '|' + proof(key, 'cam-ready', sn, dn) + '\n')
        camera.attach(socket, fw)
        if (fresh) log('cameraPaired', 'ok', fw)
        if (!camera.resting) log('cameraOnline', 'ok', fw)
        cameraChange()
      }
      step = 'proof'
      socket.write('CHAL|' + sn + '\n')
    }
    let rest: Buffer = Buffer.alloc(0)
    function listen(chunk: string) {
      rest = Buffer.concat([rest, Buffer.from(chunk, 'latin1')])
      while (rest.length >= voiceBlock) {
        heard(rest.subarray(0, voiceBlock))
        rest = rest.subarray(voiceBlock)
      }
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
      admit()
      socket.write('OK|' + id + '|' + proof(key, 'ready', sn, dn) + '\n')
      session = new RobotSession(id, fw, capabilities, socket)
      replace(session)
      log('robotOnline', 'ok', fw)
    }
    socket.on('data', (chunk: string) => {
      if (sink) return sink(chunk)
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
  server.maxConnections = maxPending + 4
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => resolve())
  })
  const sweep = setInterval(() => {
    const now = Date.now()
    if (current?.late(current.lastSeen, current.reports ? silenceMs : firstReportMs, now))
      current.close('silent ' + (now - current.lastSeen) + ' ms')
    // Pings follow the reports; these keep the robot hearing from the server when they stop.
    else if (
      current &&
      (current.resting
        ? now - current.lastPing >= restPingMs + 2000
        : now - current.lastSent >= 1000 || now - current.lastPing >= 2000)
    )
      current.ping()
    camera.tick()
  }, 250)
  return {
    get port() {
      return (server.address() as AddressInfo).port
    },
    get session() {
      return current
    },
    get join() {
      if (!joining) return null
      const { code, firmware, confirmed } = joining
      return { code, firmware, confirmed }
    },
    // The administrator saw this code on the robot's screen. False if it is no longer valid.
    async approve(code: string) {
      if (joining?.code !== code) return false
      joining.approved = true
      await joining.pair()
      return true
    },
    // Plays a block on the robot. While the network is slow blocks are left out, so the voice
    // never falls more than about a fifth of a second behind here.
    speak(block: Buffer) {
      if (!sound || sound.socket.destroyed || sound.socket.writableLength > voiceBlock * 10) return false
      return sound.socket.write(block)
    },
    drop(id?: string) {
      if (current && (!id || current.id === id)) current.close('unpaired')
    },
    async close() {
      clearInterval(sweep)
      current?.close('shutdown')
      joining?.socket.destroy()
      camera.detach()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
export type RobotLink = Awaited<ReturnType<typeof robotLink>>
