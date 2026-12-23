import {
  defaultPower,
  type PowerProfile,
  type EffectivePower,
  type Capability,
  type Drive,
  type Telemetry,
  type Change,
  type Impact,
  type Mode,
} from '@robos/protocol'
export interface RobotAdapter {
  readonly capabilities: Capability[]
  readonly ready: boolean
  readonly moving: boolean
  readonly lease: string | null
  readonly threshold: number
  arm(lease: string): boolean
  disarm(): void
  tick(now: number): void
  sample(now: number): Telemetry
  apply(change: Change): void
  drive(command: Drive, now: number): boolean
  halt(): void
}
export interface CameraAdapter {
  frame(sample: Telemetry): Promise<Buffer>
}
export const suspended = (mode: Mode) => ['standby', 'cameraOnly', 'independent'].includes(mode)
const passive: EffectivePower = {
  ...defaultPower,
  maxSpeedCm: 0,
  sampleMs: 1000,
  brightness: 0,
  lighting: false,
  sound: false,
  vision: false,
}
const presets: Record<Exclude<Mode, 'custom'>, EffectivePower> = {
  performance: { ...defaultPower, fps: 8, jpegQuality: 92, brightness: 100, sampleMs: 100 },
  balanced: defaultPower,
  eco: {
    ...defaultPower,
    fps: 2,
    jpegQuality: 70,
    maxSpeedCm: 25,
    brightness: 25,
    sampleMs: 500,
    lighting: false,
    vision: false,
  },
  standby: { ...passive, fps: 1, jpegQuality: 65 },
  cameraOnly: passive,
  independent: passive,
}
export function powerFor(mode: Mode, custom: PowerProfile): EffectivePower {
  return mode === 'custom' ? custom : presets[mode]
}
export function wheels(forward: number, turn: number, scale: number) {
  const den = Math.max(1, Math.abs(forward) + Math.abs(turn))
  return { left: ((forward + turn) * scale) / den, right: ((forward - turn) * scale) / den }
}
const unit = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 100) / 100
let impacts = 0
export function impact(kind: Impact['kind'], speed: number, strength: number): Impact {
  return { id: ++impacts, kind, speed: unit(speed), strength: unit(strength) }
}
// How the driver's controller vibrates for an impact: harder and longer the faster the
// robot went and the harder it stopped or was knocked. Level runs from 0.2 to 1.
export function rumble({ speed, strength }: Pick<Impact, 'speed' | 'strength'>) {
  const level = unit(0.2 + 0.4 * unit(speed) + 0.6 * unit(strength))
  return { level, duration: Math.round(80 + 320 * level) }
}
export function percentile(values: number[], p: number) {
  return values.length ? [...values].sort((a, b) => a - b)[Math.ceil(p * values.length) - 1] : null
}
