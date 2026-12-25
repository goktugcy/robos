import sharp from 'sharp'
import { defaultPower, type EffectivePower } from '@robos/protocol'
import type { CameraAdapter } from '../packages/shared'

// Stands in for the camera in tests, with a drawn picture that changes with every frame.
export class TestCamera implements CameraAdapter {
  online = true
  private count = 0
  async frame(power: EffectivePower = defaultPower) {
    if (!this.online) throw new Error('camera')
    const x = 100 + ((this.count++ * 40) % 1000)
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><defs>' +
      '<linearGradient id="g" x2="1" y2="1"><stop stop-color="#16324a"/><stop offset="1" stop-color="#7a5230"/></linearGradient></defs>' +
      '<rect width="1280" height="720" fill="url(#g)"/><circle cx="' +
      x +
      '" cy="400" r="90" fill="#e8b04a"/></svg>'
    return sharp(Buffer.from(svg)).jpeg({ quality: power.jpegQuality }).toBuffer()
  }
  sample() {
    return this.frame()
  }
  async newer() {
    await new Promise((done) => setTimeout(done, 100))
    return this.online ? { jpeg: await this.frame(), id: this.count } : null
  }
}
