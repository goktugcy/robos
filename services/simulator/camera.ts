import { createCanvas, loadImage } from '@napi-rs/canvas'
import { fileURLToPath } from 'node:url'
import type { Telemetry } from '@robos/protocol'
import type { CameraAdapter } from '@robos/shared'

// A fixed optical test target with a live burn-in clock and simulated heading.
// Share one encoded JPEG across consumers for each frame interval.
export class SimulatedCameraAdapter implements CameraAdapter {
  private source = loadImage(fileURLToPath(new URL('./assets/workshop.png', import.meta.url)))
  private canvas = createCanvas(1280, 720)
  private cache?: Promise<Buffer>
  private next = 0
  private quality = 0
  private rate = 0
  frame(s: Telemetry) {
    if (!s.camera) return Promise.reject(new Error('camera'))
    if (
      !this.cache ||
      s.time >= this.next ||
      this.quality !== s.power.jpegQuality ||
      this.rate !== s.fps
    ) {
      this.quality = s.power.jpegQuality
      this.rate = s.fps
      this.next = s.time + 1000 / s.fps
      this.cache = this.render(s)
    }
    return this.cache
  }
  private async render(s: Telemetry) {
    const image = await this.source
    const ctx = this.canvas.getContext('2d')
    ctx.drawImage(image, 0, 0, 1280, 720)
    ctx.font = '18px monospace'
    ctx.fillStyle = '#0009'
    ctx.fillRect(1032, 22, 222, 32)
    ctx.fillStyle = 'white'
    ctx.fillText(new Date(s.time).toISOString().slice(0, 19).replace('T', ' ') + 'Z', 1040, 44)
    if (s.heading !== null && s.heading !== 0) ctx.fillText(s.heading + '°', 623, 407)
    return this.canvas.encode('jpeg', s.power.jpegQuality)
  }
}
