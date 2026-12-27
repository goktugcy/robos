import {
  WATCHDOG,
  validTime,
  type Capability,
  type Drive,
  type Impact,
  type Telemetry,
  speedFrom,
} from '@robos/protocol'
import { impact, rumble, suspended, type RobotAdapter } from '@robos/shared'
import type { RobotSession } from './link'
import type { RobotSettings } from './settings'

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
// At or below this charge, about 3.34 V, the robot no longer drives.
const emptyPercent = 1

// Motor power in percent for a wheel value from -1 to 1. Tiny values, such as the slow
// wheel of a wide turn, stay zero.
export function motorPower(value: number, cap: number) {
  if (Math.abs(value) < 0.02) return 0
  const floor = Math.min(minPower, cap)
  return Math.sign(value) * Math.round(floor + (cap - floor) * Math.min(1, Math.abs(value)))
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
    private settings: RobotSettings,
  ) {}
  // What the panel can use now: nothing while no robot is connected.
  get capabilities(): Capability[] {
    return this.session ? ['drive', 'range', 'line', 'battery', 'lights', 'display', 'audio'] : []
  }
  get threshold() {
    return this.settings.threshold
  }
  private get session() {
    const s = this.link()
    return s && !s.closed ? s : null
  }
  latest(now = Date.now()) {
    const session = this.session
    const latest = session?.latest
    return latest && !session!.late(latest.time, freshMs, now) ? latest : null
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
      (battery === undefined || battery > emptyPercent)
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
    if (
      !this.session ||
      !this.ready ||
      !this.lease ||
      this.lease !== command.payload.lease ||
      command.sequence <= this.seq ||
      !validTime(command, now)
    )
      return false
    this.seq = command.sequence
    const { left, right } = command.payload
    return this.run(left, right, Math.min(WATCHDOG, command.commandExpiration - now), now)
  }
  // One short step of the assistant, on the lease of the driver who allowed it.
  push(left: number, right: number, now: number) {
    return !!this.lease && this.ready && this.run(left, right, WATCHDOG, now)
  }
  private run(left: number, right: number, ttl: number, now: number) {
    const session = this.session
    if (!session) return false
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
    const power = [motorPower(left, cap), motorPower(right, cap)]
    if (!session.drive(power[0], power[1], ttl)) {
      this.halt()
      return false
    }
    this.power = Math.max(...power.map(Math.abs))
    this.until = now + ttl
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
    const set = this.settings,
      power = set.power
    const session = this.session
    const latest = this.latest(now)
    const r = latest?.readings ?? {}
    return {
      time: now,
      capabilities: this.capabilities,
      mode: set.mode,
      custom: set.custom,
      power,
      fps: power.fps,
      threshold: set.threshold,
      low: set.low,
      emergency: set.emergency,
      // A power mode can hold an output back without changing the choice.
      display: power.brightness ? set.display : '',
      screen: set.screen,
      volume: power.sound ? set.volume : 0,
      lights: power.lighting ? set.lights : '#000000',
      eyeLight: power.lighting ? set.eyeLight : 0,
      lineLight: power.lighting ? set.lineLight : 'off',
      online: !!session,
      stale: !!session && !latest,
      obstacle: latest?.state === 'obstacle',
      battery: r.battery ?? null,
      charge: (latest && session!.battery.charge) ?? null,
      volts:
        latest && session!.battery.volts !== null
          ? Math.round(session!.battery.volts * 100) / 100
          : null,
      lastHeartbeat: session?.latest?.time ?? null,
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
    }
  }
}
