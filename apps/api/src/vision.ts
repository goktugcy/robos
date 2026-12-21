import { readFileSync } from 'node:fs'
import { z } from 'zod'
import type { Level } from '@robos/protocol'

const unit = z.number().min(0).max(1)
const detection = z.object({
  label: z.string().max(60),
  score: unit,
  x: unit,
  y: unit,
  w: unit,
  h: unit,
})
const schema = z.object({
  motion: z.boolean(),
  model: z.boolean(),
  ms: z.number().min(0),
  objects: z.array(detection).max(32),
})
export class Vision {
  readonly url = process.env.ROBOS_VISION_URL
  readonly key = process.env.VISION_SECRET_FILE
    ? readFileSync(process.env.VISION_SECRET_FILE, 'utf8').trim()
    : process.env.VISION_SECRET
  readonly configured = Boolean(this.url && this.key)
  private result: z.infer<typeof schema> | null = null
  private next = 0
  private busy = false
  private last = 0
  private generation = 0
  private offline = false
  constructor(
    public enabled: boolean,
    private event: (event: string, level?: Level) => void,
  ) {}
  read() {
    return Date.now() - this.last < 4000 && this.enabled ? this.result : null
  }
  clear() {
    this.generation++
    this.result = null
  }
  async tick(allowed: boolean, capture: () => Promise<Buffer>) {
    if (!this.configured || !this.enabled || !allowed) {
      this.clear()
      return
    }
    if (this.busy || Date.now() < this.next) return
    this.busy = true
    const gen = this.generation
    try {
      const response = await fetch(this.url + '/detect', {
        method: 'POST',
        body: new Uint8Array(await capture()),
        headers: { authorization: 'Bearer ' + this.key, 'content-type': 'image/jpeg' },
        signal: AbortSignal.timeout(3500),
      })
      const result = schema.parse(await response.json())
      if (gen !== this.generation) return
      this.offline = false
      if (result.motion && !this.result?.motion) this.event('motion')
      if (
        result.objects.some((o) => o.label === 'person') &&
        !this.result?.objects.some((o) => o.label === 'person')
      )
        this.event('person')
      this.last = Date.now()
      this.result = result
      this.next = this.last + Math.max(400, result.ms * 2)
    } catch {
      if (!this.offline) this.event('visionError', 'warning')
      this.offline = true
      this.result = null
      this.next = Date.now() + 5000
    } finally {
      this.busy = false
    }
  }
}
