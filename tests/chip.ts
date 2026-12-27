import { createHash } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import type { SerialDevice } from './serial'

const END = 0xc0
const ESC = 0xdb

// Stands in for a CyberPi on USB: an ESP32's loader with 8 MB of flash, and the USB console of
// the RobOS firmware when that is what the flash holds. Or for the camera: an ESP32-S3 with
// 16 MB, whose own USB takes the reset signals in another order.
export class TestChip implements SerialDevice {
  flash: Buffer
  // A wire between G0 and GND keeps the camera in its loader.
  jumper = false
  // Called when the console restarts the program with its settings.
  onStart = () => {}
  // Settings the console took, as `flash.py settings` or the panel sends them.
  settings: Record<string, string> = {}
  started = 0
  erased = 0
  // Loses one byte of the next long reply, as the real USB chip does now and then.
  losses = 0
  private mode: 'run' | 'rom' | 'stub' = 'run'
  private lines = { dtr: false, rts: false }
  private send: (data: Buffer) => void = () => {}
  private input = Buffer.alloc(0)
  private registers = new Map<number, number>()
  private writing: { at: number; parts: Buffer[] } | null = null

  constructor(private camera = false) {
    this.flash = Buffer.alloc(camera ? 0x1000000 : 0x800000, 0xff)
  }
  replug() {
    this.mode = this.jumper ? 'rom' : 'run'
  }
  open(_: number, send: (data: Buffer) => void) {
    this.send = send
    this.input = Buffer.alloc(0)
  }
  close() {
    this.send = () => {}
  }
  signals({ dtr = this.lines.dtr, rts = this.lines.rts }) {
    // RTS alone holds the chip in reset. On release, DTR alone selects the loader.
    const before = this.lines
    const held = before.rts && !before.dtr
    this.lines = { dtr, rts }
    if (this.camera) {
      // The loader is chosen by raising RTS while DTR is still up.
      if (rts && !dtr && !held) this.mode = this.jumper || (before.rts && before.dtr) ? 'rom' : 'run'
      return
    }
    if (held && !rts) this.mode = dtr ? 'rom' : 'run'
  }
  get robos() {
    const app = this.flash.subarray(0x10000, 0x110000).toString('latin1')
    return (this.camera ? /cams3-rasta/ : /robot\d+-rasta/).test(app)
  }
  write(data: Buffer) {
    this.input = Buffer.concat([this.input, data])
    if (this.mode === 'run') return this.console()
    for (;;) {
      const start = this.input.indexOf(END)
      const end = this.input.indexOf(END, start + 1)
      if (start < 0 || end < 0) return
      const body: number[] = []
      for (let i = start + 1; i < end; i++)
        body.push(this.input[i] === ESC ? (this.input[++i] === 0xdc ? END : ESC) : this.input[i])
      this.input = this.input.subarray(end + 1)
      if (this.reading && body.length === 4) {
        this.reading.acked = Buffer.from(body).readUInt32LE()
        this.stream()
      } else if (body.length >= 8) {
        this.reading = null
        this.command(body[1], Buffer.from(body.slice(8)))
      }
    }
  }
  private console() {
    let cut
    while ((cut = this.input.indexOf('\n')) >= 0) {
      const line = this.input.subarray(0, cut).toString()
      this.input = this.input.subarray(cut + 1)
      const [, key, hex] = /^SET (\w+) ([0-9a-f]*)$/.exec(line) ?? []
      if (!this.robos) continue
      if (key) {
        this.settings[key] = Buffer.from(hex, 'hex').toString()
        this.send(Buffer.from('RobOS saved ' + key + '\r\n'))
      } else if (line === 'START') {
        this.started++
        this.onStart()
      }
    }
  }
  private slip(body: Buffer, whole = true) {
    const out = [END]
    for (const byte of body)
      if (byte === END) out.push(ESC, 0xdc)
      else if (byte === ESC) out.push(ESC, 0xdd)
      else out.push(byte)
    out.push(END)
    if (!whole) out.splice(100, 1)
    this.send(Buffer.from(out))
  }
  private reply(op: number, value = 0, data = Buffer.alloc(0), status = 0) {
    const head = Buffer.alloc(8)
    const tail = Buffer.alloc(this.mode === 'rom' ? 4 : 2)
    tail[0] = status
    head.writeUInt8(1, 0)
    head.writeUInt8(op, 1)
    head.writeUInt16LE(data.length + tail.length, 2)
    head.writeUInt32LE(value >>> 0, 4)
    this.slip(Buffer.concat([head, data, tail]))
  }
  private register(at: number) {
    if (this.camera) {
      if (at === 0x60007044) return 0xccddeeff
      if (at === 0x60007048) return 0x0000aabb
      if (at === 0x60002000) return 0
      if (at === 0x60002058) return 0x1840ef
      return this.registers.get(at) ?? 0
    }
    // The magic number of an ESP32, its MAC address, and the flash chip's identity.
    if (at === 0x40001000) return 0x00f01d83
    if (at === 0x3ff5a004) return 0x28aabbcc
    if (at === 0x3ff5a008) return 0x0000246f
    if (at === 0x3ff42000) return 0
    if (at === 0x3ff42080) return 0x1740ef
    return this.registers.get(at) ?? 0
  }
  private reading: { at: number; size: number; sent: number; acked: number } | null = null
  private stream() {
    const r = this.reading!
    while (r.sent < r.size && r.sent - r.acked < 4 * 4096) {
      const part = this.flash.subarray(r.at + r.sent, r.at + Math.min(r.size, r.sent + 4096))
      r.sent += part.length
      this.slip(part, !(this.losses && part.length === 4096 && this.losses--))
    }
    if (r.acked < r.size) return
    this.reading = null
    this.slip(
      createHash('md5')
        .update(this.flash.subarray(r.at, r.at + r.size))
        .digest(),
    )
  }
  private command(op: number, data: Buffer) {
    const word = (i: number) => data.readUInt32LE(4 * i)
    switch (op) {
      case 0x14: {
        // Security: nothing is locked, and the chip is number 9.
        if (!this.camera) return this.reply(op, 0, Buffer.alloc(0), 1)
        const info = Buffer.alloc(20)
        info.writeUInt32LE(9, 12)
        return this.reply(op, 0, info)
      }
      case 0x08:
        for (let i = 0; i < 8; i++) this.reply(op, this.mode === 'rom' ? 1 : 0)
        return
      case 0x0a:
        return this.reply(op, this.register(word(0)))
      case 0x09:
        this.registers.set(word(0), word(1))
        return this.reply(op)
      case 0x06:
        this.reply(op)
        this.mode = 'stub'
        return this.slip(Buffer.from('OHAI'))
      case 0xd0:
        this.erased++
        this.flash.fill(0xff)
        return this.reply(op)
      case 0xd2:
        this.reply(op)
        this.reading = { at: word(0), size: word(1), sent: 0, acked: 0 }
        return this.stream()
      case 0x10:
        this.writing = { at: word(3), parts: [] }
        return this.reply(op)
      case 0x11:
        this.writing!.parts.push(data.subarray(16))
        return this.reply(op)
      case 0x12: {
        const image = inflateSync(Buffer.concat(this.writing!.parts))
        this.flash.fill(0xff, this.writing!.at, this.writing!.at + Math.ceil(image.length / 4096) * 4096)
        image.copy(this.flash, this.writing!.at)
        return this.reply(op)
      }
      case 0x13:
        return this.reply(
          op,
          0,
          createHash('md5')
            .update(this.flash.subarray(word(0), word(0) + word(1)))
            .digest(),
        )
      // Uploads to memory and settings whose effect does not matter here.
      case 0x05:
      case 0x07:
      case 0x0b:
      case 0x0d:
      case 0x0f:
        return this.reply(op)
      default:
        return this.reply(op, 0, Buffer.alloc(0), 1)
    }
  }
}
