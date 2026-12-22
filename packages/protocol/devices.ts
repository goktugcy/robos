import { z } from 'zod'

// Ingress only. These identities are outside the simulated pilot namespace.
export const benchId = 'bench-01'
export const models = ['cyberpi', 'cams3', 'testController', 'testCamera'] as const
export const deviceModel = z.enum(models)
export type DeviceModel = z.infer<typeof deviceModel>
export const deviceSlot = (model: DeviceModel) =>
  model === 'cams3' || model === 'testCamera' ? 'camera' : 'controller'
export const simulatedSource = (model: DeviceModel) =>
  model === 'testController' || model === 'testCamera'
const bounded = (limit: number) => z.number().min(-limit).max(limit)
const triple = (limit: number) => z.tuple([bounded(limit), bounded(limit), bounded(limit)])
const button = z.boolean()
export const measurements = z
  .object({
    battery: z.number().min(0).max(100),
    distance: z.union([z.number().min(0).max(1000), z.literal('outOfRange')]),
    light: z.number().min(0).max(100),
    loudness: z.number().min(0).max(100),
    line: z.tuple([z.boolean(), z.boolean(), z.boolean(), z.boolean()]),
    orientation: z.tuple([bounded(90), bounded(180), bounded(180)]),
    acceleration: triple(200),
    gyro: triple(500),
    inputs: z.tuple([button, button, button, button, button, button, button]),
    encoderAngles: z.tuple([bounded(2147483647), bounded(2147483647)]),
    encoderSpeeds: z.tuple([bounded(500), bounded(500)]),
    signal: z.number().int().min(-127).max(0),
  })
  .partial()
  .strict()
export type Measurements = z.infer<typeof measurements>
const capability = measurements.keyof().or(z.literal('jpeg'))
export const registration = z
  .object({
    protocolVersion: z.literal(1),
    model: deviceModel,
    firmware: z.string().regex(/^[A-Za-z0-9_.+-]{1,48}$/),
    capabilities: z.array(capability).min(1).max(measurements.keyof().options.length),
  })
  .strict()
  .refine(({ capabilities: c, model }) => {
    if (new Set(c).size !== c.length) return false
    return deviceSlot(model) === 'camera'
      ? c.includes('jpeg') && c.every((k) => k === 'jpeg' || k === 'signal')
      : !c.includes('jpeg')
  })
export type Registration = z.infer<typeof registration>
export type DeviceSlot = ReturnType<typeof deviceSlot>
export type SensorPoint = Pick<Measurements, 'distance' | 'light' | 'loudness'> & { time: number }
export type PairedDevice = {
  id: string
  model: DeviceModel
  slot: DeviceSlot
  pairedAt: number | null
  expires: number | null
  firmware: string | null
  capabilities: Registration['capabilities']
  lastSeen: number | null
  online: boolean
  readings: Measurements
  monitor?: { hz: number | null; history: SensorPoint[] }
  frame: { width: number; height: number; time: number; fps: number } | null
}
// A paired CyberPi feeds the main sensor views. It never becomes a drive target.
export type Hardware = Pick<PairedDevice, 'online' | 'lastSeen' | 'readings' | 'capabilities'>
export type Inventory = {
  robotId: typeof benchId
  devices: PairedDevice[]
  recording: number | null
  canRecord: boolean
  serverTime: number
}
export type Invitation = { id: string; token: string; expires: number }
export const expiryMs = 300_000
export const staleMs = 8000
