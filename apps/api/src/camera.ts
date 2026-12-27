import type { Socket } from 'node:net'
import {
  cameraLights,
  cameraLook,
  canRest,
  cardPlan,
  cardStates,
  restSeconds,
  staysInRest,
  type CameraLight,
  type CameraLook,
  type CameraSize,
  type CameraStatus,
  type CardPlan,
  type CardState,
  type EffectivePower,
} from '@robos/protocol'
import type { CameraAdapter } from '@robos/shared'

// Packets from the camera: a letter, the length in three bytes, then the content.
// F is one JPEG, I a line of notes.
const maxPacket = 512 * 1024
// Without a picture for this long the camera counts as offline.
const freshMs = 4000
// Nobody asked for a picture this long: one a second is enough, or as many as the analysis takes.
// That leaves the Wi-Fi to driving.
const idleMs = 5000
const repeatMs = 1000
// In standby the camera speaks every five seconds, and its radio sleeps in between.
const restRepeatMs = 5000
const restSilenceMs = 20000

export type Frame = { id: number; jpeg: Buffer; time: number; width: number; height: number }

// The size of a JPEG from its frame header, or null for anything that is not a whole one.
export function jpegSize(image: Buffer) {
  if (image.length < 128 || image.readUInt16BE(0) !== 0xffd8) return null
  // Some drivers fill the end up with zeros.
  let end = image.length
  while (end > 2 && image[end - 1] === 0) end--
  if (image.readUInt16BE(end - 2) !== 0xffd9) return null
  for (let at = 2; at + 9 < end;) {
    if (image[at] !== 0xff) return null
    const marker = image[at + 1]
    if (marker === 0xff) {
      at++
      continue
    }
    if (marker >= 0xc0 && marker <= 0xc2) {
      const height = image.readUInt16BE(at + 5),
        width = image.readUInt16BE(at + 7)
      return width && height ? { width, height, end } : null
    }
    if (marker === 0xda) return null
    at += 2 + image.readUInt16BE(at + 2)
  }
  return null
}

// The sensor's clock divider, measured on the unit: 2 doubles the exposure of 1. The largest
// size is slower by itself, so it needs one step less.
export function clockDivider(size: CameraSize, light: CameraLight) {
  return Math.max(1, cameraLights.indexOf(light) + (size === 'fhd' ? 0 : 1))
}

// The camera of the main views. It dials the robot link's port, proves its own key there and
// sends pictures on that connection only, never on the robot's. A slow viewer or a slow network
// loses pictures instead of falling behind: only the newest one is kept.
export class LinkCamera implements CameraAdapter {
  private socket: Socket | null = null
  private latest: Frame | null = null
  private waiting = new Set<() => void>()
  private rest: Buffer[] = []
  private size = 0
  private heardAt = 0
  private wantedAt = 0
  private analysis = { at: 0, fps: 1 }
  private sentAt = 0
  private sent = ''
  private sequence = 0
  private arrivals: number[] = []
  private count = Date.now()
  private signal: number | null = null
  address: string | null = null
  firmware: string | null = null
  look: CameraLook = cameraLook.parse({})
  plan: CardPlan = cardPlan.parse({})
  private card: CameraStatus['card'] = null
  private cardState: CardState | null = null
  constructor(
    private power: () => EffectivePower,
    // The card's state changed. Reconnecting alone does not count.
    private cardChange: (state: CardState) => void = () => {},
  ) {}

  get connected() {
    return !!this.socket && !this.socket.destroyed
  }
  // In standby the camera takes no pictures. Rasta Cam v4 sleeps and only comes to ask, the others
  // stay connected.
  get resting() {
    return !!this.power().rest
  }
  get online() {
    return !this.resting && this.connected && !!this.latest && Date.now() - this.latest.time < freshMs
  }
  get taken() {
    return this.latest?.time
  }
  attach(socket: Socket, firmware: string) {
    this.socket?.destroy()
    this.socket = socket
    this.firmware = firmware
    this.address = socket.remoteAddress?.replace(/^::ffff:/, '') ?? null
    this.latest = null
    this.signal = null
    this.card = null
    this.rest = []
    this.size = this.sequence = this.sentAt = 0
    this.sent = ''
    this.arrivals = []
    this.heardAt = Date.now()
    this.sendPlan()
    this.tick()
  }
  // True if this was the camera's current connection.
  detach(socket?: Socket) {
    if (!this.socket || (socket && socket !== this.socket)) return false
    this.socket.destroy()
    this.socket = null
    this.latest = null
    this.wake()
    return true
  }
  private wake() {
    for (const done of [...this.waiting]) done()
  }
  // False for anything that is not a well-formed packet; the caller closes the connection.
  receive(chunk: Buffer) {
    this.rest.push(chunk)
    this.size += chunk.length
    for (;;) {
      if (this.size < 4) return true
      if (this.rest[0].length < 4) this.rest = [Buffer.concat(this.rest)]
      const length = this.rest[0].readUIntBE(1, 3)
      if (length < 1 || length > maxPacket) return false
      if (this.size < 4 + length) return true
      const all = this.rest.length > 1 ? Buffer.concat(this.rest) : this.rest[0]
      const after = all.subarray(4 + length)
      this.rest = after.length ? [after] : []
      this.size = after.length
      // A copy, so that a kept picture does not hold on to the whole received block.
      if (!this.packet(String.fromCharCode(all[0]), Buffer.from(all.subarray(4, 4 + length))))
        return false
    }
  }
  private packet(kind: string, body: Buffer) {
    const now = Date.now()
    this.heardAt = now
    if (kind === 'I') {
      const note = body.toString('latin1')
      const rssi = Number(/^rssi=(-\d{1,3})(?: |$)/.exec(note)?.[1])
      this.signal = rssi >= -127 && rssi < 0 ? rssi : null
      const card = / card=(\w+) total=(\d{1,9}) free=(\d{1,9}) files=(\d{1,8})$/.exec(note)
      const state = cardStates.find((name) => name === card?.[1])
      this.card =
        card && state
          ? { state, total: Number(card[2]), free: Number(card[3]), files: Number(card[4]) }
          : null
      if (state && state !== this.cardState) {
        this.cardState = state
        this.cardChange(state)
      }
      return true
    }
    if (kind !== 'F') return false
    const found = jpegSize(body)
    // A torn picture is left out; the next one follows at once.
    if (!found) return true
    const { width, height, end } = found
    this.latest = { id: ++this.count, jpeg: body.subarray(0, end), time: now, width, height }
    this.arrivals = [...this.arrivals.filter((t) => now - t < 3000), now]
    this.wake()
    return true
  }
  // Tells the camera what is wanted. Repeated every second, so it also notices a lost server.
  tick() {
    const { socket } = this
    if (!socket || socket.destroyed) return
    const now = Date.now()
    const stays = this.resting && staysInRest(this.firmware)
    // Starting the sensor after standby takes a moment, in which the camera says nothing.
    if (this.sent === 'Z' && !this.resting) this.heardAt = now
    if (now - this.heardAt > (stays ? restSilenceMs : freshMs * 2)) {
      socket.destroy()
      return
    }
    if (this.resting && canRest(this.firmware)) {
      if (this.sent === 'Z' && now - this.sentAt < (stays ? restRepeatMs : repeatMs)) return
      this.sentAt = now
      this.sent = 'Z'
      this.latest = null
      this.say('Z', restSeconds)
      return
    }
    const { fps } = this.power()
    const { size, flip, light } = this.look
    const { analysis } = this
    const least = now - analysis.at < idleMs ? Math.min(fps, Math.max(1, analysis.fps)) : 1
    const rate = now - this.wantedAt < idleMs ? fps : least
    const text = [size, Number(flip), clockDivider(size, light), rate].join('|')
    if (text === this.sent && now - this.sentAt < repeatMs) return
    this.sent = text
    this.sentAt = now
    this.say('C', text)
  }
  private say(...fields: (string | number)[]) {
    if (!this.connected) return false
    const [kind, ...rest] = fields
    this.socket!.write([kind, ++this.sequence, ...rest].join('|') + '\n')
    return true
  }
  // The camera keeps the plan and follows it without the server too. The clock dates the files,
  // which carry local time like everything on such a card.
  sendPlan() {
    const { record, full, fps } = this.plan
    const now = Date.now() - new Date().getTimezoneOffset() * 60000
    this.say('S', Number(record), Number(full === 'delete'), fps, Math.floor(now / 1000))
  }
  // Only for a card that cannot be read, which the camera checks again.
  formatCard() {
    return this.card?.state === 'unreadable' && this.say('X')
  }
  private want() {
    const idle = Date.now() - this.wantedAt >= idleMs
    this.wantedAt = Date.now()
    if (idle) this.tick()
  }
  private newest() {
    if (!this.online) throw Error('camera')
    return this.latest!.jpeg
  }
  async frame() {
    this.want()
    return this.newest()
  }
  // Analysis alone does not make the camera send at its full rate.
  async sample(fps: number) {
    this.analysis = { at: Date.now(), fps }
    return this.newest()
  }
  // The newest picture that is not the one the viewer has, as soon as there is one.
  async newer(after: number, ms = 1500): Promise<Frame | null> {
    this.want()
    if (this.online && this.latest!.id !== after) return this.latest
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        this.waiting.delete(done)
        resolve()
      }
      const timer = setTimeout(done, ms)
      this.waiting.add(done)
    })
    return this.online ? this.latest : null
  }
  status(): Omit<CameraStatus, 'paired' | 'pending'> {
    const now = Date.now()
    const { online, latest } = this
    const recent = this.arrivals.filter((t) => now - t < 3000)
    const span = (recent.at(-1) ?? 0) - (recent[0] ?? 0)
    return {
      online,
      connected: this.connected,
      firmware: this.firmware,
      address: this.address,
      signal: this.connected ? this.signal : null,
      width: online ? latest!.width : null,
      height: online ? latest!.height : null,
      // The first pictures come in a burst and say nothing about the pace.
      fps: online && span >= 1000 ? Math.round(((recent.length - 1) * 10000) / span) / 10 : null,
      ...this.look,
      cardPlan: this.plan,
      // In standby the camera lets go of the card.
      card: this.connected && !this.resting ? this.card : null,
    }
  }
}
