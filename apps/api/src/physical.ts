import {
  WATCHDOG,
  validTime,
  type Capability,
  type Change,
  type Drive,
  type DriveTarget,
  type EffectivePower,
  type Impact,
  type Mode,
  type Telemetry,
  speedFrom,
} from '@robos/protocol'
import { impact, rumble, suspended, type RobotAdapter } from '@robos/shared'
import type { RobotSession } from './link'

// Telemetry older than this does not count as a live robot. The robot aims to report every
// 200 ms, but CyberPi calls can hold its loop for hundreds of milliseconds, so this follows
// the link instead: the link closes after 3 s without a report. The robot's own watchdog,
// not this limit, stops the wheels when commands stop.
export const freshMs = 3500
// Hard ceiling of the motor power sent to the robot, in percent. The power profile's
// maxSpeedCm (10 to 60) is used as the percentage below it. That mapping is not a
// measured speed: it only scales the requested power.
export const maxPower = 60
// Below about this power the mBot2's wheels do not move the robot. The panel's speed,
// precision mode and gamepad trigger can scale a full stick down to a few percent, so any
// requested motion starts here and the rest of the range rises to the cap.
export const minPower = 15

// Motor power in percent for a wheel value from -1 to 1. Tiny values, such as the slow
// wheel of a wide turn, stay zero.
export function motorPower(value: number, cap: number) {
  if (Math.abs(value) < 0.02) return 0
  const floor = Math.min(minPower, cap)
  return Math.sign(value) * Math.round(floor + (cap - floor) * Math.min(1, Math.abs(value)))
}

type Settings = {
  emergency: boolean
  mode: Mode
  threshold: number
  power: EffectivePower
  sample(now: number): Telemetry
}

// The mBot2's tyre in metres, from a parts list that names it 64 × 16 mm. EM_get_speed is
// taken as revolutions per minute. Makeblock's reference states neither, so the speed is
// approximate until it has been checked on the floor.
const tyre = 0.064
// The robot's speed over ground from its two encoders. The sign of a motor's reading is not
// documented either, so the direction comes from the power each wheel was given.
export function groundSpeed([left, right]: readonly number[], motors: readonly [number, number]) {
  const signed = (rpm: number, power: number) => Math.abs(rpm) * (power < 0 ? -1 : 1)
  const rpm = Math.abs(signed(left, motors[0]) + signed(right, motors[1])) / 2
  return Math.round((rpm / 60) * Math.PI * tyre * 100) / 100
}

// Drives the real mBot2 over the robot link. The server holds the lease, the command
// sequence and the deadline. The robot runs its own watchdog, obstacle stop and button
// latch, so losing this process or the network also stops the wheels.
export class PhysicalRobotAdapter implements RobotAdapter {
  readonly capabilities: Capability[] = ['drive', 'range', 'line', 'battery']
  lease: string | null = null
  impact: Impact | null = null
  private seq = 0
  private until = 0
  private forward = false
  // The highest wheel power of the last drive command, in percent.
  private power = 0
  private struck = 0
  constructor(
    private link: () => RobotSession | null,
    private settings: Settings,
  ) {}
  get threshold() {
    return this.settings.threshold
  }
  private get session() {
    const s = this.link()
    return s && !s.closed ? s : null
  }
  latest(now = Date.now()) {
    const latest = this.session?.latest
    return latest && now - latest.time < freshMs ? latest : null
  }
  get ready() {
    const latest = this.latest()
    const battery = latest?.readings.battery
    return (
      !!latest &&
      latest.state !== 'latch' &&
      !this.settings.emergency &&
      !suspended(this.settings.mode) &&
      this.settings.power.maxSpeedCm > 0 &&
      (battery === undefined || battery > 5)
    )
  }
  get moving() {
    return this.until > 0
  }
  arm(lease: string) {
    if (!this.ready || this.lease) return false
    this.lease = lease
    this.seq = 0
    return true
  }
  disarm() {
    this.halt()
    this.lease = null
  }
  halt() {
    this.until = 0
    this.forward = false
    this.session?.stop()
  }
  // Settings live in the shared simulator object. Stop if they make the robot unready.
  apply() {
    if (!this.ready) this.halt()
  }
  // The server and the robot can both stop for the same obstacle, so a hit soon after
  // another counts only if it is harder.
  private hit(kind: Impact['kind'], power: number, strength: number, now: number) {
    const next = impact(kind, power / maxPower, strength)
    if (this.impact && now - this.struck < 400 && rumble(next).level <= rumble(this.impact).level) return
    this.impact = next
    this.struck = now
  }
  private strike(now: number) {
    if (this.until && this.forward) this.hit('obstacle', this.power, this.power / maxPower, now)
  }
  private blocked(now: number) {
    const distance = this.latest(now)?.readings.distance
    return typeof distance === 'number' && distance <= this.threshold
  }
  drive(command: Drive, now: number) {
    const session = this.session
    if (
      !session ||
      !this.ready ||
      !this.lease ||
      this.lease !== command.payload.lease ||
      command.sequence <= this.seq ||
      !validTime(command, now)
    )
      return false
    this.seq = command.sequence
    const { left, right } = command.payload
    if ((left + right > 0 && this.blocked(now)) || Math.max(Math.abs(left), Math.abs(right)) > 1) {
      if (left + right > 0 && this.blocked(now)) this.strike(now)
      this.halt()
      return false
    }
    if (!left && !right) {
      this.halt()
      return true
    }
    const cap = Math.min(maxPower, this.settings.power.maxSpeedCm)
    const ttl = Math.min(WATCHDOG, command.commandExpiration - now)
    const power = [motorPower(left, cap), motorPower(right, cap)]
    if (!session.drive(power[0], power[1], ttl)) {
      this.halt()
      return false
    }
    this.power = Math.max(...power.map(Math.abs))
    this.until = Math.min(command.commandExpiration, now + WATCHDOG)
    this.forward = left + right > 0
    return true
  }
  tick(now: number) {
    const session = this.session
    // The robot's own obstacle stops and the knocks it felt.
    for (const { kind, power, shake } of session?.hits.splice(0) ?? [])
      this.hit(kind, power, kind === 'bump' ? shake / 100 : Math.max(power / maxPower, shake / 100), now)
    if (!this.until) return
    if (this.forward && this.blocked(now)) this.strike(now)
    if (now >= this.until || !this.ready || (this.forward && this.blocked(now))) this.halt()
  }
  sample(now: number): Telemetry {
    const base = this.settings.sample(now)
    const session = this.session
    const latest = this.latest(now)
    const r = latest?.readings ?? {}
    return {
      ...base,
      capabilities: this.capabilities,
      simulated: false,
      online: !!session,
      stale: !!session && !latest,
      obstacle: latest?.state === 'obstacle',
      battery: r.battery ?? 0,
      runtime: null,
      lastHeartbeat: session?.latest?.time ?? null,
      signal: null,
      speed:
        latest && r.encoderSpeeds && session!.program >= speedFrom
          ? groundSpeed(r.encoderSpeeds, latest.motors)
          : null,
      light: r.light ?? null,
      left: latest ? latest.motors[0] / 100 : null,
      right: latest ? latest.motors[1] / 100 : null,
      distance: typeof r.distance === 'number' ? Math.round(r.distance) : null,
      heading: r.orientation ? ((Math.round(r.orientation[2]) % 360) + 360) % 360 : null,
      line: r.line ?? null,
      impact: this.impact,
      latency: latest ? session!.rtt : null,
      delay: 0,
    }
  }
}

// Control talks to one adapter. This one forwards to the selected target and stops both.
// The simulator is the target at every start, and changing it releases the lease.
export class DriveSwitch implements RobotAdapter {
  target: DriveTarget = 'simulator'
  constructor(
    private simulator: RobotAdapter,
    private robot: PhysicalRobotAdapter,
  ) {}
  private get current() {
    return this.target === 'mbot2' ? this.robot : this.simulator
  }
  get capabilities() {
    return this.current.capabilities
  }
  get ready() {
    return this.current.ready
  }
  get moving() {
    return this.current.moving
  }
  get lease() {
    return this.current.lease
  }
  get threshold() {
    return this.current.threshold
  }
  arm(lease: string) {
    return this.current.arm(lease)
  }
  disarm() {
    this.simulator.disarm()
    this.robot.disarm()
  }
  halt() {
    this.simulator.halt()
    this.robot.halt()
  }
  tick(now: number) {
    this.simulator.tick(now)
    this.robot.tick(now)
  }
  apply(change: Change) {
    this.simulator.apply(change)
    this.robot.apply()
  }
  drive(command: Drive, now: number) {
    return this.current.drive(command, now)
  }
  sample(now: number) {
    return this.current.sample(now)
  }
}
