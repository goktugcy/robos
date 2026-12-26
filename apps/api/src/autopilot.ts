import { setTimeout as sleep } from 'node:timers/promises'
import { moveLimits, type Detection, type Permission, type Task, type TaskResult } from '@robos/protocol'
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
// Tasks: the space left before the obstacle brake would act, the shortest way worth driving,
// the pause in which a new distance arrives, and the failed attempts in a row that end it.
const marginCm = 10,
  worthCm = 10,
  pauseMs = 350,
  mostFailures = 8
// Going to something: the middle part of the picture that counts as straight ahead, how far a turn
// goes for an object at the picture's edge, the turn that searches, and how old a picture may be.
const ahead = 0.15,
  viewDegrees = 60,
  searchDegrees = 40,
  settleMs = 500,
  sightMs = 3000
const between = (least: number, most: number) => least + Math.random() * (most - least)

type Trip = { task: Task; until: number; cm: number }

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
  private trip: Trip | null = null
  last: TaskResult | null = null
  // Counts every stop from outside, so that a list of steps does not go on after one.
  stops = 0
  constructor(
    private robot: PhysicalRobotAdapter,
    private ended: (result: TaskResult) => void = () => {},
    private vision: () => { time: number; objects: Detection[] } | null = () => null,
  ) {}
  allow(minutes: number, now = Date.now()) {
    this.until = now + minutes * 60000
  }
  get permission(): Permission | null {
    return this.until > Date.now() && this.robot.lease
      ? { until: this.until, moving: !!this.work, task: this.trip?.task ?? null }
      : null
  }
  // The driver took over, or the lease ended.
  end(why: TaskResult['end'] = 'stopped') {
    this.until = 0
    this.cancel(why)
  }
  cancel(why: TaskResult['end'] = 'stopped') {
    this.stops++
    this.finishTrip(why)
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
  // Tasks go on until the permission or the given time is up, without asking a model for each step:
  // the same short movements under the same rules, each after a look at the distance ahead. False
  // without a permission, without a distance or while something else runs.
  explore(minutes?: number) {
    const trip = this.begins('explore', minutes)
    if (trip) void this.wander(trip)
    return !!trip
  }
  // Looks for something the camera analysis recognises and drives there, or keeps following it.
  approach(label: string, follow: boolean, minutes?: number) {
    const trip = this.begins('approach', minutes)
    if (trip) void this.pursue(trip, label.toLowerCase(), follow)
    return !!trip
  }
  private begins(task: Task, minutes?: number) {
    if (!this.permission || this.work || this.trip || this.free() === null) return null
    return (this.trip = { task, until: minutes ? Date.now() + minutes * 60000 : Infinity, cm: 0 })
  }
  private finishTrip(end: TaskResult['end']) {
    if (!this.trip) return
    const { task, cm } = this.trip
    this.last = { task, meters: Math.round(cm / 10) / 10, end }
    this.trip = null
    this.ended(this.last)
  }
  // Centimetres the robot can go before the obstacle brake. Null without a fresh distance.
  private free() {
    const distance = this.readings?.distance
    if (distance === 'outOfRange') return Infinity
    return typeof distance === 'number' ? distance - this.robot.threshold - marginCm : null
  }
  // One movement of a task. Null once the task is over.
  private async step(trip: Trip, direction: Move['direction'], amount: number) {
    const moved = await this.begin({ direction, amount })
    if (this.trip !== trip) return null
    if (!moved || moved.end === 'cancelled') {
      // The permission can run out between two movements, before the next tick sees it.
      this.finishTrip(this.until <= Date.now() ? 'time' : 'stopped')
      return null
    }
    if (direction === 'forward') trip.cm += moved.measured ?? (moved.end === 'done' ? amount : 0)
    await sleep(pauseMs)
    return this.trip === trip ? moved : null
  }
  // The wheels hardly turned, or it touched something that the distance sensor does not see.
  private failed({ end, measured }: Moved) {
    return end === 'bump' || (end === 'time' && (measured ?? 0) < worthCm / 2)
  }
  private async wander(trip: Trip) {
    let failures = 0
    // Kept until the robot gets away, so that it does not swing to and fro in a corner.
    let side: 'left' | 'right' = Math.random() < 0.5 ? 'left' : 'right'
    while (this.trip === trip) {
      if (Date.now() >= trip.until) return this.finishTrip('time')
      if (failures >= mostFailures) return this.finishTrip('stuck')
      const free = this.free()
      if (free === null) return this.finishTrip('blind')
      if (free < worthCm) {
        failures++
        // Turning alone did not help: a little back, where the robot came from.
        if (failures % 4 === 0 && !(await this.step(trip, 'back', 15))) return
        if (!(await this.step(trip, side, between(50, 110)))) return
        continue
      }
      const moved = await this.step(trip, 'forward', Math.min(moveLimits.forward, free))
      if (!moved) return
      if (this.failed(moved)) {
        failures++
        if (!(await this.step(trip, 'back', 15))) return
        if (!(await this.step(trip, side, between(60, 120)))) return
      } else if (moved.end !== 'obstacle') {
        failures = 0
        side = Math.random() < 0.5 ? 'left' : 'right'
        if (Math.random() < 0.25 && !(await this.step(trip, side, between(20, 70)))) return
      }
    }
  }
  // The largest such object in a picture from after this moment. Undefined without the analysis.
  private async sight(trip: Trip, label: string, after: number) {
    for (const end = Date.now() + sightMs; this.trip === trip && Date.now() < end; await sleep(50)) {
      const seen = this.vision()
      if (!seen || seen.time <= after) continue
      const found = seen.objects.filter((o) => o.label.toLowerCase() === label)
      return found.sort((a, b) => b.w * b.h - a.w * a.h)[0] ?? null
    }
    return undefined
  }
  private async pursue(trip: Trip, label: string, follow: boolean) {
    let side: 'left' | 'right' = 'right'
    let misses = 0,
      turned = 0,
      rounds = 0,
      failures = 0
    // What the analysis says now is from before the robot stood still.
    let after = Date.now() - sightMs
    while (this.trip === trip) {
      if (Date.now() >= trip.until) return this.finishTrip('time')
      if (failures >= mostFailures / 2) return this.finishTrip('stuck')
      const target = await this.sight(trip, label, after)
      if (this.trip !== trip) return
      const free = this.free()
      if (target === undefined || free === null) return this.finishTrip('blind')
      after = Date.now()
      if (!target) {
        // One picture without it says little.
        if (++misses < 2) continue
        if (turned < 360) {
          if (!(await this.step(trip, side, searchDegrees))) return
          turned += searchDegrees
        } else {
          // Nothing all around: look again from a little further on.
          if (++rounds > 3) return this.finishTrip('lost')
          turned = 0
          if (free >= worthCm && !(await this.step(trip, 'forward', Math.min(moveLimits.forward, free))))
            return
        }
      } else {
        misses = turned = rounds = 0
        const offset = target.x + target.w / 2 - 0.5
        // It is looked for first where it was last.
        side = offset < 0 ? 'left' : 'right'
        if (Math.abs(offset) > ahead) {
          if (!(await this.step(trip, side, Math.max(6, Math.abs(offset) * viewDegrees)))) return
        } else if (free < worthCm || (follow && target.h > 0.9)) {
          if (!follow) return this.finishTrip('reached')
          continue
        } else {
          const moved = await this.step(trip, 'forward', Math.min(40, free))
          if (!moved) return
          if (this.failed(moved)) {
            failures++
            if (!(await this.step(trip, 'back', 15))) return
          } else failures = 0
        }
      }
      after = Date.now() + settleMs - pauseMs
    }
  }
  // Null without a permission or while another movement runs.
  run(move: Move, signal?: AbortSignal) {
    return this.trip ? null : this.begin(move, signal)
  }
  private begin(move: Move, signal?: AbortSignal): Promise<Moved> | null {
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
    if (this.until && !this.permission) this.end(this.until <= now ? 'time' : 'stopped')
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
