import { ESPLoader, Transport } from 'esptool-js'
import { flashSize } from '@robos/protocol'

// The CyberPi's flash over USB, through the chip's own loader. This works whatever program is
// on the board, and also when there is none. The loader is in read-only memory, so a write
// that failed can always be repeated.
export type BoardKind = 'robos' | 'other' | 'empty'
export type Progress = (share: number) => void

const pieceSize = 0x40000
const attempts = 6
// The CyberPi's USB chip loses bytes above this speed, and now and then at it.
const baud = 230400

export class Board {
  mac = ''
  private transport!: Transport
  private loader!: ESPLoader
  private constructor(private port: SerialPort) {}

  static async connect(port: SerialPort) {
    const board = new Board(port)
    await board.open()
    try {
      await board.check()
    } catch (error) {
      await board.close()
      throw error
    }
    return board
  }
  private async open() {
    for (let left = 3; ; left--) {
      this.transport = new Transport(this.port)
      this.loader = new ESPLoader({
        transport: this.transport,
        baudrate: baud,
        romBaudrate: 115200,
        terminal: { clean() {}, write() {}, writeLine() {} },
      })
      // A lost byte must not hold a transfer up for the library's 100 seconds.
      this.loader.FLASH_READ_TIMEOUT = 5000
      try {
        await this.loader.main()
        return
      } catch (error) {
        const inUse = !this.port.readable
        await this.transport.disconnect().catch(() => {})
        if (inUse) throw Error('usbBusy', { cause: error })
        if (left <= 1) throw Error('usbSilent', { cause: error })
      }
    }
  }
  private async check() {
    const { loader } = this
    if (loader.chip.CHIP_NAME !== 'ESP32' || (await loader.detectFlashSize()) !== '8MB')
      throw Error('usbWrongBoard')
    // Flash encryption, secure boot and the download lock: a locked chip refuses other firmware.
    const [first, sixth] = [await loader.readReg(0x3ff5a000), await loader.readReg(0x3ff5a018)]
    if ((first >>> 20) & 0xff || (sixth >>> 4) & 3) throw Error('usbLocked')
    this.mac = (await loader.chip.readMac(loader)).toLowerCase()
  }
  // Starts whatever program is on the board.
  async close() {
    await this.loader.after('hard_reset').catch(() => {})
    await this.transport.disconnect().catch(() => {})
  }
  // USB loses a byte now and then, which ends a transfer. The library compares every piece with
  // the chip's own checksum, so a piece either is right or is repeated on a fresh connection.
  private async pieces(from: number, size: number, progress: Progress, move: Piece) {
    for (let at = 0; at < size; at += pieceSize)
      for (let left = attempts; ; left--)
        try {
          const length = Math.min(pieceSize, size - at)
          await move(from + at, at, length, (part) => progress((at + length * part) / size))
          break
        } catch (error) {
          if (left <= 1) throw Error('usbLost', { cause: error })
          await this.transport.disconnect().catch(() => {})
          await this.open()
        }
  }
  async read(from: number, size: number, progress: Progress = () => {}) {
    const image = new Uint8Array(size)
    await this.pieces(from, size, progress, async (address, at, length, part) => {
      image.set(await this.loader.readFlash(address, length, (_, done) => part(done / length)), at)
    })
    return image
  }
  async write(from: number, image: Uint8Array, progress: Progress = () => {}) {
    await this.pieces(from, image.length, progress, (address, at, length, part) =>
      this.loader.writeFlash({
        fileArray: [{ address, data: image.slice(at, at + length) }],
        flashMode: 'keep',
        flashFreq: 'keep',
        flashSize: 'keep',
        eraseAll: false,
        compress: true,
        reportProgress: (_, done, total) => part(done / total),
      }),
    )
  }
  async erase() {
    await this.loader.eraseFlash()
  }
  // What is on the board, judged by its partition table.
  async kind(ours: Uint8Array): Promise<BoardKind> {
    const table = await this.read(0x8000, 0xc00)
    if (table[0] === 0xff && table[1] === 0xff) return 'empty'
    return ours.every((byte, i) => i >= table.length || byte === table[i]) ? 'robos' : 'other'
  }
  backup(progress: Progress) {
    return this.read(0, flashSize, progress)
  }
}
type Piece = (address: number, at: number, length: number, part: Progress) => Promise<void>

export type BoardSettings = {
  ssid: string
  pass: string
  host: string
  port: string
  id: string
  invite: string
}
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

// Hands the network, the server and the invitation to the running RobOS firmware, over its USB
// console. Values go as hexadecimal, and neither side ever prints them.
export async function configure(port: SerialPort, settings: BoardSettings) {
  await port.open({ baudRate: 115200 }).catch((cause) => {
    throw Error('usbBusy', { cause })
  })
  const reader = port.readable!.getReader()
  const writer = port.writable!.getWriter()
  let heard = ''
  const listening = (async () => {
    const decoder = new TextDecoder()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      heard = (heard + decoder.decode(value, { stream: true })).slice(-4096)
    }
  })().catch(() => {})
  const say = (text: string) => writer.write(new TextEncoder().encode(text))
  try {
    for (const [key, value] of Object.entries(settings)) {
      const bytes = new TextEncoder().encode(value)
      const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
      let saved = false
      // The board may still be starting, and the first line may hit the middle of another.
      for (let left = 8; left && !saved; left--) {
        heard = ''
        await say('\nSET ' + key + ' ' + hex + '\n')
        for (let i = 0; i < 30 && !saved; i++) {
          await wait(50)
          saved = heard.includes('RobOS saved ' + key + '\r\n')
        }
      }
      if (!saved) throw Error('usbNoRobos')
    }
    await say('START\n')
    await wait(200)
  } finally {
    await reader.cancel().catch(() => {})
    await listening
    reader.releaseLock()
    writer.releaseLock()
    await port.close().catch(() => {})
  }
}
