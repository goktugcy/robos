import { moveLimits, type Permission } from '@robos/protocol'
import type { PhysicalRobotAdapter } from './physical'

export type Move = { direction: 'forward' | 'back' | 'left' | 'right'; amount: number }
export type Moved = {
  // Why the wheels stopped.
  end: 'done' | 'time' | 'obstacle' | 'bump' | 'cancelled'
  // Centimetres or degrees by the robot's own sensors. Null without them.
  measured: number | null
}
// Three tenths of the way from the least power that turns the wheels to the power mode's limit.
// The robot is slow at this, and most users stand beside it.
const share = 0.3
// Used when the robot measures nothing: the time a movement takes at that share, roughly.
const cmPerSecond = 15,
  degreesPerSecond = 90
// No movement lasts longer, whatever it measures.
const longestMs = 5000
// The robot runs on a little after the last command. Turning stops this many degrees early.
const lead = 8
const tyreCm = 6.4 * Math.PI

// The assistant's short movements. They exist only inside a permission that the driver has opened,
// on the driver's own lease: it ends with the lease, when its time is up, and as soon as the driver
// touches the controls. The obstacle brake, both watchdogs and the emergency stop work as always.
export class Autopilot {
  private until = 0
  private sent = 0
  private work: {
    move: Move
    start: number
    limit: number
    // Wheel angles at the start, and the heading as followed since then.
    angles: number[] | null
    heading: number | null
    turned: number
    impact: number
    finish: (end: Moved['end']) => void
  } | null = null
  constructor(private robot: PhysicalRobotAdapter) {}
  allow(minutes: number, now = Date.now()) {
    this.until = now + minutes * 60000
  }
  get permission(): Permission | null {
    return this.until > Date.now() && this.robot.lease
      ? { until: this.until, moving: !!this.work }
      : null
  }
  // The driver took over, or the lease ended.
  end() {
    this.until = 0
    this.cancel()
  }
  cancel() {
    if (!this.work) return
    this.robot.halt()
    this.work.finish('cancelled')
  }
  private get readings() {
    return this.robot.latest()?.readings
  }
  private measured(): number | null {
    const work = this.work!
    if (work.move.direction === 'left' || work.move.direction === 'right')
      return work.heading === null ? null : Math.round(Math.abs(work.turned))
    const angles = this.readings?.encoderAngles
    if (!work.angles || !angles) return null
    const degrees = angles.reduce((sum, angle, i) => sum + Math.abs(angle - work.angles![i]), 0) / 2
    return Math.round((degrees / 360) * tyreCm)
  }
  // Null without a permission or while another movement runs.
  run(move: Move, signal?: AbortSignal): Promise<Moved> | null {
    if (!this.permission || this.work || signal?.aborted) return null
    const turn = move.direction === 'left' || move.direction === 'right'
    const most = turn ? moveLimits.turn : moveLimits[move.direction as 'forward' | 'back']
    const amount = Math.min(most, Math.max(1, move.amount))
    const { encoderAngles, orientation } = this.readings ?? {}
    const measures = turn ? !!orientation : !!encoderAngles
    const expected = (amount / (turn ? degreesPerSecond : cmPerSecond)) * 1000
    const stop = () => this.cancel()
    signal?.addEventListener('abort', stop, { once: true })
    return new Promise((resolve) => {
      this.sent = 0
      this.work = {
        move: { ...move, amount },
        start: Date.now(),
        // A measured movement gets time to spare, for a slow floor or a low battery.
        limit: Math.min(longestMs, measures ? 500 + expected * 2 : expected),
        angles: encoderAngles ?? null,
        heading: orientation?.[2] ?? null,
        turned: 0,
        impact: this.robot.impact?.id ?? 0,
        finish: (end) => {
          const measured = this.measured()
          this.work = null
          signal?.removeEventListener('abort', stop)
          resolve({ end, measured })
        },
      }
      this.tick(Date.now())
    })
  }
  tick(now: number) {
    if (this.until && !this.permission) this.end()
    const { work, robot } = this
    if (!work) return
    const stop = (end: Moved['end']) => {
      robot.halt()
      work.finish(end)
    }
    const heading = this.readings?.orientation?.[2]
    if (work.heading !== null && heading !== undefined) {
      work.turned += ((heading - work.heading + 540) % 360) - 180
      work.heading = heading
    }
    const { direction, amount } = work.move
    const hit = robot.impact && robot.impact.id !== work.impact ? robot.impact.kind : null
    if (hit) return stop(hit)
    const turn = direction === 'left' || direction === 'right'
    if ((this.measured() ?? 0) >= amount - (turn ? Math.min(lead, amount / 2) : 0)) return stop('done')
    if (now - work.start >= work.limit) return stop(this.measured() === null ? 'done' : 'time')
    if (now - this.sent < 60) return
    this.sent = now
    const wheels = { forward: [1, 1], back: [-1, -1], left: [-1, 1], right: [1, -1] }[direction]
    if (!robot.push(wheels[0] * share, wheels[1] * share, now))
      stop(direction === 'forward' ? 'obstacle' : 'cancelled')
  }
}
