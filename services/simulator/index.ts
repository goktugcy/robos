import {
  WATCHDOG,
  defaultPower,
  validTime,
  type Capability,
  type Change,
  type Drive,
  type Impact,
  type LineLight,
  type Screen,
  type Mode,
  type Telemetry,
} from '@robos/protocol'
import { impact, powerFor, suspended, type RobotAdapter } from '@robos/shared'
export { SimulatedCameraAdapter } from './camera'

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const approach = (current: number, target: number, dt: number) =>
  current + clamp(target - current, -dt * 1.6, dt * 1.6)

export class SimulatedRobotAdapter implements RobotAdapter {
  readonly capabilities: Capability[] = [
    'drive',
    'range',
    'line',
    'lights',
    'battery',
    'power',
    'camera',
    'snapshot',
    'record',
    'display',
    'audio',
  ]
  online = true
  camera = true
  stale = false
  obstacle = false
  battery = 84
  latency = 24
  low = 20
  threshold = 20
  mode: Mode = 'balanced'
  custom = { ...defaultPower }
  get power() {
    return powerFor(this.mode, this.custom)
  }
  lights = '#00baff'
  eyeLight = 100
  lineLight: LineLight = 'white'
  impact: Impact | null = null
  display = 'RobOS'
  screen: Screen = 'status'
  volume = 25
  emergency = false
  lease: string | null = null
  private seq = 0
  private last: number
  private until = 0
  private heartbeat: number | null = null
  private x = 0
  private y = 0
  private yaw = 0
  private left = 0
  private right = 0
  private target = { left: 0, right: 0 }
  constructor(now = Date.now()) {
    this.last = now
  }
  get active() {
    return this.online && this.mode !== 'independent'
  }
  get ready() {
    return this.active && !this.emergency && !this.stale && this.battery > 5 && !suspended(this.mode)
  }
  private range() {
    if (this.obstacle) return 8
    // Ray to the nearest wall of a rectangular test arena, in metres.
    const dx = Math.cos(this.yaw),
      dy = Math.sin(this.yaw)
    const horizontal = (dx > 0 ? 1.48 - this.x : 2 + this.x) / Math.max(0.00001, Math.abs(dx))
    const vertical = (dy > 0 ? 1.6 - this.y : 1.6 + this.y) / Math.max(0.00001, Math.abs(dy))
    return Math.round(Math.min(horizontal, vertical) * 100)
  }
  get moving() {
    return !!(this.left || this.right || this.target.left || this.target.right)
  }
  get drain() {
    // Illustrative percentage points per second. This is not a measured battery curve.
    const p = this.power
    return (
      0.002 +
      (suspended(this.mode) ? 0 : 0.002) +
      0.001 * (250 / p.sampleMs) +
      (0.0015 * p.brightness) / 100 +
      (p.lighting && this.lights !== '#000000' ? 0.001 : 0) +
      (this.camera ? p.fps * p.jpegQuality * 0.000005 : 0) +
      (Math.abs(this.left) + Math.abs(this.right)) * 0.024
    )
  }
  // Driving forward into a stop, at up to 0.6 m/s, the 60 % power ceiling. Creeping up to
  // an obstacle that already stopped the robot, below a tenth of that, is no impact.
  private strike() {
    const speed = Math.max(Math.abs(this.left), Math.abs(this.right)) / 0.6
    if (this.left + this.right > 0 && speed >= 0.1) this.impact = impact('obstacle', speed, speed)
  }
  apply(change: Change) {
    if (change.mode || (change.custom && this.mode === 'custom')) this.disarm()
    Object.assign(this, change)
    if (this.obstacle || this.range() <= this.threshold) this.strike()
    // Preserve user preferences while the active profile suppresses their output.
    if (!this.ready || this.obstacle || this.range() <= this.threshold) this.halt()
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
    this.left = this.right = this.until = 0
    this.target = { left: 0, right: 0 }
  }
  drive(command: Drive, now: number) {
    if (
      !this.ready ||
      !this.lease ||
      this.lease !== command.payload.lease ||
      command.sequence <= this.seq ||
      !validTime(command, now)
    )
      return false
    this.seq = command.sequence
    const { left, right } = command.payload
    if (
      (left + right > 0 && this.range() <= this.threshold) ||
      Math.max(Math.abs(left), Math.abs(right)) > 1
    ) {
      this.halt()
      return false
    }
    if (!left && !right) {
      this.halt()
      return true
    }
    const limit = this.power.maxSpeedCm / 100
    this.target = { left: left * limit, right: right * limit }
    this.until = Math.min(command.commandExpiration, now + WATCHDOG)
    return true
  }
  tick(now: number) {
    const elapsed = now - this.last
    this.last = now
    const dt = clamp(elapsed / 1000, 0, 0.1)
    if (this.active && !this.stale) {
      if (!this.heartbeat || now - this.heartbeat >= this.power.sampleMs) this.heartbeat = now
      this.battery = Math.max(0, this.battery - this.drain * dt)
    }
    if (!this.ready || now >= this.until || elapsed < 0 || elapsed > WATCHDOG) {
      this.halt()
      return
    }
    this.left = approach(this.left, this.target.left, dt)
    this.right = approach(this.right, this.target.right, dt)
    const distance = ((this.left + this.right) / 2) * dt
    this.yaw += ((this.left - this.right) / 0.16) * dt
    if (distance > 0 && this.range() <= this.threshold + Math.ceil(distance * 100)) {
      this.strike()
      this.halt()
      return
    }
    this.x = clamp(this.x + distance * Math.cos(this.yaw), -2, 1.48)
    this.y = clamp(this.y + distance * Math.sin(this.yaw), -1.6, 1.6)
  }
  sample(time: number): Telemetry {
    const valid = this.active && !this.stale
    const poll = valid && !suspended(this.mode)
    const power = this.power
    // Rate-limit nonessential readings only. Proximity and the watchdog still run on every tick.
    const t = (Math.floor(time / power.sampleMs) * power.sampleMs) / 1000
    const noise = Math.sin(t * 3.7) + Math.cos(8.3 * t) * 0.6 + Math.sin(t / 3)
    return {
      time,
      capabilities: this.capabilities,
      simulated: true,
      online: this.active,
      camera: this.camera,
      mode: this.mode,
      power,
      custom: this.custom,
      display: power.brightness ? this.display : '',
      screen: this.screen,
      volume: power.sound ? this.volume : 0,
      lights: power.lighting ? this.lights : '#000000',
      eyeLight: power.lighting ? this.eyeLight : 0,
      lineLight: power.lighting ? this.lineLight : 'off',
      impact: this.impact,
      low: this.low,
      threshold: this.threshold,
      obstacle: this.obstacle,
      stale: this.stale,
      emergency: this.emergency,
      battery: Math.ceil(this.battery),
      runtime: valid ? Math.floor(this.battery / this.drain / 60) : null,
      lastHeartbeat: this.heartbeat,
      signal: valid ? Math.round(-52 + noise * 2) : null,
      light: poll ? Math.round(63 + noise * 3) : null,
      left: valid ? this.left : null,
      right: valid ? this.right : null,
      speed: valid ? Math.abs((this.left + this.right) / 2) : null,
      distance: poll ? Math.max(0, this.range() + Math.round(noise * 0.65)) : null,
      heading: poll ? ((Math.round((this.yaw * 180) / Math.PI) % 360) + 360) % 360 : null,
      line: poll
        ? [-0.045, -0.015, 0.015, 0.045].map(
            (offset) => Math.abs(this.y + offset * Math.cos(this.yaw)) < 0.022,
          )
        : null,
      latency: valid ? Math.max(0, Math.round(this.latency + noise * 3)) : null,
      delay: this.latency,
      fps: power.fps,
    }
  }
}
