import { moveLimits, type Detection, type Permission, type Task, type TaskResult } from '@robos/protocol'
import type { PhysicalRobotAdapter } from './physical'

export type Move = { direction: 'forward' | 'back' | 'left' | 'right'; amount: number }
export type Moved = {
  // Why the wheels stopped.
  end: 'done' | 'time' | 'obstacle' | 'stuck' | 'cancelled'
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

// Tasks drive without stopping. The fastest is half of the way between the least power and the
// limit, reached with this much space ahead. All lengths are in centimetres before the point where
// the obstacle brake would act, less a margin.
const fastest = 0.5,
  openCm = 90,
  marginCm = 10,
  // Nearer than this it turns on the spot, and farther than `clearCm` it goes on.
  worthCm = 10,
  clearCm = 40,
  // From here on it bends away from what is ahead.
  bendCm = 60,
  backCm = 15,
  spin = 0.2,
  mostFailures = 5
// How fast the speed and the turn may change, per second. Gentle starts, quick stops.
const faster = 0.8,
  slower = 3,
  turning = 2
// Wheels that are driven but do not turn, or turn without moving the robot, after this time.
const stallMs = 900
// A report older than this is no ground to drive on: the robot waits for the next one.
const reportMs = 700,
  blindMs = 1500
// Going to something: the picture's angle of view, roughly, the turn that searches, how long the
// robot stands before a picture is sharp, and how long a sighting or the analysis stays valid.
const viewDegrees = 60,
  searchDegrees = 40,
  settleMs = 250,
  sightMs = 1500,
  analysisMs = 3000
const clamp = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value))
const between = (least: number, most: number) => least + Math.random() * (most - least)
// The way from one direction to another, -180 to 180 degrees, to the right positive.
const way = (from: number, to: number) => ((((to - from + 180) % 360) + 360) % 360) - 180

type Side = 1 | -1
type Trip = {
  task: Task
  until: number
  start: number
  time: number
  // What it looks for, and whether it stays with it.
  label: string
  follow: boolean
  phase: 'go' | 'turn' | 'back' | 'look'
  // The speed and the turn the wheels have now, on their way to the wanted ones.
  speed: number
  turn: number
  sent: number
  measuredAt: number
  angles: number[] | null
  heading: number | null
  headings: { time: number; heading: number }[]
  // Degrees a second for a full turn, learned while driving, and the turn asked for since the last
  // report: together they tell where the robot faces until the next one.
  rate: number
  asked: number
  reported: number
  // Forward in all, and since the phase began: centimetres and degrees.
  cm: number
  gone: number
  turned: number
  least: number
  need: number
  side: Side
  failures: number
  // Driven since the last failure.
  free: number
  bend: { turn: number; until: number }
  avoided: number
  // The wheels at the start of the time in which they are checked.
  check: { time: number; angles: number[] | null; heading: number | null; left: number; right: number }
  // The turn that the wheels should have made since the robot had this heading.
  slip: { expected: number; heading: number | null }
  looked: number
  stood: number
  misses: number
  searched: number
  rounds: number
  found: { time: number; bearing: number | null; offset: number; height: number } | null
}

// The robot drives over it.
const flat = ['carpet']

// The assistant's movements: single short ones, and tasks that drive on by themselves. They exist only inside a permission that the driver has opened,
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
    stall: { time: number; angles: number[] | null }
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
      ? {
          until: this.until,
          moving: !!this.work || !!(this.trip?.speed || this.trip?.turn),
          task: this.trip?.task ?? null,
        }
      : null
  }
  // What it drives to, while it does.
  get seeks() {
    return this.trip?.task === 'approach' ? this.trip.label : ''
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
  // Tasks go on until the permission or the given time is up, without asking a model: every tick
  // decides anew from the newest distance and the newest analysed picture. False without a
  // permission, without a distance or while something else runs.
  explore(minutes?: number) {
    return this.begins('explore', minutes)
  }
  // Looks for something the camera analysis recognises and drives there, or keeps following it.
  approach(label: string, follow: boolean, minutes?: number) {
    return this.begins('approach', minutes, label.toLowerCase(), follow)
  }
  private begins(task: Task, minutes?: number, label = '', follow = false) {
    if (!this.permission || this.work || this.trip || this.free() === null) return false
    const now = Date.now()
    this.trip = {
      task,
      until: minutes ? now + minutes * 60000 : Infinity,
      start: now,
      time: now,
      label,
      follow,
      phase: task === 'explore' ? 'go' : 'look',
      speed: 0,
      turn: 0,
      sent: 0,
      measuredAt: now,
      angles: null,
      heading: null,
      headings: [],
      rate: degreesPerSecond / share,
      asked: 0,
      reported: 0,
      cm: 0,
      gone: 0,
      turned: 0,
      least: 0,
      need: clearCm,
      side: Math.random() < 0.5 ? 1 : -1,
      failures: 0,
      free: 0,
      bend: { turn: 0, until: now + 3000 },
      avoided: 0,
      check: { time: now, angles: null, heading: null, left: 0, right: 0 },
      slip: { expected: 0, heading: null },
      looked: 0,
      stood: 0,
      misses: 0,
      searched: 0,
      rounds: 0,
      found: null,
    }
    return true
  }
  private finishTrip(end: TaskResult['end']) {
    if (!this.trip) return
    const { task, cm } = this.trip
    this.last = { task, meters: Math.round(cm / 10) / 10, end }
    this.trip = null
    this.robot.halt()
    this.ended(this.last)
  }
  // Centimetres the robot can go before the obstacle brake. Null without a fresh distance.
  private free() {
    const distance = this.readings?.distance
    if (distance === 'outOfRange') return Infinity
    return typeof distance === 'number' ? distance - this.robot.threshold - marginCm : null
  }
  private enter(trip: Trip, phase: Trip['phase'], least = 0) {
    trip.phase = phase
    trip.gone = trip.turned = 0
    trip.least = least
    trip.check.time = 0
    trip.slip = { expected: 0, heading: trip.heading }
    if (phase === 'look') trip.stood = Infinity
  }
  // Wheels, gyro and the way since the last tick. Without the sensors it is worked out from time.
  private measure(trip: Trip, seconds: number) {
    const { encoderAngles, orientation } = this.readings ?? {}
    const heading = orientation?.[2]
    if (heading === undefined) trip.turned += Math.abs(trip.turn) * (degreesPerSecond / share) * seconds
    else {
      const turned = way(trip.heading ?? heading, heading)
      trip.turned += Math.abs(turned)
      const reported = this.robot.latest()!.time
      if (reported !== trip.reported) {
        // Only a clear turn says something about the rate.
        if (Math.abs(trip.asked) > 0.02 && turned * trip.asked > 0)
          trip.rate += (clamp(turned / trip.asked, 60, 900) - trip.rate) * 0.3
        trip.asked = 0
        trip.reported = reported
      }
      const { left, right } = this.wheels(trip)
      trip.asked += ((left - right) / 2) * seconds
      if (trip.headings.at(-1)?.time !== trip.reported)
        trip.headings.push({ time: trip.reported, heading })
      if (trip.headings.length > 40) trip.headings.shift()
      trip.heading = heading
      trip.slip.heading ??= heading
    }
    let cm = Math.abs(trip.speed) * (cmPerSecond / share) * seconds
    if (encoderAngles) {
      const before = trip.angles ?? encoderAngles
      cm = trip.speed
        ? (encoderAngles.reduce((sum, angle, i) => sum + Math.abs(angle - before[i]), 0) / 720) * tyreCm
        : 0
      const { left, right } = this.wheels(trip)
      const [a, b] = encoderAngles.map((angle, i) => Math.abs(angle - before[i]))
      const apart = ((Math.sign(left) * a - Math.sign(right) * b) / 360) * tyreCm
      trip.slip.expected += (apart / 12) * (180 / Math.PI)
      trip.angles = encoderAngles
    }
    trip.gone += cm
    if (trip.speed <= 0) return
    trip.cm += cm
    trip.free += cm
    if (trip.free > clearCm) trip.failures = 0
  }
  // Driving on, the inner wheel stands at the least, so that the robot bends and never spins.
  private wheels({ speed, turn }: Trip) {
    const least = speed > 0 ? 0 : -fastest
    return {
      left: clamp(speed + turn, least, fastest),
      right: clamp(speed - turn, least, fastest),
    }
  }
  // Whether something holds the robot that the distance sensor does not see. A knock alone says
  // nothing: starting, a door sill or a rug shake it as well.
  private held(trip: Trip, now: number, reported: number) {
    const { check } = trip
    const { left, right } = this.wheels(trip)
    const same = Math.sign(left) === Math.sign(check.left) && Math.sign(right) === Math.sign(check.right)
    if (!check.time || !same || (!left && !right)) {
      trip.check = { time: now, angles: trip.angles, heading: trip.heading, left, right }
      return false
    }
    // The least power each wheel had meanwhile counts.
    if (Math.abs(left) < Math.abs(check.left)) check.left = left
    if (Math.abs(right) < Math.abs(check.right)) check.right = right
    if (now - check.time < stallMs || reported - check.time < stallMs * 0.75) return false
    trip.check = { time: now, angles: trip.angles, heading: trip.heading, left, right }
    if (!check.angles || !trip.angles) return false
    const [a, b] = trip.angles.map((angle, i) => Math.abs(angle - check.angles![i]))
    return (Math.abs(check.left) >= 0.08 && a < 10) || (Math.abs(check.right) >= 0.08 && b < 10)
  }
  // Whether the wheels turn in place. Two that turn differently, 12 cm apart, turn the robot too.
  private slips(trip: Trip) {
    const { slip } = trip
    if (trip.heading === null || Math.abs(slip.expected) < 30) return false
    const turned = slip.heading === null ? 180 : Math.abs(way(slip.heading, trip.heading))
    trip.slip = { expected: 0, heading: trip.heading }
    return turned < 5
  }
  // Where the robot faced at a moment, between the reports before and after it.
  private faced({ headings }: Trip, time: number) {
    const next = headings.findIndex((h) => h.time > time)
    if (next < 1) return (next ? headings.at(-1)! : headings[0]).heading
    const a = headings[next - 1],
      b = headings[next]
    return a.heading + (way(a.heading, b.heading) * (time - a.time)) / (b.time - a.time)
  }
  // Brings the wheels nearer to the wanted speed and turn, both -1 to 1.
  private steer(trip: Trip, speed: number, turn: number, now: number, seconds: number) {
    const near = (from: number, to: number, most: number) => from + clamp(to - from, -most, most)
    // Turning on the spot and changing direction start from a standstill.
    if (!speed || speed * trip.speed < 0) trip.speed = 0
    if (speed)
      trip.speed = near(
        trip.speed,
        speed,
        seconds * (Math.abs(speed) > Math.abs(trip.speed) ? faster : slower),
      )
    trip.turn = turn ? near(trip.turn, turn, seconds * turning) : 0
    if (!trip.speed && !trip.turn) {
      if (trip.sent) this.robot.halt()
      trip.sent = 0
      return
    }
    if (now - trip.sent < 60) return
    trip.sent = now
    const { left, right } = this.wheels(trip)
    // Refused in front of an obstacle. The next tick turns away.
    if (!this.robot.push(left, right, now)) trip.speed = trip.turn = trip.sent = 0
  }
  private travel(trip: Trip, now: number) {
    if (now >= trip.until) return this.finishTrip('time')
    const seconds = Math.min(0.2, (now - trip.time) / 1000)
    trip.time = now
    this.measure(trip, seconds)
    const reported = this.robot.latest()?.time ?? 0
    const free = this.free()
    if (free === null || now - reported > reportMs) {
      if (now - trip.measuredAt > blindMs) return this.finishTrip('blind')
      trip.check.time = 0
      return this.steer(trip, 0, 0, now, seconds)
    }
    trip.measuredAt = now
    const fixed = this.held(trip, now, reported) || this.slips(trip)
    if (fixed && trip.phase !== 'back') this.failed(trip)
    if (trip.failures >= mostFailures) return this.finishTrip('stuck')
    // Without a sensor behind it, never farther back than this.
    if (trip.phase === 'back') {
      if (trip.gone < backCm && now - trip.avoided < 2500)
        return this.steer(trip, -share, 0, now, seconds)
      this.enter(trip, 'turn', between(60, 120))
    }
    const wanted = trip.task === 'explore' ? this.roam(trip, free, now) : this.chase(trip, free, now)
    if (wanted && this.trip === trip) this.steer(trip, wanted[0], wanted[1], now, seconds)
  }
  // No way on here: a little back, where the robot came from, and then another direction.
  private failed(trip: Trip) {
    trip.failures++
    trip.free = 0
    trip.avoided = Date.now()
    this.enter(trip, 'back')
  }
  // Which way to bend for something the analysis sees close ahead, such as a chair or a pet beside
  // the distance sensor's beam. Its lower edge is near the picture's: about 40 cm or less.
  private beside(now: number): Side | null {
    const seen = this.vision()
    if (!seen || now - seen.time > sightMs) return null
    const near = seen.objects
      .filter(
        (o) => !flat.includes(o.label) && o.y + o.h > 0.8 && o.w > 0.1 && o.x < 0.7 && o.x + o.w > 0.3,
      )
      .sort((a, b) => b.w * b.h - a.w * a.h)[0]
    return near ? (near.x + near.w / 2 > 0.5 ? -1 : 1) : null
  }
  // The speed and turn for driving around: fast in the open, slower and in a bend near things, and
  // on the spot where there is no room.
  private roam(trip: Trip, free: number, now: number): [number, number] | null {
    if (trip.phase === 'turn') {
      if (trip.turned < trip.least || free < trip.need) {
        if (trip.turned < trip.least + 360) return [0, trip.side * spin]
        // Nothing all around: be content with less room next time.
        trip.need = worthCm + 5
        this.failed(trip)
        return [0, 0]
      }
      trip.need = clearCm
      this.enter(trip, 'go')
    }
    const aside = this.beside(now)
    const space = aside ? Math.min(free, 15) : free
    if (space < bendCm) {
      // The side is kept for a while, so that it does not swing to and fro in a corner.
      if (now - trip.avoided > 3000) trip.side = aside ?? (Math.random() < 0.5 ? 1 : -1)
      trip.avoided = now
      trip.bend = { turn: 0, until: now + between(2000, 5000) }
    }
    if (space < worthCm) {
      this.enter(trip, 'turn', 15)
      return [0, trip.side * spin]
    }
    const speed = fastest * clamp(space / openCm, 0.25, 1)
    if (space < bendCm) return [speed, trip.side * 0.3 * (1 - space / bendCm)]
    // A bend now and then covers more of the room. It also shows whether the robot really moves.
    if (now > trip.bend.until) {
      const turn = trip.bend.turn ? 0 : (Math.random() < 0.5 ? 1 : -1) * between(0.08, 0.16)
      trip.bend = { turn, until: now + (turn ? between(1200, 2200) : between(2000, 5000)) }
      trip.slip = { expected: 0, heading: trip.heading }
    }
    return [speed - Math.abs(trip.bend.turn), trip.bend.turn]
  }
  // The speed and turn for going to something. Each analysed picture gives its direction, taken
  // from where the robot faced at that moment, and the gyro keeps to it until the next one.
  private chase(trip: Trip, free: number, now: number): [number, number] | null {
    const seen = this.vision()
    if (now - Math.max(trip.start, seen?.time ?? 0) > analysisMs) {
      this.finishTrip('blind')
      return null
    }
    if (seen && seen.time > Math.max(trip.looked, trip.start - sightMs)) {
      const target = seen.objects
        .filter((o) => o.label.toLowerCase() === trip.label)
        .sort((a, b) => b.w * b.h - a.w * a.h)[0]
      // While it searches, only a picture from a standstill says that nothing is there.
      if (target) {
        const offset = (target.x + target.w / 2 - 0.5) * viewDegrees
        trip.found = {
          time: seen.time,
          bearing: trip.headings.length ? this.faced(trip, seen.time) + offset : null,
          offset,
          height: target.h,
        }
        trip.misses = trip.searched = trip.rounds = 0
        // It is looked for first where it was last.
        trip.side = offset < 0 ? -1 : 1
        if (trip.phase !== 'go') this.enter(trip, 'go')
      } else if (trip.phase !== 'look' || seen.time > trip.stood + settleMs) trip.misses++
      trip.looked = seen.time
    }
    const { found } = trip
    if (found && trip.phase === 'go') {
      if (trip.misses < 3 && now - found.time < sightMs) {
        const error =
          found.bearing === null || trip.heading === null
            ? now - found.time < 300
              ? found.offset
              : 0
            : way(trip.heading + trip.rate * trip.asked, found.bearing)
        const near = free < worthCm || (trip.follow && found.height > 0.9)
        if (near && Math.abs(error) < 20) {
          if (trip.follow) return [0, 0]
          this.finishTrip('reached')
          return null
        }
        if (near || Math.abs(error) > 35)
          return [0, Math.sign(error) * clamp((Math.abs(error) / 60) * spin, 0.08, spin)]
        return [
          fastest * clamp(free / openCm, 0.25, 1) * (1 - Math.abs(error) / 70),
          clamp((error / 35) * spin, -spin, spin),
        ]
      }
      trip.found = null
      trip.misses = 0
      this.enter(trip, 'look')
    }
    // Searching: turn a little, stand for a sharp picture, and so on all around.
    if (trip.phase === 'look') {
      if (trip.stood === Infinity) trip.stood = now
      if (trip.misses < 2) return [0, 0]
      trip.misses = 0
      if (trip.searched < 360) this.enter(trip, 'turn', searchDegrees)
      else {
        if (++trip.rounds > 3) {
          this.finishTrip('lost')
          return null
        }
        // Nothing all around: look again from a little further on.
        trip.searched = 0
        this.enter(trip, 'go')
      }
    }
    if (trip.phase === 'turn') {
      if (trip.turned < trip.least) return [0, trip.side * spin]
      trip.searched += trip.turned
    } else if (trip.gone < moveLimits.forward && free >= worthCm) return [fastest / 2, 0]
    trip.misses = 0
    this.enter(trip, 'look')
    return [0, 0]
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
        stall: { time: Date.now(), angles: null },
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
    if (this.trip) return this.travel(this.trip, now)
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
    // The robot's own brake. A knock alone does not stop it: starting shakes it as well.
    if (robot.impact && robot.impact.id !== work.impact) {
      if (robot.impact.kind === 'obstacle') return stop('obstacle')
      work.impact = robot.impact.id
    }
    const angles = this.readings?.encoderAngles
    if (angles && work.stall.angles?.some((angle, i) => Math.abs(angle - angles[i]) < 10)) {
      if (
        now - work.stall.time >= stallMs &&
        (robot.latest()?.time ?? 0) > work.stall.time + stallMs * 0.75
      )
        return stop('stuck')
    } else work.stall = { time: now, angles: angles ?? null }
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
