import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import {
  detectionLabel,
  visionModels,
  visionRates,
  type Analysis,
  type Detection,
  type DetectionEvent,
  type Level,
  type VisionSettings,
  type VisionWorker,
} from '@robos/protocol'

const unit = z.number().min(0).max(1)
const box = z
  .object({
    label: detectionLabel,
    score: unit,
    x: unit,
    y: unit,
    w: unit.positive(),
    h: unit.positive(),
  })
  .refine((b) => b.x + b.w <= 1.000001 && b.y + b.h <= 1.000001)
type Box = z.infer<typeof box>
const responseSchema = z.object({
  motion: z.boolean(),
  model: z.boolean(),
  ms: z.number().min(0),
  objects: z.array(box).max(32),
})
const healthSchema = z.object({
  model: z.string().max(80).nullable(),
  labels: z.array(detectionLabel),
  models: z.array(z.enum(visionModels)).default([]),
})
const stale = 4000
// The log gets one entry for a person or motion that comes and goes within this time.
const quietMs = 10000
function overlap(a: Box, b: Box) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w <= 0 || h <= 0 ? 0 : (w * h) / (a.w * a.h + b.w * b.h - w * h)
}

// Associate boxes only within the same class and recent frames. No face or identity features.
export class Tracker {
  private tracks: { time: number; box: Detection }[] = []
  clear() {
    this.tracks = []
  }
  match(boxes: Box[], time: number) {
    const prior = this.tracks.filter((t) => time >= t.time && time - t.time <= 2500)
    const candidates = boxes
      .flatMap((box, i) =>
        prior.flatMap(({ box: old }, j) => {
          if (box.label !== old.label) return []
          const score = overlap(box, old)
          return score >= 0.25 ? [{ score, i, j }] : []
        }),
      )
      .sort((a, b) => b.score - a.score)
    const matches = new Map<number, string>(),
      used = new Set<number>()
    for (const { i, j } of candidates) {
      if (matches.has(i) || used.has(j)) continue
      matches.set(i, prior[j].box.trackId)
      used.add(j)
    }
    const events: DetectionEvent[] = []
    const objects = boxes.map((box, i) => {
      const trackId = matches.get(i) ?? randomUUID()
      if (!matches.has(i))
        events.push({ id: trackId, time, kind: 'object', label: box.label, score: box.score })
      return { ...box, trackId }
    })
    this.tracks = [
      ...objects.map((box) => ({ time, box })),
      ...prior.filter((_, i) => !used.has(i)),
    ].slice(0, 64)
    return { objects, events }
  }
}
type Options = { enabled: boolean; settings: VisionSettings }
export class Vision {
  readonly url = process.env.ROBOS_VISION_URL
  readonly key = process.env.VISION_SECRET_FILE
    ? readFileSync(process.env.VISION_SECRET_FILE, 'utf8').trim()
    : process.env.VISION_SECRET
  readonly configured = Boolean(this.url && this.key)
  private tracker = new Tracker()
  private result: Analysis | null = null
  private next = 0
  private pending?: AbortController
  private offline = false
  private seen = { person: 0, motion: 0 }
  private checked = { time: 0, worker: Promise.resolve<VisionWorker | null>(null) }
  constructor(
    public options: Options,
    private event: (event: string, level?: Level) => void,
    private save: (items: DetectionEvent[]) => void,
    private frameReady: () => void = () => {},
    // The wide model's file, while the server has it.
    private wide: { ready: boolean; read: () => Promise<Buffer> } | null = null,
  ) {}
  // Analyse as often as can be, whatever is set: while the robot steers by what is seen.
  hurry = false
  // What the robot drives to meanwhile. The service takes the balanced model for it if that knows it.
  target = ''
  get rate() {
    return this.hurry ? Math.max(...visionRates) : this.options.settings.fps
  }
  get enabled() {
    return this.options.enabled
  }
  read() {
    return this.enabled && this.result && Date.now() - this.result.time < stale ? this.result : null
  }
  // The chosen model, or the balanced one while the wide one's file is missing.
  get model() {
    const { model } = this.options.settings
    return model === 'wide' && !this.wide?.ready ? 'balanced' : model
  }
  private async hand(method: 'PUT' | 'DELETE', body?: Uint8Array<ArrayBuffer>) {
    const response = await fetch(this.url + '/model', {
      method,
      body,
      redirect: 'error',
      headers: { authorization: 'Bearer ' + this.key },
      signal: AbortSignal.timeout(60000),
    })
    if (!response.ok) throw Error('vision')
  }
  // Takes the wide model out of the worker's memory.
  async forget() {
    if (this.configured) await this.hand('DELETE').catch(() => {})
  }
  // What the worker offers, or null while it does not answer.
  async worker() {
    if (!this.configured) return null
    if (Date.now() - this.checked.time >= 5000) {
      this.checked.time = Date.now()
      this.checked.worker = fetch(this.url + '/health?model=' + this.model, {
        redirect: 'error',
        signal: AbortSignal.timeout(1500),
      })
        .then(async (response) => healthSchema.parse(response.ok ? await response.json() : null))
        .catch(() => null)
    }
    return this.checked.worker
  }
  private notice(kind: 'person' | 'motion', now: boolean, before: boolean, time: number) {
    if (!now) return
    if (!before && time - this.seen[kind] >= quietMs) this.event(kind)
    this.seen[kind] = time
  }
  clear() {
    this.pending?.abort()
    this.tracker.clear()
    this.result = null
    this.next = 0
    this.checked.time = 0
  }
  async tick(allowed: boolean, capture: () => Promise<Buffer>) {
    if (!this.configured || !this.enabled || !allowed) {
      if (this.result || this.pending) this.clear()
      return
    }
    const time = Date.now()
    if (this.pending || time < this.next) return
    const controller = (this.pending = new AbortController())
    const { classes, confidence } = this.options.settings
    const { model } = this
    try {
      const body = new Uint8Array(await capture())
      if (controller.signal.aborted) return
      const query = new URLSearchParams({ model, confidence: String(confidence) })
      if (this.hurry && this.target) query.set('target', this.target)
      const response = await fetch(this.url + '/detect?' + query, {
        method: 'POST',
        body,
        redirect: 'error',
        headers: { authorization: 'Bearer ' + this.key, 'content-type': 'image/jpeg' },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(3500)]),
      })
      // The worker keeps the wide model in memory only, so it needs it again after each start.
      if (response.status === 409 && model === 'wide' && this.wide) {
        await this.hand('PUT', new Uint8Array(await this.wide.read()))
        return
      }
      if (!response.ok) throw Error('vision')
      const frame = responseSchema.parse(await response.json())
      if (controller.signal.aborted) return
      const duration = Date.now() - time
      if (duration >= stale) throw Error('expired')
      this.offline = false
      const allowedLabels = new Set(classes.map((v) => v.toLowerCase()))
      const boxes = frame.model
        ? frame.objects.filter(
            (o) =>
              o.score >= confidence && (!allowedLabels.size || allowedLabels.has(o.label.toLowerCase())),
          )
        : []
      const { objects, events } = this.tracker.match(boxes, time)
      const prev = this.read()
      if (frame.motion && !prev?.motion)
        events.push({ id: randomUUID(), time, kind: 'motion', label: null, score: null })
      const person = (o: Detection) => o.label.toLowerCase() === 'person'
      this.notice('motion', frame.motion, !!prev?.motion, time)
      this.notice('person', objects.some(person), !!prev?.objects.some(person), time)
      this.result = { motion: frame.motion, model: frame.model, ms: frame.ms, objects, time }
      // Never without a pause, so a slow host analyses less often than was asked for.
      this.next = time + Math.max(1000 / this.rate, Math.max(duration, frame.ms) * 1.25)
      if (events.length) this.save(events)
      this.frameReady()
    } catch {
      if (controller.signal.aborted) return
      if (!this.offline) this.event('visionError', 'warning')
      this.offline = true
      this.result = null
      this.tracker.clear()
      this.next = Date.now() + 5000
    } finally {
      this.pending = undefined
    }
  }
}
