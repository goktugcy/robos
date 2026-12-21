import type { Capability, Drive, Telemetry, Change, Mode } from '@robos/protocol'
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
export function wheels(forward: number, turn: number, scale: number) {
  const den = Math.max(1, Math.abs(forward) + Math.abs(turn))
  return { left: ((forward + turn) * scale) / den, right: ((forward - turn) * scale) / den }
}
export function percentile(values: number[], p: number) {
  return values.length ? [...values].sort((a, b) => a - b)[Math.ceil(p * values.length) - 1] : null
}
