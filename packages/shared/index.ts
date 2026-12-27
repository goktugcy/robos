import {
  defaultPower,
  type PowerProfile,
  type EffectivePower,
  type Capability,
  type Drive,
  type Telemetry,
  type Impact,
  type Mode,
  type Screen,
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
  drive(command: Drive, now: number): boolean
  halt(): void
}
// The front camera of the main views. None is connected until its hardware is.
export interface CameraAdapter {
  readonly online: boolean
  // The newest JPEG.
  frame(power: EffectivePower): Promise<Buffer>
  // The newest JPEG for the analysis, which needs only this many a second.
  sample(fps: number): Promise<Buffer>
  // When that JPEG arrived.
  readonly taken?: number
  // Waits for a picture other than the one with this number. Null if none comes in time.
  newer(after: number): Promise<{ id: number; jpeg: Buffer } | null>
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
  performance: { ...defaultPower, fps: 30, jpegQuality: 92, brightness: 100, sampleMs: 100 },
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
  standby: { ...passive, fps: 1, jpegQuality: 65, rest: true },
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

// The robot link carries printable ASCII without its separators | and ~, and the CyberPi's
// console font has no Turkish letters, so accents are dropped.
export function ascii(text: string) {
  return text
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[|~]/g, '/')
    .replace(/[^\x20-\x7d]/g, '?')
}
// Lines of at most `width` characters, broken between words where possible.
export function wrap(text: string, width = 16, rows = 6) {
  const lines: string[] = []
  for (const word of text.split(/\s+/).filter(Boolean))
    for (let i = 0; i < word.length; i += width) {
      const part = word.slice(i, i + width),
        last = lines.length - 1
      if (i === 0 && last >= 0 && lines[last].length + 1 + part.length <= width)
        lines[last] += ' ' + part
      else lines.push(part)
    }
  return lines.slice(0, rows)
}
// The CyberPi screen's lines for a mode. The battery is rounded to 5 % so that it redraws seldom.
export function screenLines(
  screen: Screen,
  text: string,
  status: { battery: number | null; charging?: boolean; mode: Mode },
) {
  if (screen === 'off') return []
  if (screen === 'text') return wrap(ascii(text))
  const battery = status.battery === null ? '-' : Math.round(status.battery / 5) * 5 + '%'
  return [
    'RobOS online',
    (status.charging ? 'Charging ' : 'Battery ') + battery,
    'Mode ' + status.mode,
    'A stop, B release',
  ]
}
