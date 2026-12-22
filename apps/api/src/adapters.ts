import sharp from 'sharp'
import {
  staleMs,
  type DeviceModel,
  type Measurements,
  type SensorPoint,
  type Registration,
  type PairedDevice,
} from '@robos/protocol'

export const frameTTL = 3000
export class CyberPiAdapter {
  private sample: Measurements = {}
  private reportedAt = 0
  private history: SensorPoint[] = []
  private arrivals: number[] = []
  lastSeen = 0
  sequence = 0
  constructor(
    readonly id: string,
    readonly model: DeviceModel,
    readonly capabilities: Registration['capabilities'],
  ) {}
  report(sample: Measurements, time: number, receivedAt = time) {
    const keys = Object.keys(sample) as (keyof Measurements)[]
    if (!keys.length || !keys.every((key) => this.capabilities.includes(key))) return false
    if (this.model === 'cyberpi') {
      const { distance, light, loudness } = sample
      if (typeof distance === 'number' && (distance < 5 || distance >= 300)) return false
      // One point per server second and a bounded window of actual arrival times.
      const second = Math.floor(receivedAt / 1000) * 1000
      this.history = this.history.filter((p) => second - p.time < 60_000 && p.time < second)
      this.history.push({ time: second, distance, light, loudness })
      this.arrivals = this.arrivals.filter((t) => receivedAt - t < 5000).slice(-99)
      this.arrivals.push(receivedAt)
    }
    this.sample = sample
    this.lastSeen = this.reportedAt = time
    return true
  }
  status(now: number): Pick<PairedDevice, 'online' | 'lastSeen' | 'readings' | 'frame' | 'monitor'> {
    const times = this.arrivals.filter((t) => now - t < 5000)
    const span = times[times.length - 1] - times[0]
    return {
      online: this.lastSeen > 0 && now - this.lastSeen < staleMs,
      lastSeen: this.lastSeen || null,
      readings: now - this.reportedAt < staleMs ? this.sample : {},
      ...(this.model === 'cyberpi' && {
        monitor: {
          hz: span > 0 ? Math.round(((times.length - 1) * 10000) / span) / 10 : null,
          history: this.history.filter((p) => now - p.time < 60_000),
        },
      }),
      frame: null,
    }
  }
}

export class CamS3Adapter extends CyberPiAdapter {
  private image?: Buffer
  private description: PairedDevice['frame'] = null
  private captures: number[] = []
  private decoding = false
  read(now = Date.now()) {
    return this.description && now - this.description.time < frameTTL ? this.image : undefined
  }
  override status(now: number) {
    return { ...super.status(now), frame: this.read(now) ? this.description : null }
  }
  async receive(body: Buffer, sequence: number, time: number) {
    if (this.decoding || body[0] !== 0xff || body[1] !== 0xd8 || body[2] !== 0xff) return false
    this.decoding = true
    try {
      const jpeg = sharp(body, { limitInputPixels: 1280 * 720, failOn: 'warning' })
      const { format, width, height } = await jpeg.metadata()
      if (
        format !== 'jpeg' ||
        !width ||
        !height ||
        width % 2 ||
        height % 2 ||
        width < 32 ||
        height < 32 ||
        width > 1280 ||
        height > 720 ||
        (this.description && (width !== this.description.width || height !== this.description.height))
      )
        return false
      // Strip metadata and refuse truncated or malformed input before publication.
      const safe = await jpeg.jpeg({ quality: 88 }).toBuffer()
      if (this.sequence !== sequence || Date.now() - time >= frameTTL) return false
      this.captures = this.captures.filter((t) => t > time - 2000)
      this.captures.push(time)
      this.image = safe
      this.lastSeen = time
      this.description = { time, width, height, fps: this.captures.length / 2 }
      return true
    } catch {
      return false
    } finally {
      this.decoding = false
    }
  }
}

// A read-only logical group. It deliberately has no arm, command or motor path.
export class MBot2Adapter {
  controller?: CyberPiAdapter
  camera?: CamS3Adapter
  attach(device: CyberPiAdapter) {
    if (device instanceof CamS3Adapter) this.camera = device
    else this.controller = device
  }
  detach(id: string) {
    if (this.controller?.id === id) this.controller = undefined
    if (this.camera?.id === id) this.camera = undefined
  }
}
